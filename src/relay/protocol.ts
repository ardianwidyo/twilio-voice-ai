/**
 * Twilio ConversationRelay WebSocket messages.
 * Reference: https://www.twilio.com/docs/voice/conversationrelay/websocket-messages
 */

// ---- Twilio → app -------------------------------------------------------

export interface SetupMessage {
  type: "setup";
  sessionId: string;
  callSid: string;
  accountSid?: string;
  parentCallSid?: string;
  from: string;
  to: string;
  forwardedFrom?: string;
  callType?: string;
  callerName?: string;
  direction?: string;
  callStatus?: string;
  customParameters?: Record<string, string>;
}

export interface PromptMessage {
  type: "prompt";
  voicePrompt: string;
  lang?: string;
  /** false for partial prompts (only when partialPrompts is enabled). */
  last: boolean;
}

export interface DtmfMessage {
  type: "dtmf";
  digit: string;
}

export interface InterruptMessage {
  type: "interrupt";
  /** What the caller actually heard before barging in. */
  utteranceUntilInterrupt: string;
  durationUntilInterruptMs: number;
}

export interface InfoMessage {
  type: "info";
  name?: string;
  value?: unknown;
}

export interface ErrorMessage {
  type: "error";
  description: string;
}

export type InboundMessage = SetupMessage | PromptMessage | DtmfMessage | InterruptMessage | InfoMessage | ErrorMessage;

// ---- app → Twilio -------------------------------------------------------

export interface TextOut {
  type: "text";
  token: string;
  last: boolean;
  lang?: string;
  interruptible?: boolean;
  preemptible?: boolean;
}

export interface PlayOut {
  type: "play";
  source: string;
  loop?: number;
  preemptible?: boolean;
  interruptible?: boolean;
}

export interface SendDigitsOut {
  type: "sendDigits";
  digits: string;
}

export interface LanguageOut {
  type: "language";
  ttsLanguage?: string;
  transcriptionLanguage?: string;
}

export interface EndOut {
  type: "end";
  /** Arrives at the <Connect action> URL as the HandoffData parameter. */
  handoffData?: string;
}

export type OutboundMessage = TextOut | PlayOut | SendDigitsOut | LanguageOut | EndOut;

export function parseInbound(raw: string): InboundMessage | null {
  try {
    const msg: unknown = JSON.parse(raw);
    if (msg && typeof msg === "object" && typeof (msg as { type?: unknown }).type === "string") {
      return msg as InboundMessage;
    }
  } catch {
    /* ignore malformed frames */
  }
  return null;
}
