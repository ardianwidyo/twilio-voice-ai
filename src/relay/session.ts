import type { AgentTool, ToolContext, ToolEffect } from "../agent/tools.js";
import { buildSystemPrompt, type CallMode, type Persona } from "../agent/personas.js";
import { maskPhone } from "../dispatch/store.js";
import type { ChatMessage, LlmProvider, ToolCall } from "../llm/types.js";
import type { InboundMessage, OutboundMessage, SetupMessage } from "./protocol.js";

export interface Logger {
  info(obj: object, msg?: string): void;
  warn(obj: object, msg?: string): void;
  error(obj: object, msg?: string): void;
}

export interface CallSessionOptions {
  provider: LlmProvider;
  persona: Persona;
  tools: AgentTool[];
  send: (msg: OutboundMessage) => void;
  logger: Logger;
  /** Max LLM ↔ tool round trips per caller turn (guards against loops). */
  maxToolRounds?: number;
  /** How long to wait for the goodbye to be spoken before ending the session. */
  speechDelayMs?: (spokenText: string) => number;
  /**
   * Debounce window (ms) for buffering multi-digit DTMF keypad entries (e.g. 5-digit US ZIP codes).
   * Defaults to 0 (flush immediately on each press) to preserve synchronous unit tests.
   */
  dtmfFlushMs?: number;
}

export const FALLBACK_LINE = "Sorry, I'm having a little trouble right now. Could you say that again?";

/** Rough speaking time so the last sentence is not cut off before we hang up. */
export function estimateSpeechMs(text: string): number {
  return Math.min(8000, 600 + text.length * 65);
}

/**
 * One phone call = one CallSession. It owns the conversation history and turns
 * ConversationRelay events (prompt / interrupt / dtmf) into streamed LLM replies.
 * It knows nothing about WebSockets, so it can be unit-tested with a fake `send`.
 */
export class CallSession {
  readonly history: ChatMessage[] = [];
  private setup: SetupMessage | null = null;
  private mode: CallMode = "inbound_triage";
  private callbackTicketId: string | undefined;
  private system = "";
  private current: { controller: AbortController; done: Promise<void> } | null = null;
  private ended = false;
  private dtmfBuffer = "";
  private dtmfTimer: ReturnType<typeof setTimeout> | null = null;
  private readonly maxToolRounds: number;
  private readonly speechDelayMs: (t: string) => number;
  private readonly dtmfFlushMs: number;

  constructor(private opts: CallSessionOptions) {
    this.maxToolRounds = opts.maxToolRounds ?? 4;
    this.speechDelayMs = opts.speechDelayMs ?? estimateSpeechMs;
    this.dtmfFlushMs = opts.dtmfFlushMs ?? 0;
  }

  get callSid(): string | undefined {
    return this.setup?.callSid;
  }

  get isEnded(): boolean {
    return this.ended;
  }

  get callMode(): CallMode {
    return this.mode;
  }

  get activeCallbackTicketId(): string | undefined {
    return this.callbackTicketId;
  }

  async handle(msg: InboundMessage): Promise<void> {
    if (this.ended) return;
    switch (msg.type) {
      case "setup": {
        this.setup = msg;
        const params = msg.customParameters ?? {};
        this.mode = params.mode === "outbound_callback" ? "outbound_callback" : "inbound_triage";
        this.callbackTicketId = params.ticketId || undefined;
        const spokenGreeting = params.greeting || this.opts.persona.greeting;
        this.system =
          buildSystemPrompt(this.opts.persona, {
            from: msg.from,
            mode: this.mode,
            ticketId: this.callbackTicketId,
          }) + `\n\nYou already greeted the caller with: "${spokenGreeting}"`;
        this.opts.logger.info(
          {
            callSid: msg.callSid,
            from: maskPhone(msg.from),
            direction: msg.direction,
            mode: this.mode,
            ...(this.callbackTicketId ? { ticketId: this.callbackTicketId } : {}),
          },
          "call setup",
        );
        return;
      }

      case "prompt":
        if (!msg.last) return; // ignore partial transcripts
        if (!msg.voicePrompt.trim()) return;
        this.opts.logger.info({ callSid: this.callSid, caller: msg.voicePrompt }, "caller said");
        await this.startTurn(msg.voicePrompt);
        return;

      case "dtmf":
        this.opts.logger.info({ callSid: this.callSid, digit: msg.digit }, "dtmf");
        await this.handleDtmf(msg.digit);
        return;

      case "interrupt":
        await this.cancelCurrent();
        this.trimLastAssistant(msg.utteranceUntilInterrupt);
        this.opts.logger.info({ callSid: this.callSid, heard: msg.utteranceUntilInterrupt }, "caller interrupted");
        return;

      case "error":
        this.opts.logger.error({ callSid: this.callSid, description: msg.description }, "conversationrelay error");
        return;

      case "info":
        return;
    }
  }

  /** Stop any in-flight generation and clear timers (call on socket close too). */
  async close(): Promise<void> {
    this.clearDtmfBuffer();
    await this.cancelCurrent();
    this.ended = true;
  }

  private async handleDtmf(digit: string): Promise<void> {
    if (this.dtmfFlushMs <= 0) {
      await this.startTurn(`[The caller pressed the phone key "${digit}"]`);
      return;
    }

    if (digit === "*") {
      this.clearDtmfBuffer();
      return;
    }

    if (digit === "#") {
      if (this.dtmfBuffer.length > 0) {
        await this.flushDtmfBuffer();
      } else {
        await this.startTurn(`[The caller pressed the phone key "#"]`);
      }
      return;
    }

    this.dtmfBuffer += digit;
    if (this.dtmfTimer) {
      clearTimeout(this.dtmfTimer);
      this.dtmfTimer = null;
    }

    // Flush immediately when 5 digits (US ZIP code) are entered.
    if (this.dtmfBuffer.length >= 5) {
      await this.flushDtmfBuffer();
      return;
    }

    this.dtmfTimer = setTimeout(() => {
      this.dtmfTimer = null;
      void this.flushDtmfBuffer();
    }, this.dtmfFlushMs);
  }

  private async flushDtmfBuffer(): Promise<void> {
    if (this.dtmfTimer) {
      clearTimeout(this.dtmfTimer);
      this.dtmfTimer = null;
    }
    const digits = this.dtmfBuffer;
    this.dtmfBuffer = "";
    if (!digits || this.ended) return;

    const prompt =
      digits.length === 1
        ? `[The caller pressed the phone key "${digits}"]`
        : `[The caller entered keypad digits "${digits}"]`;
    await this.startTurn(prompt);
  }

  private clearDtmfBuffer(): void {
    if (this.dtmfTimer) {
      clearTimeout(this.dtmfTimer);
      this.dtmfTimer = null;
    }
    this.dtmfBuffer = "";
  }

  /**
   * Abort whatever is running and queue the new turn behind it. Everything up to
   * `this.current = …` is synchronous, so two prompts arriving back to back can
   * never run concurrently.
   */
  private async startTurn(userText: string): Promise<void> {
    this.addUserText(userText);
    const prev = this.current;
    prev?.controller.abort();
    const controller = new AbortController();
    const done = (async () => {
      if (prev) await prev.done;
      if (controller.signal.aborted || this.ended) return;
      await this.respond(controller.signal);
    })().catch((err: unknown) => {
      this.opts.logger.error({ callSid: this.callSid, err }, "turn failed");
    });
    this.current = { controller, done };
    await done;
    if (this.current?.controller === controller) this.current = null;
  }

  private async cancelCurrent(): Promise<void> {
    const cur = this.current;
    if (!cur) return;
    cur.controller.abort();
    await cur.done;
    if (this.current === cur) this.current = null;
  }

  /** Consecutive caller utterances (e.g. a turn superseded before it started) merge into one user message. */
  private addUserText(text: string): void {
    const last = this.history.at(-1);
    if (last?.role === "user") last.content += `\n${text}`;
    else this.history.push({ role: "user", content: text });
  }

  private async respond(signal: AbortSignal): Promise<void> {
    const toolCtx: ToolContext = { callSid: this.callSid ?? "", from: this.setup?.from ?? "", to: this.setup?.to ?? "" };
    const started = Date.now();
    let firstTokenLogged = false;
    let spokenThisTurn = "";
    let effect: ToolEffect | undefined;

    for (let round = 0; round <= this.maxToolRounds; round++) {
      let text = "";
      const calls: ToolCall[] = [];

      try {
        for await (const ev of this.opts.provider.stream({
          system: this.system,
          messages: this.history,
          tools: this.opts.tools.map((t) => t.definition),
          signal,
        })) {
          if (signal.aborted) break;
          if (ev.type === "text") {
            const token = sanitizeForSpeech(ev.text);
            if (!token) continue;
            if (!firstTokenLogged) {
              firstTokenLogged = true;
              this.opts.logger.info({ callSid: this.callSid, ms: Date.now() - started }, "time to first token");
            }
            text += token;
            this.opts.send({ type: "text", token, last: false });
          } else if (ev.type === "tool_call") {
            calls.push(ev.call);
          }
        }
      } catch (err) {
        if (signal.aborted) {
          this.pushAssistant(text, []);
          return;
        }
        this.opts.logger.error({ callSid: this.callSid, err, provider: this.opts.provider.name }, "llm error");
        this.opts.send({ type: "text", token: FALLBACK_LINE, last: true });
        this.pushAssistant(text + FALLBACK_LINE, []);
        return;
      }

      if (signal.aborted) {
        // Never keep tool calls without results: providers reject such histories.
        this.pushAssistant(text, []);
        return;
      }
      this.pushAssistant(text, calls);
      spokenThisTurn += text;

      if (calls.length === 0) break;

      for (const call of calls) {
        const tool = this.opts.tools.find((t) => t.definition.name === call.name);
        let output: string;
        if (!tool) {
          output = `Unknown tool "${call.name}".`;
        } else {
          try {
            const result = await tool.run(call.args, toolCtx);
            output = result.output;
            effect ??= result.effect;
          } catch (err) {
            this.opts.logger.error({ callSid: this.callSid, err, tool: call.name }, "tool failed");
            output = `Tool "${call.name}" failed.`;
          }
        }
        this.opts.logger.info({ callSid: this.callSid, tool: call.name, args: call.args }, "tool called");
        this.history.push({ role: "tool", toolCallId: call.id, name: call.name, content: output });
      }

      // end_call / transfer: don't ask the model to talk again, just finish the call.
      if (effect) break;
    }

    // If the model invoked end_call / transfer_to_human without speaking first, speak a brief closing line.
    if (effect && !spokenThisTurn.trim()) {
      const closing =
        effect.kind === "transfer" ? "Connecting you to a live dispatcher now." : "Stay safe. Goodbye.";
      spokenThisTurn = closing;
      this.opts.send({ type: "text", token: closing, last: false });
    }

    // Flush TTS for this turn.
    this.opts.send({ type: "text", token: "", last: true });
    this.opts.logger.info({ callSid: this.callSid, agent: spokenThisTurn, ms: Date.now() - started }, "agent replied");

    if (effect) await this.finish(effect, spokenThisTurn, signal);
  }

  private async finish(effect: ToolEffect, spoken: string, signal: AbortSignal): Promise<void> {
    await sleep(this.speechDelayMs(spoken), signal);
    if (signal.aborted) return; // caller interrupted the goodbye; keep talking
    const handoffData =
      effect.kind === "transfer"
        ? JSON.stringify({ reasonCode: "live-agent-handoff", reason: effect.reason ?? "" })
        : JSON.stringify({ reasonCode: "end-call", reason: effect.reason ?? "" });
    this.opts.send({ type: "end", handoffData });
    this.ended = true;
    this.opts.logger.info({ callSid: this.callSid, effect }, "session ended by agent");
  }

  private pushAssistant(content: string, toolCalls: ToolCall[]): void {
    if (!content && toolCalls.length === 0) return;
    this.history.push({ role: "assistant", content, ...(toolCalls.length ? { toolCalls } : {}) });
  }

  /** After barge-in, the model should only "remember" what the caller actually heard. */
  private trimLastAssistant(heard: string): void {
    for (let i = this.history.length - 1; i >= 0; i--) {
      const m = this.history[i];
      if (m?.role === "assistant" && !m.toolCalls?.length) {
        m.content = heard ? `${heard}… [interrupted by caller]` : "[interrupted by caller before speaking]";
        return;
      }
      if (m?.role === "user") return;
    }
  }
}

/** Strip characters that TTS would read aloud or that indicate markdown. */
export function sanitizeForSpeech(token: string): string {
  return token.replace(/[*_#`~]/g, "");
}

function sleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal.aborted) return resolve();
    const t = setTimeout(resolve, ms);
    signal.addEventListener("abort", () => {
      clearTimeout(t);
      resolve();
    }, { once: true });
  });
}
