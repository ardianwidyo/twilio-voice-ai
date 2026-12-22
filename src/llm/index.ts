import { LLM_PROVIDERS, modelFor, type AppConfig } from "../config.js";
import { AnthropicProvider } from "./anthropic.js";
import { FallbackProvider, type FallbackOptions } from "./fallback.js";
import { GeminiProvider } from "./gemini.js";
import { MockProvider } from "./mock.js";
import { OpenAICompatibleProvider } from "./openai-compatible.js";
import type { LlmProvider } from "./types.js";

/** The configured provider, wrapped with rate-limit and stall fallbacks when LLM_FALLBACK_MODELS is set. */
export function createProvider(
  config: AppConfig,
  opts: Pick<FallbackOptions, "onFallback" | "onRacerError"> = {},
): LlmProvider {
  const primary = providerFor(config, config.LLM_PROVIDER, modelFor(config));
  if (config.LLM_PROVIDER === "mock" || config.LLM_FALLBACK_MODELS.length === 0) return primary;
  const backups = parseFallbackModels(config.LLM_FALLBACK_MODELS, config.LLM_PROVIDER).map((b) =>
    providerFor(config, b.provider, b.model),
  );
  return new FallbackProvider([primary, ...backups], {
    onFallback: opts.onFallback,
    onRacerError: opts.onRacerError,
    stallMs: config.LLM_FALLBACK_AFTER_MS,
  });
}

type ProviderName = AppConfig["LLM_PROVIDER"];

export interface FallbackModel {
  provider: ProviderName;
  model: string;
}

/**
 * Reads LLM_FALLBACK_MODELS entries. `provider:model` names a backup from another vendor
 * (e.g. `anthropic:claude-haiku-5-5`); a bare model name uses the main provider.
 */
export function parseFallbackModels(entries: readonly string[], mainProvider: ProviderName): FallbackModel[] {
  return entries.map((entry) => {
    const colon = entry.indexOf(":");
    if (colon < 0) return { provider: mainProvider, model: entry };
    const provider = entry.slice(0, colon).trim();
    const model = entry.slice(colon + 1).trim();
    if (!isProviderName(provider) || !model) {
      throw new Error(`LLM_FALLBACK_MODELS entry "${entry}": expected <provider>:<model> with provider one of ${LLM_PROVIDERS.join(", ")}`);
    }
    return { provider, model };
  });
}

function isProviderName(value: string): value is ProviderName {
  return (LLM_PROVIDERS as readonly string[]).includes(value);
}

function providerFor(config: AppConfig, provider: ProviderName, model: string): LlmProvider {
  const { LLM_MAX_TOKENS: maxTokens, LLM_TEMPERATURE: temperature } = config;

  switch (provider) {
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
  if (!value) throw new Error(`${name} is required for the selected LLM_PROVIDER or an LLM_FALLBACK_MODELS entry`);
  return value;
}

export type { LlmProvider } from "./types.js";
