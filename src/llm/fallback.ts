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

/** A model sent nothing within the stall limit, so the next model was started alongside it. */
export class StallError extends Error {
  constructor(model: string, ms: number) {
    super(`${model} sent no output within ${ms} ms`);
    this.name = "StallError";
  }
}

export interface FallbackOptions {
  /** Called each time another model is brought in (out of capacity or stalled), so it shows up in logs. */
  onFallback?: (from: string, to: string, err: unknown) => void;
  /** Called when a model fails for a reason other than capacity while another model is still running. */
  onRacerError?: (model: string, err: unknown) => void;
  /** How long a model that ran out of capacity or lost a stall race is tried last instead of first. */
  cooldownMs?: number;
  /**
   * When the newest running model sends nothing for this many ms, start the next model alongside it
   * and keep whichever answers first. 0 or unset disables it.
   */
  stallMs?: number;
  /** Clock, injectable for tests. */
  now?: () => number;
}

/** One model's request in flight, racing for the first stream event. */
interface Racer {
  provider: LlmProvider;
  stop: AbortController;
  iterator: AsyncIterator<StreamEvent>;
  /** Settles (never rejects) with the first event or the error before it. */
  outcome: Promise<Outcome>;
}

type Outcome =
  | { kind: "first"; racer: Racer; result: IteratorResult<StreamEvent> }
  | { kind: "failed"; racer: Racer; err: unknown }
  | { kind: "stalled" };

/**
 * Tries providers in order when one is out of capacity before producing any output, and hedges
 * a stalled model by starting the next one alongside it: the first to answer is used and the
 * other is cancelled, so a hedge is never slower than waiting. Free-tier quotas and slowdowns are
 * per model, so a second model often answers immediately instead of the caller hearing an
 * apology. A model that failed or lost a stall race is moved to the back of the line during its
 * cooldown, so later turns do not waste time on it.
 */
export class FallbackProvider implements LlmProvider {
  readonly name: string;
  readonly model: string;
  private readonly cooldownMs: number;
  private readonly stallMs: number;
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
    this.stallMs = opts.stallMs ?? 0;
    this.now = opts.now ?? Date.now;
  }

  async *stream(req: ChatRequest): AsyncIterable<StreamEvent> {
    const { racer, result } = await this.firstAnswer(req);
    if (!result.done) {
      yield result.value;
      for (let step = await racer.iterator.next(); !step.done; step = await racer.iterator.next()) yield step.value;
    }
    this.coolingUntil.delete(racer.provider);
  }

  /** Runs the race until one model produces its first event; cancels and cools down the rest. */
  private async firstAnswer(req: ChatRequest): Promise<{ racer: Racer; result: IteratorResult<StreamEvent> }> {
    const queue = this.attemptOrder();
    const racers: Racer[] = [];
    const startNext = () => racers.push(startRacer(queue.shift() as LlmProvider, req));
    startNext();

    for (;;) {
      const canHedge = this.stallMs > 0 && queue.length > 0;
      const outcome = await raceOutcomes(racers, canHedge ? this.stallMs : 0);

      if (outcome.kind === "first") {
        const winnerIndex = racers.indexOf(outcome.racer);
        racers.forEach((r, i) => {
          if (r === outcome.racer) return;
          cancel(r);
          if (i < winnerIndex) this.coolDown(r.provider); // slower despite a head start
        });
        return { racer: outcome.racer, result: outcome.result };
      }

      if (outcome.kind === "stalled") {
        const slow = racers[racers.length - 1] as Racer;
        this.opts.onFallback?.(slow.provider.model, (queue[0] as LlmProvider).model, new StallError(slow.provider.model, this.stallMs));
        startNext();
        continue;
      }

      racers.splice(racers.indexOf(outcome.racer), 1);
      if (req.signal.aborted) {
        racers.forEach(cancel);
        throw outcome.err;
      }
      if (!isCapacityError(outcome.err)) {
        // Another model may still be working on this turn (e.g. a backup with a bad key failed
        // while the main model was only slow): keep waiting for it instead of failing the turn.
        if (racers.length === 0) throw outcome.err;
        this.coolDown(outcome.racer.provider);
        this.opts.onRacerError?.(outcome.racer.provider.model, outcome.err);
        continue;
      }
      this.coolDown(outcome.racer.provider);
      if (racers.length > 0) continue; // another model is still working on it
      const next = queue[0];
      if (!next) throw outcome.err;
      this.opts.onFallback?.(outcome.racer.provider.model, next.model, outcome.err);
      startNext();
    }
  }

  private coolDown(provider: LlmProvider): void {
    this.coolingUntil.set(provider, this.now() + this.cooldownMs);
  }

  /** Ready models in configured order, then cooling ones as a last resort. */
  private attemptOrder(): LlmProvider[] {
    const now = this.now();
    const isCooling = (p: LlmProvider) => (this.coolingUntil.get(p) ?? 0) > now;
    return [...this.providers.filter((p) => !isCooling(p)), ...this.providers.filter(isCooling)];
  }
}

function startRacer(provider: LlmProvider, req: ChatRequest): Racer {
  const stop = new AbortController();
  const iterator = provider.stream({ ...req, signal: AbortSignal.any([req.signal, stop.signal]) })[Symbol.asyncIterator]();
  const racer = { provider, stop, iterator } as Racer;
  racer.outcome = iterator.next().then(
    (result): Outcome => ({ kind: "first", racer, result }),
    (err: unknown): Outcome => ({ kind: "failed", racer, err }),
  );
  return racer;
}

function cancel(racer: Racer): void {
  racer.stop.abort();
  void racer.iterator.return?.().catch(() => undefined);
}

/** The first racer outcome, or "stalled" if none arrives within `stallMs` (0 waits forever). */
async function raceOutcomes(racers: readonly Racer[], stallMs: number): Promise<Outcome> {
  const outcomes = racers.map((r) => r.outcome);
  if (stallMs <= 0) return Promise.race(outcomes);
  let timer: ReturnType<typeof setTimeout> | undefined;
  const stalled = new Promise<Outcome>((resolve) => {
    timer = setTimeout(() => resolve({ kind: "stalled" }), stallMs);
  });
  try {
    return await Promise.race([...outcomes, stalled]);
  } finally {
    clearTimeout(timer);
  }
}

/** Short reason for a model switch, for logs. */
export function fallbackReason(err: unknown): "stalled" | "out of capacity" {
  return err instanceof StallError ? "stalled" : "out of capacity";
}
