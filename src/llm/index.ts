import { modelFor, type AppConfig } from "../config.js";
import { AnthropicProvider } from "./anthropic.js";
import { FallbackProvider } from "./fallback.js";
import { GeminiProvider } from "./gemini.js";
import { MockProvider } from "./mock.js";
import { OpenAICompatibleProvider } from "./openai-compatible.js";
import type { LlmProvider } from "./types.js";

/** The configured provider, wrapped with rate-limit and stall fallbacks when LLM_FALLBACK_MODELS is set. */
export function createProvider(
  config: AppConfig,
  opts: { onFallback?: (from: string, to: string, err: unknown) => void } = {},
): LlmProvider {
  const primary = providerFor(config, modelFor(config));
  if (config.LLM_PROVIDER === "mock" || config.LLM_FALLBACK_MODELS.length === 0) return primary;
  const backups = config.LLM_FALLBACK_MODELS.map((model) => providerFor(config, model));
  return new FallbackProvider([primary, ...backups], {
    onFallback: opts.onFallback,
    stallMs: config.LLM_FALLBACK_AFTER_MS,
  });
}

function providerFor(config: AppConfig, model: string): LlmProvider {
  const { LLM_MAX_TOKENS: maxTokens, LLM_TEMPERATURE: temperature } = config;

  switch (config.LLM_PROVIDER) {
    case "anthropic":
      // Current Claude models choose their own sampling; temperature is not sent.
      return new AnthropicProvider(required(config.ANTHROPIC_API_KEY, "ANTHROPIC_API_KEY"), model, maxTokens);
    case "gemini":
      return new GeminiProvider(required(config.GEMINI_API_KEY, "GEMINI_API_KEY"), model, maxTokens, temperature);
    case "deepseek":
      return new OpenAICompatibleProvider(
        "deepseek",
        { apiKey: required(config.DEEPSEEK_API_KEY, "DEEPSEEK_API_KEY"), baseURL: config.DEEPSEEK_BASE_URL },
        model,
        maxTokens,
        temperature,
      );
    case "openai":
      return new OpenAICompatibleProvider(
        "openai",
        { apiKey: required(config.OPENAI_API_KEY, "OPENAI_API_KEY"), baseURL: config.OPENAI_BASE_URL },
        model,
        maxTokens,
        temperature,
      );
    case "mock":
      return new MockProvider(40);
  }
}

function required(value: string | undefined, name: string): string {
  if (!value) throw new Error(`${name} is required for the selected LLM_PROVIDER`);
  return value;
}

export type { LlmProvider } from "./types.js";
