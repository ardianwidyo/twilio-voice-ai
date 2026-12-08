import { afterEach, describe, expect, it, vi } from "vitest";
import { PERSONAS, SILENCE_GOODBYE, SILENCE_REPROMPT } from "../src/agent/personas.js";
import { dispatchTools } from "../src/agent/tools.js";
import { DispatchStore } from "../src/dispatch/store.js";
import type { ChatRequest, LlmProvider, StreamEvent } from "../src/llm/types.js";
import { CallSession, FALLBACK_LINE, type CallSessionOptions } from "../src/relay/session.js";
import { collector, ScriptedProvider, silentLogger } from "./helpers.js";

const setup = { type: "setup", sessionId: "VX1", callSid: "CA1", from: "+15550001111", to: "+15550002222" } as const;

/** Provider that never yields until the request is aborted (simulates a stalled LLM). */
class StalledProvider implements LlmProvider {
  readonly name = "stalled";
  readonly model = "stalled";
  calls = 0;
  async *stream(req: ChatRequest): AsyncIterable<StreamEvent> {
    this.calls++;
    await new Promise<void>((resolve) => req.signal.addEventListener("abort", () => resolve(), { once: true }));
  }
}

function makeSession(provider: LlmProvider, opts: Partial<CallSessionOptions> = {}) {
  const out = collector();
  const session = new CallSession({
    provider,
    persona: PERSONAS.dispatchline!,
    tools: dispatchTools({ store: new DispatchStore(), humanFallback: true }),
    send: out.send,
    logger: silentLogger,
    speechDelayMs: () => 0,
    ...opts,
  });
  return { session, out };
}

const checkUnitCall: StreamEvent = {
  type: "tool_call",
  call: { id: "c1", name: "check_nearest_tow_unit", args: { zipCode: "94107", serviceType: "flat_tire" } },
};

afterEach(() => {
  vi.useRealTimers();
});

describe("Call quality: filler lines (US1)", () => {
  it("speaks a filler line before a data tool when the model said nothing yet", async () => {
    const provider = new ScriptedProvider([[checkUnitCall], [{ type: "text", text: "Marcus is 20 minutes out." }]]);
    const { session, out } = makeSession(provider);
    await session.handle(setup);
    await session.handle({ type: "prompt", voicePrompt: "flat tire at 94107", last: true });

    const first = out.sent[0];
    expect(first).toEqual({ type: "text", token: "One moment, let me check the nearest unit for you.", last: true });
    expect(out.spoken()).toContain("Marcus is 20 minutes out.");
    const assistantWithCall = session.history.find((m) => m.role === "assistant" && m.toolCalls?.length);
    expect(assistantWithCall?.content).toBe("One moment, let me check the nearest unit for you.");
  });

  it("does not add a filler when the model already spoke", async () => {
    const provider = new ScriptedProvider([
      [{ type: "text", text: "Checking now." }, checkUnitCall],
      [{ type: "text", text: "Found one." }],
    ]);
    const { session, out } = makeSession(provider);
    await session.handle(setup);
    await session.handle({ type: "prompt", voicePrompt: "flat tire at 94107", last: true });

    expect(out.spoken()).toBe("Checking now.Found one.");
  });

  it("skips the filler when the tool rejects the call (e.g. a ZIP the caller never gave)", async () => {
    const provider = new ScriptedProvider([
      [{ type: "tool_call", call: { id: "c1", name: "check_nearest_tow_unit", args: { zipCode: "90210", serviceType: "dead_battery" } } }],
      [{ type: "text", text: "What's your ZIP code?" }],
    ]);
    const { session, out } = makeSession(provider);
    await session.handle(setup);
    await session.handle({ type: "prompt", voicePrompt: "dead battery on Oak Avenue", last: true });

    expect(out.spoken()).toBe("What's your ZIP code?");
  });

  it("does not add a filler for end_call", async () => {
    const provider = new ScriptedProvider([
      [{ type: "tool_call", call: { id: "e1", name: "end_call", args: {} } }],
    ]);
    const { session, out } = makeSession(provider);
    await session.handle(setup);
    await session.handle({ type: "prompt", voicePrompt: "bye", last: true });

    expect(out.spoken()).toBe("Stay safe. Goodbye.");
  });
});

describe("Call quality: LLM timeout (US2)", () => {
  it("aborts a stalled LLM and speaks the fallback line without ending the call", async () => {
    const provider = new StalledProvider();
    const { session, out } = makeSession(provider, { llmTimeoutMs: 20 });
    await session.handle(setup);
    await session.handle({ type: "prompt", voicePrompt: "hello?", last: true });

    expect(out.spoken()).toBe(FALLBACK_LINE);
    expect(session.isEnded).toBe(false);
    expect(session.history.at(-1)).toEqual({ role: "assistant", content: FALLBACK_LINE });
  });

  it("logs a timeout (not an LLM error) when the SDK throws on abort", async () => {
    class ThrowingOnAbortProvider extends StalledProvider {
      override async *stream(req: ChatRequest): AsyncIterable<StreamEvent> {
        yield* super.stream(req);
        throw new Error("This operation was aborted");
      }
    }
    const logged: string[] = [];
    const logger = { info() {}, warn: (_: object, msg?: string) => logged.push(`warn:${msg}`), error: (_: object, msg?: string) => logged.push(`error:${msg}`) };
    const { session, out } = makeSession(new ThrowingOnAbortProvider(), { llmTimeoutMs: 20, logger });
    await session.handle(setup);
    await session.handle({ type: "prompt", voicePrompt: "hello?", last: true });

    expect(out.spoken()).toBe(FALLBACK_LINE);
    expect(logged).toEqual(["warn:llm timed out"]);
  });

  it("does not time out a provider that keeps streaming", async () => {
    const provider = new ScriptedProvider(
      [[{ type: "text", text: "a" }, { type: "text", text: "b" }, { type: "text", text: "c" }]],
      10,
    );
    const { session, out } = makeSession(provider, { llmTimeoutMs: 40 });
    await session.handle(setup);
    await session.handle({ type: "prompt", voicePrompt: "hi", last: true });

    expect(out.spoken()).toBe("abc");
  });
});

describe("Call quality: silence handling (US3)", () => {
  it("reprompts after silence, then says goodbye and ends the call", async () => {
    vi.useFakeTimers();
    const provider = new ScriptedProvider([[{ type: "text", text: "What is your ZIP code?" }]]);
    const { session, out } = makeSession(provider, { silenceTimeoutMs: 1000, maxSilenceReprompts: 1 });
    await session.handle(setup);
    await session.handle({ type: "prompt", voicePrompt: "my car broke down", last: true });

    await vi.advanceTimersByTimeAsync(999);
    expect(out.spoken()).not.toContain(SILENCE_REPROMPT);
    await vi.advanceTimersByTimeAsync(1);
    expect(out.spoken()).toContain(SILENCE_REPROMPT);

    await vi.advanceTimersByTimeAsync(1000);
    expect(out.spoken()).toContain(SILENCE_GOODBYE);
    // Fake timers run a 0 ms timeout created mid-tick 1 ms later: let the goodbye "finish speaking".
    await vi.advanceTimersByTimeAsync(1);
    expect(session.isEnded).toBe(true);
    const end = out.sent.at(-1) as { type: string; handoffData: string };
    expect(end.type).toBe("end");
    expect(JSON.parse(end.handoffData)).toEqual({ reasonCode: "end-call", reason: "caller silent" });
  });

  it("starts the silence timer after the greeting", async () => {
    vi.useFakeTimers();
    const { session, out } = makeSession(new ScriptedProvider([]), { silenceTimeoutMs: 500 });
    await session.handle(setup);
    await vi.advanceTimersByTimeAsync(500);
    expect(out.spoken()).toBe(SILENCE_REPROMPT);
    await session.close();
  });

  it("resets the reprompt count when the caller speaks", async () => {
    vi.useFakeTimers();
    const provider = new ScriptedProvider([[{ type: "text", text: "Got it." }]]);
    const { session, out } = makeSession(provider, { silenceTimeoutMs: 500, maxSilenceReprompts: 1 });
    await session.handle(setup);
    await vi.advanceTimersByTimeAsync(500); // reprompt #1
    await session.handle({ type: "prompt", voicePrompt: "yes I'm here", last: true });
    await vi.advanceTimersByTimeAsync(500); // reprompt again, not goodbye
    expect(out.spoken().split(SILENCE_REPROMPT)).toHaveLength(3);
    expect(session.isEnded).toBe(false);
    await session.close();
  });

  it("does not end the call if the caller speaks during the silence goodbye", async () => {
    vi.useFakeTimers();
    const provider = new ScriptedProvider([[{ type: "text", text: "Great, go ahead." }]]);
    const { session } = makeSession(provider, {
      silenceTimeoutMs: 500,
      maxSilenceReprompts: 0,
      speechDelayMs: () => 300,
    });
    await session.handle(setup);
    await vi.advanceTimersByTimeAsync(800); // greeting (300) + silence (500) → goodbye starts
    await session.handle({ type: "prompt", voicePrompt: "wait, I'm here", last: true });
    await vi.advanceTimersByTimeAsync(1000);
    expect(session.isEnded).toBe(false);
    await session.close();
  });

  it("never fires after the call is closed", async () => {
    vi.useFakeTimers();
    const { session, out } = makeSession(new ScriptedProvider([]), { silenceTimeoutMs: 500 });
    await session.handle(setup);
    await session.close();
    await vi.advanceTimersByTimeAsync(5000);
    expect(out.sent).toHaveLength(0);
  });
});
