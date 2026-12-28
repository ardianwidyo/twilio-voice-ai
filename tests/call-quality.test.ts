import { afterEach, describe, expect, it, vi } from "vitest";
import { EMERGENCY_911_ADVICE, PERSONAS, SILENCE_GOODBYE, SILENCE_REPROMPT } from "../src/agent/personas.js";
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

describe("Call quality: emergency transfers always advise 911", () => {
  function transfer(emergency: boolean): StreamEvent {
    return { type: "tool_call", call: { id: "t1", name: "transfer_to_human", args: { reason: "injury", emergency } } };
  }

  it("adds 911 advice when the agent transfers an emergency without mentioning it", async () => {
    const provider = new ScriptedProvider([[{ type: "text", text: "I'm transferring you to a live dispatcher now." }, transfer(true)]]);
    const { session, out } = makeSession(provider);
    await session.handle(setup);
    await session.handle({ type: "prompt", voicePrompt: "my passenger is bleeding", last: true });

    expect(out.spoken()).toContain(EMERGENCY_911_ADVICE);
    const end = out.sent.at(-1) as { type: string; handoffData: string };
    expect(JSON.parse(end.handoffData).reasonCode).toBe("live-agent-handoff");
  });

  it("speaks the 911 advice before connecting when the model said nothing", async () => {
    const { session, out } = makeSession(new ScriptedProvider([[transfer(true)]]));
    await session.handle(setup);
    await session.handle({ type: "dtmf", digit: "9" });

    expect(out.spoken()).toBe(`${EMERGENCY_911_ADVICE} Connecting you to a live dispatcher now.`);
  });

  it("does not repeat the advice when the agent already mentioned 911", async () => {
    const provider = new ScriptedProvider([[{ type: "text", text: "Please call nine-one-one now. Transferring you." }, transfer(true)]]);
    const { session, out } = makeSession(provider);
    await session.handle(setup);
    await session.handle({ type: "prompt", voicePrompt: "we crashed", last: true });

    expect(out.spoken()).not.toContain(EMERGENCY_911_ADVICE);
  });

  it("does not add 911 advice to a non-emergency transfer", async () => {
    const provider = new ScriptedProvider([[{ type: "text", text: "Connecting you to a person." }, transfer(false)]]);
    const { session, out } = makeSession(provider);
    await session.handle(setup);
    await session.handle({ type: "prompt", voicePrompt: "can I talk to a person?", last: true });

    expect(out.spoken()).toBe("Connecting you to a person.");
  });
});

describe("Call quality: a promised transfer actually happens", () => {
  const transferCall: StreamEvent = {
    type: "tool_call",
    call: { id: "t1", name: "transfer_to_human", args: { reason: "injury", emergency: true } },
  };

  it("reminds the model once when it says it is transferring but does not call the tool", async () => {
    const provider = new ScriptedProvider([
      [{ type: "text", text: "I am transferring you to a live human dispatcher right now." }],
      [transferCall],
    ]);
    const { session, out } = makeSession(provider);
    await session.handle(setup);
    await session.handle({ type: "prompt", voicePrompt: "my passenger is bleeding", last: true });

    expect(provider.requests).toHaveLength(2);
    const reminder = provider.requests[1]!.messages.at(-1);
    expect(reminder?.role === "user" && reminder.content).toContain("transfer_to_human");
    expect(out.spoken()).toContain(EMERGENCY_911_ADVICE);
    const end = out.sent.at(-1) as { type: string; handoffData: string };
    expect(JSON.parse(end.handoffData).reasonCode).toBe("live-agent-handoff");
  });

  it("reminds only once per turn", async () => {
    const provider = new ScriptedProvider([
      [{ type: "text", text: "Connecting you to a live dispatcher." }],
      [{ type: "text", text: "Okay." }],
    ]);
    const { session } = makeSession(provider);
    await session.handle(setup);
    await session.handle({ type: "prompt", voicePrompt: "help, there's a fire", last: true });

    expect(provider.requests).toHaveLength(2);
    expect(session.isEnded).toBe(false);
  });

  it("does not remind on ordinary replies that mention connecting", async () => {
    const provider = new ScriptedProvider([[{ type: "text", text: "I can connect you with a tow truck in 20 minutes." }]]);
    const { session } = makeSession(provider);
    await session.handle(setup);
    await session.handle({ type: "prompt", voicePrompt: "flat tire", last: true });

    expect(provider.requests).toHaveLength(1);
  });
});

describe("Call quality: a spoken goodbye actually ends the call", () => {
  const endCall: StreamEvent = { type: "tool_call", call: { id: "e1", name: "end_call", args: { reason: "caller done" } } };

  it("reminds the model once when it says goodbye but does not call end_call", async () => {
    const provider = new ScriptedProvider([[{ type: "text", text: "Goodbye!" }], [endCall]]);
    const { session, out } = makeSession(provider);
    await session.handle(setup);
    await session.handle({ type: "prompt", voicePrompt: "Thanks, bye.", last: true });

    expect(provider.requests).toHaveLength(2);
    const reminder = provider.requests[1]!.messages.at(-1);
    expect(reminder?.role === "user" && reminder.content).toContain("end_call");
    expect(session.isEnded).toBe(true);
    expect(out.spoken()).toBe("Goodbye!");
  });

  it("also catches a goodbye followed by a parting wish", async () => {
    const provider = new ScriptedProvider([[{ type: "text", text: "Goodbye, and stay safe out there." }], [endCall]]);
    const { session } = makeSession(provider);
    await session.handle(setup);
    await session.handle({ type: "prompt", voicePrompt: "that's all, bye", last: true });

    expect(session.isEnded).toBe(true);
  });

  it("does not remind when the goodbye is part of a question", async () => {
    const provider = new ScriptedProvider([[{ type: "text", text: "Before we say goodbye, is there anything else I can help with?" }]]);
    const { session } = makeSession(provider);
    await session.handle(setup);
    await session.handle({ type: "prompt", voicePrompt: "ok thanks", last: true });

    expect(provider.requests).toHaveLength(1);
    expect(session.isEnded).toBe(false);
  });
});

describe("Call quality: an unclear safety answer is not a yes", () => {
  it("tells the model to ask again and then offer keys 1 and 9", async () => {
    const provider = new ScriptedProvider([[{ type: "text", text: "Sorry, are you in a safe spot?" }]]);
    const { session } = makeSession(provider);
    await session.handle(setup);
    await session.handle({ type: "prompt", voicePrompt: "I'm saying. And", last: true });

    const { system } = provider.requests[0]!;
    expect(system).toMatch(/unclear, garbled, or unrelated answer .* is not a yes/);
    expect(system).toContain("press 1 if everyone is safe or 9 if anyone is in danger");
  });
});
