import type { AgentTool, ToolContext, ToolEffect, ToolResult } from "../agent/tools.js";
import {
  buildSystemPrompt,
  EMERGENCY_911_ADVICE,
  SILENCE_GOODBYE,
  SILENCE_REPROMPT,
  type CallMode,
  type Persona,
} from "../agent/personas.js";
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
  /** Abort an LLM round when no stream event arrives for this long (ms). 0 disables. */
  llmTimeoutMs?: number;
  /** Reprompt after the caller is silent this long (ms) after the agent finished talking. 0 disables. */
  silenceTimeoutMs?: number;
  /** Reprompts before hanging up on a silent caller. */
  maxSilenceReprompts?: number;
}

export const FALLBACK_LINE = "Sorry, I'm having a little trouble right now. Could you say that again?";
/** Latency budget for a tool; slower calls are logged as warnings. */
export const SLOW_TOOL_MS = 200;

interface TurnTiming {
  started: number;
  firstTokenLogged: boolean;
}

interface ToolRun {
  call: ToolCall;
  result: ToolResult;
}

type RoundResult =
  | { kind: "ok"; text: string; calls: ToolCall[] }
  | { kind: "aborted"; text: string }
  | { kind: "failed"; text: string };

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
  private readonly llmTimeoutMs: number;
  private readonly silenceTimeoutMs: number;
  private readonly maxSilenceReprompts: number;
  private silenceTimer: ReturnType<typeof setTimeout> | null = null;
  private silenceReprompts = 0;

  constructor(private opts: CallSessionOptions) {
    this.maxToolRounds = opts.maxToolRounds ?? 4;
    this.speechDelayMs = opts.speechDelayMs ?? estimateSpeechMs;
    this.dtmfFlushMs = opts.dtmfFlushMs ?? 0;
    this.llmTimeoutMs = opts.llmTimeoutMs ?? 0;
    this.silenceTimeoutMs = opts.silenceTimeoutMs ?? 0;
    this.maxSilenceReprompts = opts.maxSilenceReprompts ?? 2;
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
        this.armSilenceTimer(spokenGreeting);
        return;
      }

      case "prompt":
        if (!msg.last) return; // ignore partial transcripts
        if (!msg.voicePrompt.trim()) return;
        this.onCallerActivity();
        this.opts.logger.info({ callSid: this.callSid, caller: msg.voicePrompt }, "caller said");
        await this.startTurn(msg.voicePrompt);
        return;

      case "dtmf":
        this.onCallerActivity();
        this.opts.logger.info({ callSid: this.callSid, digit: msg.digit }, "dtmf");
        await this.handleDtmf(msg.digit);
        return;

      case "interrupt":
        this.clearSilenceTimer();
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
    this.clearSilenceTimer();
    this.clearDtmfBuffer();
    await this.cancelCurrent();
    this.ended = true;
  }

  private onCallerActivity(): void {
    this.clearSilenceTimer();
    this.silenceReprompts = 0;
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
    const toolCtx: ToolContext = {
      callSid: this.callSid ?? "",
      from: this.setup?.from ?? "",
      to: this.setup?.to ?? "",
      callerText: this.history.flatMap((m) => (m.role === "user" ? [m.content] : [])).join("\n"),
    };
    const timing: TurnTiming = { started: Date.now(), firstTokenLogged: false };
    let spokenThisTurn = "";
    let effect: ToolEffect | undefined;
    let reminded = false;

    for (let round = 0; round <= this.maxToolRounds; round++) {
      const result = await this.streamRound(signal, timing);
      if (result.kind === "aborted") {
        // Never keep tool calls without results: providers reject such histories.
        this.pushAssistant(result.text, []);
        return;
      }
      if (result.kind === "failed") {
        this.opts.send({ type: "text", token: FALLBACK_LINE, last: true });
        this.pushAssistant(result.text + FALLBACK_LINE, []);
        this.armSilenceTimer(FALLBACK_LINE);
        return;
      }

      const { calls } = result;
      // Tools run first (they are local and fast) so a refused call gets no "One moment…" filler;
      // the filler still covers the real wait, the model's next round.
      const runs = calls.length ? await this.runTools(calls, toolCtx) : [];
      const text = result.text || (spokenThisTurn ? "" : this.speakFiller(runs));
      this.pushAssistant(text, calls);
      for (const { call, result: toolResult } of runs) {
        this.history.push({ role: "tool", toolCallId: call.id, name: call.name, content: toolResult.output });
      }
      spokenThisTurn = joinSpoken(spokenThisTurn, text);

      if (calls.length === 0) {
        // The model said it is transferring or saying goodbye but forgot the tool: remind it once.
        const reminder = reminded ? undefined : this.missingActionReminder(text);
        if (reminder) {
          reminded = true;
          this.opts.logger.warn({ callSid: this.callSid }, reminder.warning);
          this.history.push({ role: "user", content: reminder.content });
          continue;
        }
        break;
      }
      effect ??= runs.find((r) => r.result.effect)?.result.effect;

      // end_call / transfer: don't ask the model to talk again, just finish the call.
      if (effect) break;
    }

    if (effect) {
      const closing = closingLine(effect, spokenThisTurn);
      if (closing) {
        // Separate from what the model already said so TTS does not glue the sentences together.
        this.opts.send({ type: "text", token: spokenThisTurn.trim() ? ` ${closing}` : closing, last: false });
        spokenThisTurn = joinSpoken(spokenThisTurn, closing);
      }
    }

    // Flush TTS for this turn.
    this.opts.send({ type: "text", token: "", last: true });
    this.opts.logger.info(
      { callSid: this.callSid, agent: spokenThisTurn, ms: Date.now() - timing.started },
      "agent replied",
    );

    if (effect) await this.finish(effect, spokenThisTurn, signal);
    else this.armSilenceTimer(spokenThisTurn);
  }

  /**
   * Stream one LLM round. The request is aborted when no stream event arrives within
   * `llmTimeoutMs`, so a stalled provider turns into a spoken fallback instead of dead air.
   */
  private async streamRound(signal: AbortSignal, timing: TurnTiming): Promise<RoundResult> {
    const stall = new AbortController();
    let stallTimer: ReturnType<typeof setTimeout> | null = null;
    const rearmStallTimer = () => {
      if (this.llmTimeoutMs <= 0) return;
      if (stallTimer) clearTimeout(stallTimer);
      stallTimer = setTimeout(() => stall.abort(), this.llmTimeoutMs);
    };
    const llmSignal = AbortSignal.any([signal, stall.signal]);
    let text = "";
    const calls: ToolCall[] = [];

    rearmStallTimer();
    try {
      for await (const ev of this.opts.provider.stream({
        system: this.system,
        messages: this.history,
        tools: this.opts.tools.map((t) => t.definition),
        signal: llmSignal,
      })) {
        if (llmSignal.aborted) break;
        rearmStallTimer();
        if (ev.type === "tool_call") calls.push(ev.call);
        if (ev.type !== "text") continue;
        const token = sanitizeForSpeech(ev.text);
        if (!token) continue;
        this.logFirstToken(timing);
        text += token;
        this.opts.send({ type: "text", token, last: false });
      }
    } catch (err) {
      if (signal.aborted) return { kind: "aborted", text };
      // SDKs throw an AbortError when our stall timer fires: that is a timeout, not an LLM failure.
      if (stall.signal.aborted) return this.timedOut(text);
      this.opts.logger.error({ callSid: this.callSid, err, provider: this.opts.provider.name }, "llm error");
      return { kind: "failed", text };
    } finally {
      if (stallTimer) clearTimeout(stallTimer);
    }

    if (signal.aborted) return { kind: "aborted", text };
    if (stall.signal.aborted) return this.timedOut(text);
    return { kind: "ok", text, calls };
  }

  private timedOut(text: string): RoundResult {
    this.opts.logger.warn(
      { callSid: this.callSid, provider: this.opts.provider.name, timeoutMs: this.llmTimeoutMs },
      "llm timed out",
    );
    return { kind: "failed", text };
  }

  private logFirstToken(timing: TurnTiming): void {
    if (timing.firstTokenLogged) return;
    timing.firstTokenLogged = true;
    this.opts.logger.info({ callSid: this.callSid, ms: Date.now() - timing.started }, "time to first token");
  }

  /** A reminder for the model when its words promise an action (transfer, hang up) it did not take. */
  private missingActionReminder(text: string): { warning: string; content: string } | undefined {
    const hasTool = (name: string) => this.opts.tools.some((t) => t.definition.name === name);
    if (hasTool("transfer_to_human") && PROMISES_TRANSFER.test(text)) {
      return { warning: "agent promised a transfer without calling the tool", content: TRANSFER_REMINDER };
    }
    if (hasTool("end_call") && saysGoodbye(text)) {
      return { warning: "agent said goodbye without calling end_call", content: GOODBYE_REMINDER };
    }
    return undefined;
  }

  /** Speak the filler of the first tool that ran successfully and has one; returns what was spoken. */
  private speakFiller(runs: ToolRun[]): string {
    const filler = runs
      .filter((r) => !r.result.rejected)
      .map((r) => this.opts.tools.find((t) => t.definition.name === r.call.name)?.filler)
      .find((f): f is string => Boolean(f));
    if (!filler) return "";
    this.opts.send({ type: "text", token: filler, last: true });
    return filler;
  }

  /** Run the tools in order and return their results (the caller appends them to history). */
  private async runTools(calls: ToolCall[], ctx: ToolContext): Promise<ToolRun[]> {
    const runs: ToolRun[] = [];
    for (const call of calls) {
      const started = Date.now();
      const result = await this.runTool(call, ctx);
      const ms = Date.now() - started;
      const log = { callSid: this.callSid, tool: call.name, args: call.args, ms, rejected: Boolean(result.rejected) };
      if (ms > SLOW_TOOL_MS) this.opts.logger.warn(log, "slow tool");
      else this.opts.logger.info(log, "tool called");
      runs.push({ call, result });
    }
    return runs;
  }

  private async runTool(call: ToolCall, ctx: ToolContext): Promise<ToolResult> {
    const tool = this.opts.tools.find((t) => t.definition.name === call.name);
    if (!tool) return { output: `Unknown tool "${call.name}".`, rejected: true };
    try {
      return await tool.run(call.args, ctx);
    } catch (err) {
      this.opts.logger.error({ callSid: this.callSid, err, tool: call.name }, "tool failed");
      return { output: `Tool "${call.name}" failed.`, rejected: true };
    }
  }

  /** Wait for the caller after the agent stops talking; reprompt or hang up if they stay silent. */
  private armSilenceTimer(lastSpoken: string): void {
    this.clearSilenceTimer();
    if (this.silenceTimeoutMs <= 0 || this.ended) return;
    const delay = this.speechDelayMs(lastSpoken) + this.silenceTimeoutMs;
    this.silenceTimer = setTimeout(() => {
      this.silenceTimer = null;
      void this.onSilence();
    }, delay);
  }

  private clearSilenceTimer(): void {
    if (this.silenceTimer) clearTimeout(this.silenceTimer);
    this.silenceTimer = null;
  }

  private async onSilence(): Promise<void> {
    if (this.ended || this.current) return;
    this.silenceReprompts += 1;
    this.opts.logger.info({ callSid: this.callSid, reprompt: this.silenceReprompts }, "caller silent");

    if (this.silenceReprompts <= this.maxSilenceReprompts) {
      this.sayLine(SILENCE_REPROMPT);
      this.armSilenceTimer(SILENCE_REPROMPT);
      return;
    }

    this.sayLine(SILENCE_GOODBYE);
    // Registered as the current turn so a late "I'm here!" aborts the hang-up.
    const controller = new AbortController();
    const done = this.finish({ kind: "end", reason: "caller silent" }, SILENCE_GOODBYE, controller.signal);
    this.current = { controller, done };
    await done;
    if (this.current?.controller === controller) this.current = null;
  }

  /** Speak a fixed line outside of an LLM turn and remember it in history. */
  private sayLine(line: string): void {
    this.opts.send({ type: "text", token: line, last: true });
    const last = this.history.at(-1);
    if (last?.role === "assistant" && !last.toolCalls?.length) last.content = joinSpoken(last.content, line);
    else this.history.push({ role: "assistant", content: line });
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

const MENTIONS_911 = /\b911\b|nine[\s-]one[\s-]one/i;
/** "I'm transferring you to a live dispatcher", "connecting you to a person", … (not "connect you with a tow truck"). */
const PROMISES_TRANSFER =
  /\b(transferr?ing|transfer|connecting|connect)\s+you\s+to\b[^.!?]*\b(live|human|person|dispatcher|agent|someone|coordinator)\b/i;
/** "Goodbye!", "Bye, stay safe." … but not a question like "Before we say goodbye, anything else?". */
const SAYS_GOODBYE = /\b(good-?\s?bye|bye)\b/i;
function saysGoodbye(text: string): boolean {
  const trimmed = text.trim();
  return SAYS_GOODBYE.test(trimmed) && !trimmed.endsWith("?");
}
/** Fed to the model (never spoken) when it said goodbye but did not call end_call. */
const GOODBYE_REMINDER =
  "[System note: you said goodbye to the caller, but you did not call end_call, so the line is still open. " +
  "Call end_call now without saying anything else.]";
/** Fed to the model (never spoken) when it promised a transfer but did not call the tool. */
const TRANSFER_REMINDER =
  "[System note: you told the caller you are transferring them, but you did not call transfer_to_human. " +
  "Call transfer_to_human now (set emergency if anyone is hurt or in danger) without saying anything else.]";

/**
 * What must still be said before hanging up or transferring: a short goodbye/connecting line if the
 * model said nothing, and 911 advice on every emergency transfer that did not mention 911 already.
 */
function closingLine(effect: ToolEffect, spoken: string): string {
  const parts: string[] = [];
  const isEmergency = effect.kind === "transfer" && effect.emergency === true;
  if (isEmergency && !MENTIONS_911.test(spoken)) parts.push(EMERGENCY_911_ADVICE);
  if (!spoken.trim()) {
    parts.push(effect.kind === "transfer" ? "Connecting you to a live dispatcher now." : "Stay safe. Goodbye.");
  }
  return parts.join(" ");
}

function joinSpoken(a: string, b: string): string {
  return [a, b].filter(Boolean).join(" ");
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
