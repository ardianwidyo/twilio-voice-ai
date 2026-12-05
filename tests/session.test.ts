import { describe, expect, it } from "vitest";
import { PERSONAS } from "../src/agent/personas.js";
import { defaultTools } from "../src/agent/tools.js";
import { MockProvider } from "../src/llm/mock.js";
import { CallSession, FALLBACK_LINE, sanitizeForSpeech } from "../src/relay/session.js";
import type { LlmProvider } from "../src/llm/types.js";
import { collector, ScriptedProvider, silentLogger } from "./helpers.js";

const setup = { type: "setup", sessionId: "VX1", callSid: "CA1", from: "+15550001111", to: "+15550002222" } as const;

function makeSession(provider: LlmProvider, humanFallback = false) {
  const out = collector();
  const session = new CallSession({
    provider,
    persona: PERSONAS.default!,
    tools: defaultTools({ humanFallback }),
    send: out.send,
    logger: silentLogger,
    speechDelayMs: () => 0,
  });
  return { session, out };
}

describe("CallSession", () => {
  it("streams tokens and closes the turn with last=true", async () => {
    const { session, out } = makeSession(new MockProvider());
    await session.handle(setup);
    await session.handle({ type: "prompt", voicePrompt: "hello there", last: true });

    expect(out.spoken()).toBe("You said: hello there. How else can I help?");
    expect(out.sent.at(-1)).toEqual({ type: "text", token: "", last: true });
    expect(session.history.map((m) => m.role)).toEqual(["user", "assistant"]);
  });

  it("ignores partial prompts", async () => {
    const { session, out } = makeSession(new MockProvider());
    await session.handle(setup);
    await session.handle({ type: "prompt", voicePrompt: "hel", last: false });
    expect(out.sent).toHaveLength(0);
  });

  it("runs a data tool and lets the model speak the result", async () => {
    const provider = new ScriptedProvider([
      [{ type: "tool_call", call: { id: "t1", name: "get_current_time", args: { timeZone: "Asia/Jakarta" } } }],
      [{ type: "text", text: "It is evening in Jakarta." }],
    ]);
    const { session, out } = makeSession(provider);
    await session.handle(setup);
    await session.handle({ type: "prompt", voicePrompt: "what time is it in Jakarta?", last: true });

    expect(out.spoken()).toBe("It is evening in Jakarta.");
    expect(session.history.map((m) => m.role)).toEqual(["user", "assistant", "tool", "assistant"]);
    const toolMsg = session.history[2];
    expect(toolMsg?.role === "tool" && toolMsg.content).toContain("Asia/Jakarta");
  });

  it("ends the call after the goodbye via end_call", async () => {
    const { session, out } = makeSession(new MockProvider());
    await session.handle(setup);
    await session.handle({ type: "prompt", voicePrompt: "ok bye", last: true });

    expect(out.spoken()).toBe("Thanks for calling. Goodbye!");
    const end = out.sent.at(-1);
    expect(end?.type).toBe("end");
    expect(JSON.parse((end as { handoffData: string }).handoffData).reasonCode).toBe("end-call");
    expect(session.isEnded).toBe(true);
  });

  it("hands off to a human with live-agent-handoff", async () => {
    const provider = new ScriptedProvider([
      [
        { type: "text", text: "Let me connect you." },
        { type: "tool_call", call: { id: "t1", name: "transfer_to_human", args: { reason: "billing" } } },
      ],
    ]);
    const { session, out } = makeSession(provider, true);
    await session.handle(setup);
    await session.handle({ type: "prompt", voicePrompt: "I need a person", last: true });
    const end = out.sent.at(-1) as { type: string; handoffData: string };
    expect(end.type).toBe("end");
    expect(JSON.parse(end.handoffData)).toEqual({ reasonCode: "live-agent-handoff", reason: "billing" });
  });

  it("stops talking on interrupt and remembers only what was heard", async () => {
    const provider = new MockProvider(20);
    const { session, out } = makeSession(provider);
    await session.handle(setup);
    const turn = session.handle({ type: "prompt", voicePrompt: "tell me a very long story please", last: true });
    await new Promise((r) => setTimeout(r, 70));
    await session.handle({ type: "interrupt", utteranceUntilInterrupt: "You said:", durationUntilInterruptMs: 500 });
    await turn;

    expect(out.sent.some((m) => m.type === "text" && m.last)).toBe(false);
    const last = session.history.at(-1);
    expect(last?.role).toBe("assistant");
    expect(last?.role === "assistant" && last.content).toBe("You said:… [interrupted by caller]");
  });

  it("never runs two replies at once and merges superseded caller text", async () => {
    const provider = new ScriptedProvider(
      [
        [{ type: "text", text: "first " }, { type: "text", text: "reply" }],
        [{ type: "text", text: "second reply" }],
      ],
      15,
    );
    const { session, out } = makeSession(provider);
    await session.handle(setup);
    const a = session.handle({ type: "prompt", voicePrompt: "one", last: true });
    const b = session.handle({ type: "prompt", voicePrompt: "two", last: true });
    await Promise.all([a, b]);

    expect(out.sent.filter((m) => m.type === "text" && m.last)).toHaveLength(1);
    const lastReq = provider.requests.at(-1)!;
    const users = lastReq.messages.filter((m) => m.role === "user").map((m) => m.content);
    expect(users).toEqual(["one\ntwo"]);
  });

  it("never leaves dangling tool calls in history after an abort", async () => {
    const provider = new ScriptedProvider(
      [[{ type: "text", text: "checking" }, { type: "tool_call", call: { id: "x", name: "get_current_time", args: {} } }]],
      30,
    );
    const { session } = makeSession(provider);
    await session.handle(setup);
    const turn = session.handle({ type: "prompt", voicePrompt: "time?", last: true });
    await new Promise((r) => setTimeout(r, 40));
    await session.handle({ type: "interrupt", utteranceUntilInterrupt: "", durationUntilInterruptMs: 10 });
    await turn;
    expect(session.history.some((m) => m.role === "assistant" && m.toolCalls?.length)).toBe(false);
  });

  it("speaks a fallback line when the LLM fails", async () => {
    const failing: LlmProvider = {
      name: "failing",
      model: "x",
      // eslint-disable-next-line require-yield
      async *stream() {
        throw new Error("boom");
      },
    };
    const { session, out } = makeSession(failing);
    await session.handle(setup);
    await session.handle({ type: "prompt", voicePrompt: "hi", last: true });
    expect(out.sent).toEqual([{ type: "text", token: FALLBACK_LINE, last: true }]);
  });

  it("treats keypad presses as caller input", async () => {
    const provider = new ScriptedProvider([[{ type: "text", text: "You pressed one." }]]);
    const { session } = makeSession(provider);
    await session.handle(setup);
    await session.handle({ type: "dtmf", digit: "1" });
    expect(provider.requests[0]?.messages[0]).toEqual({ role: "user", content: '[The caller pressed the phone key "1"]' });
  });

  it("strips markdown characters before TTS", () => {
    expect(sanitizeForSpeech("**Great** #1 `code`")).toBe("Great 1 code");
  });
});
