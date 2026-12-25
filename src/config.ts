import "dotenv/config";
import { z } from "zod";

const bool = z
  .enum(["true", "false", "1", "0"])
  .transform((v) => v === "true" || v === "1");

/** Function slug in neon.ts; part of the public URL. */
export const NEON_FUNCTION_SLUG = "dispatchline";

export const LLM_PROVIDERS = ["anthropic", "gemini", "deepseek", "openai", "mock"] as const;

const EnvSchema = z.object({
  PORT: z.coerce.number().int().positive().default(8080),
  HOST: z.string().default("0.0.0.0"),
  LOG_LEVEL: z.string().default("info"),

  /** Public HTTPS base URL Twilio can reach, e.g. https://abc.ngrok.app (no trailing slash). */
  PUBLIC_BASE_URL: z.string().url().optional(),

  TWILIO_ACCOUNT_SID: z.string().optional(),
  TWILIO_AUTH_TOKEN: z.string().optional(),
  /** E.164 number you bought in Twilio, e.g. +15551234567 */
  TWILIO_PHONE_NUMBER: z.string().optional(),
  /** Verify X-Twilio-Signature on webhooks. Turn off only for local experiments. */
  TWILIO_VALIDATE_SIGNATURE: bool.default(true),

  /** Bearer token protecting POST /calls/outbound (judges' outbound-call trigger). */
  OUTBOUND_CALL_TOKEN: z.string().optional(),
  OUTBOUND_CALLS_PER_HOUR: z.coerce.number().int().positive().default(10),
  /** Optional E.164 number to transfer to when the agent hands off to a human. */
  HUMAN_FALLBACK_NUMBER: z.string().optional(),

  LLM_PROVIDER: z.enum(LLM_PROVIDERS).default("anthropic"),
  LLM_MODEL: z.string().optional(),
  /**
   * Comma-separated backup models, tried in order when the main model is rate limited or stalls.
   * A bare name uses LLM_PROVIDER; `provider:model` names another vendor, whose capacity is separate,
   * e.g. "anthropic:claude-haiku-5-5,gemini-3.1-flash-lite".
   */
  LLM_FALLBACK_MODELS: z
    .string()
    .default("")
    .transform((v) => v.split(",").map((m) => m.trim()).filter(Boolean)),
  LLM_FALLBACK_AFTER_MS: z.coerce.number().int().min(0).default(4000),
  LLM_MAX_TOKENS: z.coerce.number().int().positive().default(400),
  LLM_TEMPERATURE: z.coerce.number().min(0).max(2).default(0.6),

  ANTHROPIC_API_KEY: z.string().optional(),
  GEMINI_API_KEY: z.string().optional(),
  DEEPSEEK_API_KEY: z.string().optional(),
  DEEPSEEK_BASE_URL: z.string().url().default("https://api.deepseek.com"),
  OPENAI_API_KEY: z.string().optional(),
  OPENAI_BASE_URL: z.string().url().optional(),

  /** ConversationRelay voice settings (see Twilio docs for valid combinations). */
  CR_LANGUAGE: z.string().default("en-US"),
  CR_TTS_PROVIDER: z.string().default("ElevenLabs"),
  CR_VOICE: z.string().optional(),
  CR_TRANSCRIPTION_PROVIDER: z.string().default("Deepgram"),
  CR_SPEECH_MODEL: z.string().optional(),
  /** Comma-separated speech hints; overrides the persona's built-in hints. */
  CR_HINTS: z.string().optional(),
  CR_INTERRUPTIBLE: z.string().default("any"),
  CR_DTMF_DETECTION: bool.default(true),

  /** Persona key from src/agent/personas.ts */
  AGENT_PERSONA: z.string().default("default"),

  /** Optional file path to persist DispatchLine tickets as JSON across restarts. */
  DISPATCH_STORE_PATH: z.string().optional(),
  /** Debounce window (ms) for buffering multi-digit DTMF entries (e.g. 5-digit ZIP codes). */
  DTMF_FLUSH_MS: z.coerce.number().int().min(0).default(1200),

  /** Abort an LLM reply that produces no output for this long and speak a fallback line. 0 disables. */
  LLM_TIMEOUT_MS: z.coerce.number().int().min(0).default(8000),
  /** Reprompt a silent caller after this long (ms, after the agent finished speaking). 0 disables. */
  SILENCE_REPROMPT_MS: z.coerce.number().int().min(0).default(15000),
  /** Reprompts before hanging up on a silent caller. */
  SILENCE_MAX_REPROMPTS: z.coerce.number().int().min(0).max(5).default(2),

  /** Neon only: total call time allowed per calendar month (UTC), which caps the hosting bill. */
  MONTHLY_CALL_MINUTES: z.coerce.number().int().positive().default(240),
  /** Neon only: longest single call. Must stay under Neon's 15-minute waitUntil limit. */
  MAX_CALL_MINUTES: z.coerce.number().int().min(1).max(14).default(10),
});

export type AppConfig = z.infer<typeof EnvSchema>;

export const DEFAULT_MODELS: Record<AppConfig["LLM_PROVIDER"], string> = {
  // Fast models keep time-to-first-token low, which matters most on a phone call.
  anthropic: "claude-haiku-5-5",
  gemini: "gemini-3.5-flash-lite",
  deepseek: "deepseek-flash",
  openai: "gpt-5-mini",
  mock: "mock",
};

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  // Treat empty strings in .env as "unset".
  const cleaned = Object.fromEntries(Object.entries(env).filter(([, v]) => v !== undefined && v !== ""));
  if (!cleaned.PUBLIC_BASE_URL) {
    if (cleaned.RENDER_EXTERNAL_URL) {
      cleaned.PUBLIC_BASE_URL = cleaned.RENDER_EXTERNAL_URL;
    } else if (cleaned.SPACE_HOST) {
      cleaned.PUBLIC_BASE_URL = `https://${cleaned.SPACE_HOST.replace(/^https?:\/\//, "")}`;
    } else if (cleaned.NEON_BRANCH_ID && cleaned.NEON_FUNCTION_HOST_SUFFIX) {
      cleaned.PUBLIC_BASE_URL = `https://${cleaned.NEON_BRANCH_ID}-${NEON_FUNCTION_SLUG}${cleaned.NEON_FUNCTION_HOST_SUFFIX}`;
    }
  }
  const parsed = EnvSchema.safeParse(cleaned);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `  - ${i.path.join(".")}: ${i.message}`).join("\n");
    throw new Error(`Invalid environment configuration:\n${issues}`);
  }
  return parsed.data;
}

/**
 * Settings that parse fine but would quietly break real calls (logged at startup).
 * Example: signature validation on without an auth token rejects every Twilio webhook.
 */
export function configWarnings(config: AppConfig): string[] {
  const warnings: string[] = [];
  if (config.TWILIO_VALIDATE_SIGNATURE && !config.TWILIO_AUTH_TOKEN) {
    warnings.push("TWILIO_VALIDATE_SIGNATURE=true but TWILIO_AUTH_TOKEN is empty: every Twilio webhook will be rejected.");
  }
  if (!config.PUBLIC_BASE_URL) {
    warnings.push("PUBLIC_BASE_URL is not set: signature checks and the relay URL fall back to request headers.");
  }
  if (config.AGENT_PERSONA === "dispatchline" && !config.HUMAN_FALLBACK_NUMBER) {
    warnings.push("HUMAN_FALLBACK_NUMBER is not set: emergencies get 911 advice but cannot be transferred to a person.");
  }
  if (config.LLM_FALLBACK_MODELS.length > 0 && config.LLM_TIMEOUT_MS > 0 && config.LLM_FALLBACK_AFTER_MS >= config.LLM_TIMEOUT_MS) {
    warnings.push("LLM_FALLBACK_AFTER_MS is not below LLM_TIMEOUT_MS: a stalled model times out before a backup model is tried.");
  }
  return warnings;
}

export function modelFor(config: AppConfig): string {
  return config.LLM_MODEL ?? DEFAULT_MODELS[config.LLM_PROVIDER];
}
