/**
 * Rehearse the demo scenarios against the real LLM from .env (no Twilio needed).
 * Drives CallSession exactly like ConversationRelay would and checks which tools the model calls.
 *
 *   npm run rehearse              # all scenarios
 *   npm run rehearse -- emergency # only scenarios whose name contains "emergency"
 *
 * Scenarios are spaced out (REHEARSE_PAUSE_MS, default 20 s) so a free-tier quota of ~15
 * requests per minute behaves like real, one-at-a-time calls.
 */
import { PERSONAS } from "../src/agent/personas.js";
import { dispatchTools } from "../src/agent/tools.js";
import { loadConfig } from "../src/config.js";
import { DispatchStore } from "../src/dispatch/store.js";
import { fallbackReason } from "../src/llm/fallback.js";
import { createProvider } from "../src/llm/index.js";
import type { OutboundMessage } from "../src/relay/protocol.js";
import { CallSession, type Logger } from "../src/relay/session.js";
import { SCENARIOS, type Scenario, type Step } from "./lib/scenarios.js";

interface TurnLog {
  /** Every line the agent spoke, in order. */
  transcript: string[];
  tools: Array<{ name: string; args: unknown }>;
  firstTokenMs: number[];
  problems: string[];
}

const config = loadConfig();
const provider = createProvider(config, {
  onFallback: (from, to, err) => console.log(`    (${fallbackReason(err)} on ${from}, switched to ${to})`),
});
const store = new DispatchStore(); // shared so a later scenario can look up an earlier ticket
const filter = process.argv[2]?.toLowerCase();

function captureLogger(log: TurnLog): Logger {
  const record = (level: string) => (obj: object, msg?: string) => {
    const o = obj as Record<string, unknown>;
    if (msg === "tool called" || msg === "slow tool") log.tools.push({ name: String(o.tool), args: o.args });
    if (msg === "time to first token") log.firstTokenMs.push(Number(o.ms));
    if (level !== "info") log.problems.push(`${msg}${o.err instanceof Error ? `: ${o.err.message}` : ""}`);
  };
  return { info: record("info"), warn: record("warn"), error: record("error") };
}

async function runStep(session: CallSession, step: Step, lastSpoken: string): Promise<void> {
  if (step.interrupt) {
    await session.handle({ type: "interrupt", utteranceUntilInterrupt: lastSpoken.slice(0, 30), durationUntilInterruptMs: 900 });
  }
  if (step.dtmf) {
    for (const digit of step.dtmf) await session.handle({ type: "dtmf", digit });
    // Fewer than 5 digits flush on a timer we cannot await; "#" flushes the same buffer immediately.
    if (step.dtmf.length < 5) await session.handle({ type: "dtmf", digit: "#" });
  }
  if (step.say) await session.handle({ type: "prompt", voicePrompt: step.say, last: true });
}

async function runScenario(scenario: Scenario): Promise<boolean> {
  const log: TurnLog = { transcript: [], tools: [], firstTokenMs: [], problems: [] };
  let spoken = "";
  const session = new CallSession({
    provider,
    persona: PERSONAS.dispatchline!,
    tools: dispatchTools({ store, humanFallback: true }),
    logger: captureLogger(log),
    speechDelayMs: () => 0,
    dtmfFlushMs: 1200,
    llmTimeoutMs: config.LLM_TIMEOUT_MS,
    send: (msg: OutboundMessage) => {
      if (msg.type !== "text") return;
      spoken += msg.token;
      if (msg.last && spoken.trim()) {
        console.log(`    agent> ${spoken.trim()}`);
        log.transcript.push(spoken.trim());
        spoken = "";
      }
    },
  });

  console.log(`\n▶ ${scenario.name}`);
  await session.handle({
    type: "setup",
    sessionId: "VX_rehearse",
    callSid: `CA_${scenario.name.replace(/\W+/g, "_")}`,
    from: scenario.from,
    to: "+15550002222",
    customParameters: scenario.customParameters ?? {},
  });

  let lastAgentLine = PERSONAS.dispatchline!.greeting;
  console.log(`    agent> ${lastAgentLine}`);
  for (const step of scenario.steps) {
    if (session.isEnded) break;
    const label = [step.interrupt ? "[barge-in]" : "", step.dtmf ? `[keypad ${step.dtmf}]` : "", step.say ?? ""];
    console.log(`   caller> ${label.filter(Boolean).join(" ")}`);
    await runStep(session, step, lastAgentLine);
    lastAgentLine = session.history.findLast((m) => m.role === "assistant")?.content ?? "";
  }
  const endedByAgent = session.isEnded;
  await session.close();
  return report(scenario, log, endedByAgent);
}

function report(scenario: Scenario, log: TurnLog, ended: boolean): boolean {
  const called = log.tools.map((t) => t.name);
  const missing = scenario.expectTools.filter((t) => !called.includes(t));
  const forbidden = (scenario.forbidTools ?? []).filter((t) => called.includes(t));
  const said = log.transcript.join(" ");
  const unsaid = (scenario.expectSpoken ?? []).filter((pattern) => !pattern.test(said));
  const failures = [
    ...unsaid.map((pattern) => `agent never said ${pattern}`),
    ...missing.map((t) => `expected tool ${t} was not called`),
    ...forbidden.map((t) => `tool ${t} must not be called`),
    ...log.problems,
  ];
  for (const t of log.tools) console.log(`    tool  ${t.name} ${JSON.stringify(t.args)}`);
  const ttft = log.firstTokenMs.length ? log.firstTokenMs.join(", ") : "-";
  console.log(`    first-token ms: ${ttft}${ended ? " | call ended by agent" : ""}`);
  console.log(failures.length ? `  ✗ FAIL: ${failures.join("; ")}` : "  ✓ PASS");
  return failures.length === 0;
}

const selected = SCENARIOS.filter((s) => !filter || s.name.toLowerCase().includes(filter));
console.log(`Rehearsing ${selected.length} scenario(s) with ${provider.name}/${provider.model}`);
let passed = 0;
const pauseMs = Number(process.env.REHEARSE_PAUSE_MS ?? 20_000);
for (const [index, scenario] of selected.entries()) {
  if (index > 0 && pauseMs > 0) await new Promise((r) => setTimeout(r, pauseMs));
  if (await runScenario(scenario)) passed++;
}
console.log(`\n${passed}/${selected.length} scenarios passed`);
process.exit(passed === selected.length ? 0 : 1);
