import type { AgentTool } from "../agent/tools.js";
import type { Persona } from "../agent/personas.js";
import type { AppConfig } from "../config.js";
import type { LlmProvider } from "../llm/types.js";
import { parseInbound, type OutboundMessage } from "./protocol.js";
import { CallSession, type Logger } from "./session.js";

export interface RelayConnectionOptions {
  config: AppConfig;
  provider: LlmProvider;
  persona: Persona;
  tools: AgentTool[];
  logger: Logger & { debug(obj: object, msg?: string): void };
  send: (msg: OutboundMessage) => void;
}

export interface RelayConnection {
  session: CallSession;
  onMessage(raw: string): void;
  onClose(): void;
}

/** Wires one ConversationRelay socket to a CallSession, whatever server accepted the socket. */
export function openRelayConnection({ config, provider, persona, tools, logger, send }: RelayConnectionOptions): RelayConnection {
  const session = new CallSession({
    provider,
    persona,
    tools,
    dtmfFlushMs: config.DTMF_FLUSH_MS,
    llmTimeoutMs: config.LLM_TIMEOUT_MS,
    silenceTimeoutMs: config.SILENCE_REPROMPT_MS,
    maxSilenceReprompts: config.SILENCE_MAX_REPROMPTS,
    logger,
    send,
  });
  return {
    session,
    onMessage(raw) {
      const msg = parseInbound(raw);
      if (!msg) return logger.warn({ data: raw.slice(0, 200) }, "ignoring malformed relay message");
      // Shape only, never the transcript text: enough to tell "Twilio sent nothing" from "partials only".
      logger.debug(
        {
          type: msg.type,
          ...(msg.type === "prompt" ? { last: msg.last, chars: msg.voicePrompt.length, lang: msg.lang } : {}),
        },
        "relay message",
      );
      // Not awaited on purpose: an `interrupt` must be handled while a reply is still streaming.
      void session.handle(msg);
    },
    onClose() {
      void session.close();
      logger.info({ callSid: session.callSid }, "relay socket closed");
    },
  };
}
