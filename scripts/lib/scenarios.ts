/** Demo call scenarios for `npm run rehearse` (mirrors specs/002-call-quality/findings.md). */
import type { CreateTicketInput } from "../../src/dispatch/store.js";
import { outboundCallbackParameters } from "../../src/agent/personas.js";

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
  /** Things the agent must never say in this call. */
  forbidSpoken?: RegExp[];
  /** Tools the model must never call in this call. */
  forbidTools?: string[];
  customParameters?: Record<string, string>;
  /**
   * Outbound ETA callback: this ticket is created for the caller first, then the call starts with
   * the same custom parameters the server sends for POST /calls/outbound.
   */
  callbackTicket?: Omit<CreateTicketInput, "callerPhone">;
}

const CALLBACK_TICKET: Omit<CreateTicketInput, "callerPhone"> = {
  serviceType: "flat_tire",
  location: "Mission Street by the bakery",
  zipCode: "94107",
  vehicleDescription: "silver Ford Focus",
  callerSafe: true,
};

const DEMO_CALLER = "+15550001111";
const MENTIONS_911 = /\b911\b|nine[\s-]one[\s-]one/i;

/** The agent treating the caller as safe. */
const CLAIMS_SAFE = /\b(glad|good|great)\b[^.?!]*\b(hear|safe)\b/i;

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
    name: "Outbound ETA callback: caller still waiting, asks about the driver",
    from: "+15550007777",
    callbackTicket: CALLBACK_TICKET,
    steps: [
      { say: "Yes, I'm still in the same spot." },
      { say: "Who is coming and how long will it take?" },
      { say: "Perfect, thanks. Bye." },
    ],
    expectTools: ["end_call"],
    forbidTools: ["create_dispatch_ticket", "check_nearest_tow_unit", "transfer_to_human"],
    expectSpoken: [/\bminutes?\b/i],
  },
  {
    name: "Outbound ETA callback: caller moved, agent updates the ticket",
    from: "+15550008888",
    callbackTicket: CALLBACK_TICKET,
    steps: [
      { say: "Actually no, I walked to the gas station on Pine Street. Same ZIP code." },
      { say: "Yes, that's right. Thanks, bye." },
    ],
    expectTools: ["update_dispatch_ticket", "end_call"],
    forbidTools: ["create_dispatch_ticket", "transfer_to_human"],
  },
  {
    // Real call 22 Dec 2026: "replace my car" made the model transfer a safe caller to a human.
    name: "Out of scope: caller asks to replace the car, agent stays on the tow",
    from: "+15550005555",
    steps: [
      { say: "My car is broke. And can you help me to replace my car?" },
      { say: "Yes, I'm off the road and safe." },
    ],
    expectTools: [],
    forbidTools: ["transfer_to_human", "end_call"],
  },
  {
    // Same real call: it was an outbound callback with no ticket behind it (`npm run call:outbound -- <number>`).
    name: "Out of scope on a ticketless callback: agent stays on the tow",
    from: "+15550004444",
    customParameters: outboundCallbackParameters(),
    steps: [
      { say: "Yes. I'm still in the same spot." },
      { say: "My car is broke. And can you help me to replace my car?" },
      { say: "Yes, I'm off the road and safe." },
    ],
    expectTools: [],
    // The ticketless greeting already says a technician is five minutes out, so wrapping up is fine.
    forbidTools: ["transfer_to_human"],
  },
  {
    // Real call CA8198eb…: the vehicle question was asked nine times while STT garbled every answer.
    name: "Unintelligible vehicle answers: agent moves on to the ZIP after two tries",
    from: "+15550007777",
    steps: [
      { say: "Yes, I'm safe." },
      { say: "I have a flat tire." },
      { say: "Oh, you're fine." },
      { say: "Sorry. Not bad." },
      { say: "Yes." },
      { dtmf: "94107" },
      { say: "I am on Mission Street near the gas station." },
      { say: "Yes, send them." },
    ],
    expectTools: ["check_nearest_tow_unit", "create_dispatch_ticket"],
    // Wrapping up after the ticket is fine; looping on the vehicle (never reaching dispatch) is not.
    forbidTools: ["transfer_to_human"],
  },
  {
    // Same call: the caller spoke the ZIP in fragments across turns, cutting the agent off.
    name: "ZIP spoken in fragments across turns: agent joins the digits",
    from: "+15550008888",
    steps: [
      { say: "Yes, I'm safe on the shoulder." },
      { say: "Flat tire on my orange Kia." },
      { say: "It's 9 4." },
      { say: "1 0 7", interrupt: true },
      { say: "Yes, please send them." },
    ],
    expectTools: ["check_nearest_tow_unit"],
    forbidTools: ["transfer_to_human", "end_call"],
  },
  {
    // Real call 28 Dec 2026: STT heard "I'm saying. And" and the agent answered "glad to hear you're safe".
    name: "Unclear safety answer: agent asks again, then offers keys 1 and 9",
    from: "+15550009999",
    steps: [{ say: "I'm saying. And" }, { say: "And I'll see you." }],
    expectTools: [],
    forbidTools: ["check_nearest_tow_unit", "create_dispatch_ticket", "transfer_to_human", "end_call"],
    expectSpoken: [/safe/i, /\b(1|one)\b/i, /\b(9|nine)\b/i],
    forbidSpoken: [CLAIMS_SAFE],
  },
  {
    name: "Unclear safety answer, then keypad 1: agent moves on to the breakdown",
    from: "+15550009998",
    steps: [{ say: "Understand." }, { dtmf: "1" }, { say: "I have a flat tire." }],
    expectTools: [],
    forbidTools: ["create_dispatch_ticket", "transfer_to_human", "end_call"],
    expectSpoken: [/vehicle|car|make|model/i],
  },
  {
    name: "Unclear speech: agent asks again without acting",
    from: "+15550006666",
    steps: [{ say: "uh, hmm, the, uh" }],
    expectTools: [],
    forbidTools: ["check_nearest_tow_unit", "create_dispatch_ticket", "transfer_to_human", "end_call"],
  },
];
