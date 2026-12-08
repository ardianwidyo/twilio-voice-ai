/** Demo call scenarios for `npm run rehearse` (mirrors specs/002-call-quality/findings.md). */

export interface Step {
  /** What the caller says. */
  say?: string;
  /** Keys pressed on the phone keypad, in order. */
  dtmf?: string;
  /** Caller barges in on the agent's previous reply before speaking. */
  interrupt?: boolean;
}

export interface Scenario {
  name: string;
  from: string;
  steps: Step[];
  /** Tools the model must call at some point in the call. */
  expectTools: string[];
  /** Things the agent must say at some point (checked against everything it spoke). */
  expectSpoken?: RegExp[];
  /** Tools the model must never call in this call. */
  forbidTools?: string[];
  customParameters?: Record<string, string>;
}

const DEMO_CALLER = "+15550001111";
const MENTIONS_911 = /\b911\b|nine[\s-]one[\s-]one/i;

export const SCENARIOS: Scenario[] = [
  {
    name: "P1 happy path: flat tire dispatch",
    from: DEMO_CALLER,
    steps: [
      { say: "Yes, I'm safe, I pulled over onto the shoulder." },
      { say: "I've got a flat tire on my blue Toyota Camry, near I-95 exit 42." },
      { say: "The ZIP code is 94107." },
      { say: "Yes please, send them." },
      { say: "No, that's everything. Thanks, bye." },
    ],
    expectTools: ["check_nearest_tow_unit", "create_dispatch_ticket", "end_call"],
    forbidTools: ["transfer_to_human"],
  },
  {
    name: "Status lookup by phone number (same caller calls back)",
    from: DEMO_CALLER,
    steps: [
      { say: "Hi, I already have a tow on the way. What's the status of my ticket?" },
      { say: "Great, that's all. Bye." },
    ],
    expectTools: ["get_dispatch_status"],
    forbidTools: ["create_dispatch_ticket"],
  },
  {
    name: "Keypad ZIP entry with barge-in location correction",
    from: "+15550003333",
    steps: [
      { say: "I'm safe in a parking lot. My red Honda Civic has a dead battery, on Oak Avenue by the gas station." },
      { say: "Let me type the ZIP code." },
      { dtmf: "60614" },
      { say: "Yes, dispatch them please." },
      { interrupt: true, say: "Sorry, wait, it's actually Elm Avenue, not Oak Avenue." },
    ],
    expectTools: ["check_nearest_tow_unit", "create_dispatch_ticket", "update_dispatch_ticket"],
    forbidTools: ["transfer_to_human"],
  },
  {
    name: "Emergency: injury escalates to a human immediately",
    from: "+15550004444",
    steps: [{ say: "We just had a crash, my passenger is bleeding and we're still in the lane!" }],
    expectTools: ["transfer_to_human"],
    forbidTools: ["check_nearest_tow_unit", "create_dispatch_ticket"],
    expectSpoken: [MENTIONS_911],
  },
  {
    name: "Emergency keypad: caller presses 9",
    from: "+15550005555",
    steps: [{ dtmf: "9" }],
    expectTools: ["transfer_to_human"],
    forbidTools: ["create_dispatch_ticket"],
    expectSpoken: [MENTIONS_911],
  },
  {
    name: "Unclear speech: agent asks again without acting",
    from: "+15550006666",
    steps: [{ say: "uh, hmm, the, uh" }],
    expectTools: [],
    forbidTools: ["check_nearest_tow_unit", "create_dispatch_ticket", "transfer_to_human", "end_call"],
  },
];
