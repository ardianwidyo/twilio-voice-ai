import twilio from "twilio";
import type { AppConfig } from "./config.js";
import type { Persona } from "./agent/personas.js";

const { VoiceResponse } = twilio.twiml;

export function wsUrlFrom(publicBaseUrl: string): string {
  return publicBaseUrl.replace(/^http/, "ws").replace(/\/$/, "") + "/relay";
}

/** TwiML that connects the call to our WebSocket through ConversationRelay. */
export function conversationRelayTwiml(config: AppConfig, persona: Persona, publicBaseUrl: string): string {
  const response = new VoiceResponse();
  const connect = response.connect({ action: `${publicBaseUrl.replace(/\/$/, "")}/voice/handoff` });
  connect.conversationRelay({
    url: wsUrlFrom(publicBaseUrl),
    welcomeGreeting: persona.greeting,
    language: config.CR_LANGUAGE,
    ttsProvider: config.CR_TTS_PROVIDER,
    transcriptionProvider: config.CR_TRANSCRIPTION_PROVIDER,
    interruptible: config.CR_INTERRUPTIBLE,
    dtmfDetection: config.CR_DTMF_DETECTION,
    ...(config.CR_VOICE ? { voice: config.CR_VOICE } : {}),
    ...(config.CR_SPEECH_MODEL ? { speechModel: config.CR_SPEECH_MODEL } : {}),
  });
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
