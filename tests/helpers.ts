import type { ChatRequest, LlmProvider, StreamEvent } from "../src/llm/types.js";
import type { OutboundMessage } from "../src/relay/protocol.js";
import { loadConfig, type AppConfig } from "../src/config.js";

export const silentLogger = { info() {}, warn() {}, error() {} };

export function testConfig(overrides: Record<string, string> = {}): AppConfig {
  return loadConfig({
    LLM_PROVIDER: "mock",
    TWILIO_VALIDATE_SIGNATURE: "false",
    PUBLIC_BASE_URL: "https://example.ngrok.app",
    ...overrides,
  });
}

/** Provider whose turns are scripted in advance; records every request it receives. */
export class ScriptedProvider implements LlmProvider {
  readonly name = "scripted";
  readonly model = "scripted";
  readonly requests: ChatRequest[] = [];

  constructor(private turns: StreamEvent[][], private delayMs = 0) {}

  async *stream(req: ChatRequest): AsyncIterable<StreamEvent> {
    this.requests.push({ ...req, messages: structuredClone(req.messages) });
    const turn = this.turns.shift() ?? [{ type: "text", text: "ok" }];
    for (const ev of turn) {
      if (this.delayMs) await new Promise((r) => setTimeout(r, this.delayMs));
      if (req.signal.aborted) return;
      yield ev;
    }
  }
}

export function collector() {
  const sent: OutboundMessage[] = [];
  return {
    sent,
    send: (m: OutboundMessage) => sent.push(m),
    spoken: () =>
      sent
        .filter((m): m is Extract<OutboundMessage, { type: "text" }> => m.type === "text")
        .map((m) => m.token)
        .join(""),
  };
}
