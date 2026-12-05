import type { ChatRequest, LlmProvider, StreamEvent } from "./types.js";

/**
 * Offline provider for tests and for trying the call flow without an API key.
 * - Says "goodbye"/"bye" → calls the end_call tool.
 * - Anything else → echoes it back, streamed word by word.
 */
export class MockProvider implements LlmProvider {
  readonly name = "mock";
  readonly model = "mock";

  constructor(private delayMs = 0) {}

  async *stream(req: ChatRequest): AsyncIterable<StreamEvent> {
    const last = req.messages.at(-1);

    if (last?.role === "tool") {
      yield* this.words("Okay, done.", req.signal);
      yield { type: "done" };
      return;
    }

    const said = last?.role === "user" ? last.content : "";
    if (/\b(good)?bye\b/i.test(said) && req.tools.some((t) => t.name === "end_call")) {
      yield* this.words("Thanks for calling. Goodbye!", req.signal);
      yield { type: "tool_call", call: { id: "mock_end", name: "end_call", args: { reason: "caller said goodbye" } } };
      yield { type: "done" };
      return;
    }

    yield* this.words(`You said: ${said}. How else can I help?`, req.signal);
    yield { type: "done" };
  }

  private async *words(text: string, signal: AbortSignal): AsyncIterable<StreamEvent> {
    const parts = text.split(/(?<= )/);
    for (const p of parts) {
      if (signal.aborted) return;
      if (this.delayMs) await new Promise((r) => setTimeout(r, this.delayMs));
      if (signal.aborted) return;
      yield { type: "text", text: p };
    }
  }
}
