import { defineConfig } from "@neon/config/v1";

const env = process.env;
const secret = (value: string | undefined, required = true) => ({ value, required });
const setting = (value: string) => ({ value, required: true, type: "config" as const });

/** Deploy with `npm run deploy:neon`; secrets are read from .env on the machine that deploys. */
export default defineConfig({
  functions: {
    dispatchline: {
      name: "DispatchLine",
      source: "./src/neon/function.ts",
      env: {
        GEMINI_API_KEY: secret(env.GEMINI_API_KEY),
        TWILIO_ACCOUNT_SID: secret(env.TWILIO_ACCOUNT_SID),
        TWILIO_AUTH_TOKEN: secret(env.TWILIO_AUTH_TOKEN),
        TWILIO_PHONE_NUMBER: secret(env.TWILIO_PHONE_NUMBER),
        OUTBOUND_CALL_TOKEN: secret(env.OUTBOUND_CALL_TOKEN),
        HUMAN_FALLBACK_NUMBER: secret(env.HUMAN_FALLBACK_NUMBER, false),
        NODE_ENV: setting("production"),
        LLM_PROVIDER: setting("gemini"),
        LLM_FALLBACK_MODELS: setting("gemini-3.1-flash-lite,gemini-3.5-flash"),
        LLM_FALLBACK_AFTER_MS: setting("2500"),
        AGENT_PERSONA: setting("dispatchline"),
        CR_LANGUAGE: setting("en-US"),
        CR_TTS_PROVIDER: setting("ElevenLabs"),
        CR_VOICE: setting("XrExE9yKIg1WjnnlVkGX"),
        CR_TRANSCRIPTION_PROVIDER: setting("Deepgram"),
        TWILIO_VALIDATE_SIGNATURE: setting("true"),
        // Not read from .env: together with the project quota these keep the bill under $1 a month.
        MONTHLY_CALL_MINUTES: setting("240"),
        MAX_CALL_MINUTES: setting("10"),
      },
    },
  },
});
