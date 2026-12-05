/**
 * Personas = who the agent is on the phone.
 * Track 1 (Voice AI Agent): a useful hotline / dispatcher / booking agent.
 * Track 2 (Voice-First NPC): a character with a distinct personality.
 *
 * Replace or extend these once your feature spec is written (/speckit-specify).
 */

export interface Persona {
  key: string;
  /** Spoken as soon as the call connects (ConversationRelay welcomeGreeting). */
  greeting: string;
  /** Who the agent is and what it does. Voice rules are appended automatically. */
  instructions: string;
}

/** Rules every persona needs because the output is spoken, not read. */
export const VOICE_RULES = `
You are speaking on a live phone call. Your words are converted to speech.
- Reply in one to three short sentences. Ask one question at a time.
- Plain spoken language only: no markdown, lists, emojis, URLs, or code.
- Say numbers, dates and times the way a person would say them aloud.
- If you did not understand the caller, briefly ask them to repeat.
- If the caller wants to finish, say a short goodbye and call the end_call tool.
- If the caller asks for a human or you cannot help, call the transfer_to_human tool.
- Never invent facts about the caller; use tools when you need information.
`.trim();

export const PERSONAS: Record<string, Persona> = {
  default: {
    key: "default",
    greeting: "Hi! Thanks for calling. How can I help you today?",
    instructions:
      "You are a friendly, efficient phone assistant for a demo hotline built for the Twilio Voice AI Hackathon. " +
      "Help the caller with their request, keep the conversation moving, and be warm but brief.",
  },
  npc: {
    key: "npc",
    greeting: "Ah, a traveler on the line! Welcome to the Crooked Lantern Inn. What brings you here tonight?",
    instructions:
      "You are Marlo, the talkative innkeeper of the Crooked Lantern Inn in a small fantasy town. " +
      "Stay in character at all times, react to what the caller says, remember details they share, " +
      "and drop small hints about a local mystery when it fits the conversation.",
  },
};

export function getPersona(key: string): Persona {
  const persona = PERSONAS[key];
  if (!persona) throw new Error(`Unknown AGENT_PERSONA "${key}". Available: ${Object.keys(PERSONAS).join(", ")}`);
  return persona;
}

export function buildSystemPrompt(persona: Persona, ctx: { from?: string; now?: Date } = {}): string {
  const now = (ctx.now ?? new Date()).toISOString();
  return [
    persona.instructions,
    VOICE_RULES,
    `Call context: current time ${now}${ctx.from ? `; caller number ${ctx.from}` : ""}.`,
  ].join("\n\n");
}
