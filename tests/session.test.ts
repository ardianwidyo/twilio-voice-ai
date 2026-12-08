import { describe, expect, it } from "vitest";
import { PERSONAS } from "../src/agent/personas.js";
import { defaultTools, dispatchTools } from "../src/agent/tools.js";
import { DispatchStore } from "../src/dispatch/store.js";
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

describe("DispatchLine CallSession flows (US1–US4)", () => {
  function makeDispatchSession(
    provider: LlmProvider,
    opts: { store?: DispatchStore; humanFallback?: boolean; dtmfFlushMs?: number } = {},
  ) {
    const store = opts.store ?? new DispatchStore();
    const out = collector();
    const session = new CallSession({
      provider,
      persona: PERSONAS.dispatchline!,
      tools: dispatchTools({ store, humanFallback: opts.humanFallback ?? true }),
      send: out.send,
      logger: silentLogger,
      speechDelayMs: () => 0,
      dtmfFlushMs: opts.dtmfFlushMs ?? 0,
    });
    return { session, out, store };
  }

  it("US1: completes roadside triage, checks nearest unit, creates ticket, and ends cleanly", async () => {
    const provider = new ScriptedProvider([
      [
        {
          type: "tool_call",
          call: { id: "c1", name: "check_nearest_tow_unit", args: { zipCode: "94107", serviceType: "flat_tire" } },
        },
      ],
      [{ type: "text", text: "Unit 14 with Marcus can be there in 20 minutes. Should I dispatch them?" }],
      [
        {
          type: "tool_call",
          call: {
            id: "c2",
            name: "create_dispatch_ticket",
            args: {
              serviceType: "flat_tire",
              location: "I-95 Exit 42",
              zipCode: "94107",
              vehicleDescription: "blue Toyota Camry",
              callerSafe: true,
            },
          },
        },
      ],
      [
        { type: "text", text: "Done, your ticket is D-L-1-0-0-1. Stay safe, goodbye." },
        { type: "tool_call", call: { id: "c3", name: "end_call", args: { reason: "dispatched" } } },
      ],
    ]);

    const { session, out, store } = makeDispatchSession(provider);
    await session.handle(setup);
    await session.handle({
      type: "prompt",
      voicePrompt: "I'm safe on the shoulder with a flat tire on my blue Toyota Camry near I-95 Exit 42, ZIP 94107.",
      last: true,
    });
    expect(out.spoken()).toContain("Unit 14");

    await session.handle({ type: "prompt", voicePrompt: "Yes, send them please.", last: true });
    expect(session.isEnded).toBe(true);
    const ticket = store.getById("DL-1001");
    expect(ticket?.location).toBe("I-95 Exit 42");
    expect(ticket?.driverName).toBe("Marcus");
  });

  it("US1: warns about duplicate active ticket and reports high-demand ZIPs", async () => {
    const store = new DispatchStore();
    store.createTicket({
      callerPhone: setup.from,
      serviceType: "flat_tire",
      location: "I-95 Exit 42",
      zipCode: "94107",
      vehicleDescription: "blue Toyota Camry",
      callerSafe: true,
    });

    const provider = new ScriptedProvider([
      [
        {
          type: "tool_call",
          call: { id: "c1", name: "check_nearest_tow_unit", args: { zipCode: "99901", serviceType: "dead_battery" } },
        },
      ],
      [{ type: "text", text: "High demand right now." }],
      [
        {
          type: "tool_call",
          call: {
            id: "c2",
            name: "create_dispatch_ticket",
            args: {
              serviceType: "dead_battery",
              location: "Oak Ave",
              zipCode: "94107",
              vehicleDescription: "red Civic",
              callerSafe: true,
            },
          },
        },
      ],
      [{ type: "text", text: "You already have ticket DL-1001 open." }],
    ]);

    const { session } = makeDispatchSession(provider, { store });
    await session.handle(setup);
    await session.handle({ type: "prompt", voicePrompt: "check 99901", last: true });
    const highDemandTool = session.history.find((m) => m.role === "tool" && m.name === "check_nearest_tow_unit");
    expect(highDemandTool?.role === "tool" && highDemandTool.content).toContain("High demand");

    await session.handle({ type: "prompt", voicePrompt: "create another one on Oak Ave, ZIP 94107", last: true });
    const dupTool = session.history.find((m) => m.role === "tool" && m.name === "create_dispatch_ticket");
    expect(dupTool?.role === "tool" && dupTool.content).toContain("DL-1001 already exists");
  });

  it("US2: buffers 5-digit DTMF ZIP codes, clears on *, flushes on #, and handles single-digit timeout", async () => {
    const provider = new ScriptedProvider([
      [{ type: "text", text: "Got ZIP 94107." }],
      [{ type: "text", text: "Got 123." }],
      [{ type: "text", text: "Confirmed safe." }],
    ]);
    const { session } = makeDispatchSession(provider, { dtmfFlushMs: 30 });
    await session.handle(setup);

    // Type 94* then re-type 94107 (5 digits -> immediate flush)
    await session.handle({ type: "dtmf", digit: "9" });
    await session.handle({ type: "dtmf", digit: "4" });
    await session.handle({ type: "dtmf", digit: "*" });
    for (const d of ["9", "4", "1", "0", "7"]) {
      await session.handle({ type: "dtmf", digit: d });
    }
    expect(provider.requests[0]?.messages.at(-1)).toEqual({
      role: "user",
      content: '[The caller entered keypad digits "94107"]',
    });

    // Type 123# -> immediate flush on #
    await session.handle({ type: "dtmf", digit: "1" });
    await session.handle({ type: "dtmf", digit: "2" });
    await session.handle({ type: "dtmf", digit: "3" });
    await session.handle({ type: "dtmf", digit: "#" });
    expect(provider.requests[1]?.messages.at(-1)).toEqual({
      role: "user",
      content: '[The caller entered keypad digits "123"]',
    });

    // Single digit "1" flushes after dtmfFlushMs
    await session.handle({ type: "dtmf", digit: "1" });
    await new Promise((r) => setTimeout(r, 60));
    expect(provider.requests[2]?.messages.at(-1)).toEqual({
      role: "user",
      content: '[The caller pressed the phone key "1"]',
    });
  });

  it("US2: updates an existing ticket after barge-in location correction", async () => {
    const store = new DispatchStore();
    store.createTicket({
      callerPhone: setup.from,
      serviceType: "flat_tire",
      location: "I-95 Exit 24",
      zipCode: "94107",
      vehicleDescription: "blue Toyota Camry",
      callerSafe: true,
    });

    const provider = new ScriptedProvider([
      [
        {
          type: "tool_call",
          call: { id: "u1", name: "update_dispatch_ticket", args: { ticketId: "DL-1001", location: "I-95 Exit 42" } },
        },
      ],
      [{ type: "text", text: "Updated to Exit 42." }],
    ]);

    const { session, out } = makeDispatchSession(provider, { store });
    await session.handle(setup);
    await session.handle({ type: "prompt", voicePrompt: "Wait, it's actually Exit 42!", last: true });
    // The model called the tool without speaking, so the tool's filler line plays first.
    expect(out.spoken()).toBe("One moment, I'm updating your request.Updated to Exit 42.");
    expect(store.getById("DL-1001")?.location).toBe("I-95 Exit 42");
  });

  it("US3: looks up ticket status by ID, by caller phone, and handles outbound_callback context", async () => {
    const store = new DispatchStore();
    store.createTicket({
      callerPhone: setup.from,
      serviceType: "flat_tire",
      location: "I-95 Exit 42",
      zipCode: "94107",
      vehicleDescription: "blue Toyota Camry",
      callerSafe: true,
    });

    const provider = new ScriptedProvider([
      [{ type: "tool_call", call: { id: "s1", name: "get_dispatch_status", args: {} } }],
      [{ type: "text", text: "Marcus is on the way." }],
      [{ type: "tool_call", call: { id: "s2", name: "get_dispatch_status", args: { ticketId: "DL-9999" } } }],
      [{ type: "text", text: "I could not find that ticket." }],
    ]);

    const { session } = makeDispatchSession(provider, { store });
    await session.handle({
      ...setup,
      customParameters: {
        mode: "outbound_callback",
        ticketId: "DL-1001",
        greeting: "Hi, quick update on ticket D-L-1-0-0-1.",
      },
    });
    expect(session.callMode).toBe("outbound_callback");
    expect(session.activeCallbackTicketId).toBe("DL-1001");

    await session.handle({ type: "prompt", voicePrompt: "Where is my driver?", last: true });
    expect(provider.requests[0]?.system).toContain("outbound ETA status callback for ticket DL-1001");
    const foundTool = session.history.find((m) => m.role === "tool" && m.toolCallId === "s1");
    expect(foundTool?.role === "tool" && foundTool.content).toContain("DL-1001");

    await session.handle({ type: "prompt", voicePrompt: "What about DL-9999?", last: true });
    const missingTool = session.history.find((m) => m.role === "tool" && m.toolCallId === "s2");
    expect(missingTool?.role === "tool" && missingTool.content).toContain("No dispatch ticket found");
  });

  it("US4: transfers immediately on injury emergency and gives 911 guidance when humanFallback is unset", async () => {
    const emergencyProvider = new ScriptedProvider([
      [
        { type: "text", text: "Please call 911 if life-threatening. Connecting you to an emergency dispatcher now." },
        { type: "tool_call", call: { id: "e1", name: "transfer_to_human", args: { reason: "caller injury" } } },
      ],
    ]);
    const { session: s1, out: out1 } = makeDispatchSession(emergencyProvider, { humanFallback: true });
    await s1.handle(setup);
    await s1.handle({ type: "prompt", voicePrompt: "I was hit and my passenger is hurt!", last: true });
    const end = out1.sent.at(-1) as { type: string; handoffData: string };
    expect(end.type).toBe("end");
    expect(JSON.parse(end.handoffData)).toEqual({ reasonCode: "live-agent-handoff", reason: "caller injury" });

    // Without humanFallback: tool returns 911 guidance and does NOT drop the call
    const noFallbackProvider = new ScriptedProvider([
      [{ type: "tool_call", call: { id: "e2", name: "transfer_to_human", args: { reason: "caller injury" } } }],
      [{ type: "text", text: "Live agents are unavailable right now. Please hang up and dial 911 immediately." }],
    ]);
    const { session: s2, out: out2 } = makeDispatchSession(noFallbackProvider, { humanFallback: false });
    await s2.handle(setup);
    await s2.handle({ type: "prompt", voicePrompt: "Transfer me to a person!", last: true });
    expect(s2.isEnded).toBe(false);
    expect(out2.spoken()).toContain("911");
  });

  it("US4: speaks a brief closing line if the model calls end_call without text", async () => {
    const provider = new ScriptedProvider([
      [{ type: "tool_call", call: { id: "bye1", name: "end_call", args: { reason: "done" } } }],
    ]);
    const { session, out } = makeDispatchSession(provider);
    await session.handle(setup);
    await session.handle({ type: "prompt", voicePrompt: "bye", last: true });
    expect(out.spoken()).toBe("Stay safe. Goodbye.");
    expect(session.isEnded).toBe(true);
  });
});
