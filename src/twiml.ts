import twilio from "twilio";
import type { AppConfig } from "./config.js";
import type { Persona } from "./agent/personas.js";

const { VoiceResponse } = twilio.twiml;

export interface RelayTwimlOptions {
  greetingOverride?: string;
  customParameters?: Record<string, string>;
  /** Path of the relay WebSocket. Defaults to /relay. */
  relayPath?: string;
}

export function wsUrlFrom(publicBaseUrl: string, path = "/relay"): string {
  return publicBaseUrl.replace(/^http/, "ws").replace(/\/$/, "") + path;
}

/** TwiML that connects the call to our WebSocket through ConversationRelay. */
export function conversationRelayTwiml(
  config: AppConfig,
  persona: Persona,
  publicBaseUrl: string,
  opts: RelayTwimlOptions = {},
): string {
  const response = new VoiceResponse();
  const connect = response.connect({ action: `${publicBaseUrl.replace(/\/$/, "")}/voice/handoff` });
  const hints = config.CR_HINTS || persona.hints;
  const relay = connect.conversationRelay({
    url: wsUrlFrom(publicBaseUrl, opts.relayPath),
    welcomeGreeting: opts.greetingOverride ?? persona.greeting,
    language: config.CR_LANGUAGE,
    ttsProvider: config.CR_TTS_PROVIDER,
    transcriptionProvider: config.CR_TRANSCRIPTION_PROVIDER,
    interruptible: config.CR_INTERRUPTIBLE,
    dtmfDetection: config.CR_DTMF_DETECTION,
    ...(config.CR_VOICE ? { voice: config.CR_VOICE } : {}),
    ...(config.CR_SPEECH_MODEL ? { speechModel: config.CR_SPEECH_MODEL } : {}),
    ...(hints ? { hints } : {}),
  });
  if (opts.customParameters) {
    for (const [name, value] of Object.entries(opts.customParameters)) {
      if (value) relay.parameter({ name, value });
    }
  }
  return response.toString();
}

/** Spoken when no more calls can be taken; keeps the 911 advice for anyone in danger. */
export function atCapacityTwiml(): string {
  const response = new VoiceResponse();
  response.say(
    "Sorry, Dispatch Line can't take calls right now. If anyone is hurt or in danger, please hang up and dial 911. Goodbye.",
  );
  response.hangup();
  return response.toString();
}

/** TwiML returned to <Connect action> after the agent sends `end`. */
export function handoffTwiml(handoffData: string | undefined, humanFallbackNumber: string | undefined): string {
  const response = new VoiceResponse();
  let reasonCode: string | undefined;
  try {
    reasonCode = handoffData ? (JSON.parse(handoffData) as { reasonCode?: string }).reasonCode : undefined;
  } catch {
    reasonCode = undefined;
  }

  if (reasonCode === "live-agent-handoff" && humanFallbackNumber) {
    response.say("Connecting you to a person now.");
    response.dial(humanFallbackNumber);
  } else {
    response.hangup();
  }
  return response.toString();
}
