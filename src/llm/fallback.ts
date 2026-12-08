import type { ChatRequest, LlmProvider, StreamEvent } from "./types.js";

const CAPACITY_STATUSES = new Set([429, 503, 529]);
const CAPACITY_PATTERN = /\b(429|503|529)\b|RESOURCE_EXHAUSTED|UNAVAILABLE|rate limit|overloaded|high demand/i;
/** Free-tier quotas are per minute, so a rate-limited model is skipped for a while. */
const DEFAULT_COOLDOWN_MS = 30_000;

/**
 * True when the model is out of capacity rather than the request being wrong: rate limits (429),
 * overload (503, Anthropic 529) or a matching message from any SDK. Another model can answer these.
 */
export function isCapacityError(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  const { status, code, message } = err as { status?: unknown; code?: unknown; message?: unknown };
  if (CAPACITY_STATUSES.has(Number(status)) || CAPACITY_STATUSES.has(Number(code))) return true;
  return typeof message === "string" && CAPACITY_PATTERN.test(message);
}

export interface FallbackOptions {
  /** Called each time an out-of-capacity model is skipped, so the switch shows up in logs. */
  onFallback?: (from: string, to: string, err: unknown) => void;
  /** How long a model that ran out of capacity is tried last instead of first. */
  cooldownMs?: number;
  /** Clock, injectable for tests. */
  now?: () => number;
}

/**
 * Tries providers in order when one is out of capacity before producing any output.
 * Free-tier quotas are per model, so a second model usually answers immediately
 * instead of the caller hearing an apology. A model that just failed is moved to the
 * back of the line during its cooldown, so later turns do not waste time on it.
 */
export class FallbackProvider implements LlmProvider {
  readonly name: string;
  readonly model: string;
  private readonly cooldownMs: number;
  private readonly now: () => number;
  private readonly coolingUntil = new Map<LlmProvider, number>();

  constructor(
    private readonly providers: readonly LlmProvider[],
    private readonly opts: FallbackOptions = {},
  ) {
    const primary = providers[0];
    if (!primary) throw new Error("FallbackProvider needs at least one provider");
    this.name = primary.name;
    this.model = primary.model;
    this.cooldownMs = opts.cooldownMs ?? DEFAULT_COOLDOWN_MS;
    this.now = opts.now ?? Date.now;
  }

  async *stream(req: ChatRequest): AsyncIterable<StreamEvent> {
    const order = this.attemptOrder();
    for (const [index, provider] of order.entries()) {
      let yielded = false;
      try {
        for await (const ev of provider.stream(req)) {
          yielded = true;
          yield ev;
        }
        this.coolingUntil.delete(provider);
        return;
      } catch (err) {
        const next = order[index + 1];
        if (yielded || req.signal.aborted || !isCapacityError(err)) throw err;
        this.coolingUntil.set(provider, this.now() + this.cooldownMs);
        if (!next) throw err;
        this.opts.onFallback?.(provider.model, next.model, err);
      }
    }
  }

  /** Ready models in configured order, then cooling ones as a last resort. */
  private attemptOrder(): LlmProvider[] {
    const now = this.now();
    const isCooling = (p: LlmProvider) => (this.coolingUntil.get(p) ?? 0) > now;
    return [...this.providers.filter((p) => !isCooling(p)), ...this.providers.filter(isCooling)];
  }
}
