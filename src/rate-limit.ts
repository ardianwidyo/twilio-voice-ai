export interface RateLimiterOptions {
  /** Most actions allowed inside one window. */
  limit: number;
  windowMs: number;
  /** Clock, injectable for tests. */
  now?: () => number;
}

export interface RateLimiter {
  /** Records one action and returns true, or returns false if the limit is already used up. */
  tryTake(): boolean;
}

/** Sliding-window limiter kept in memory (one server instance, see README deploy notes). */
export function createRateLimiter({ limit, windowMs, now = Date.now }: RateLimiterOptions): RateLimiter {
  let taken: readonly number[] = [];
  return {
    tryTake() {
      const t = now();
      const recent = taken.filter((at) => t - at < windowMs);
      if (recent.length >= limit) {
        taken = recent;
        return false;
      }
      taken = [...recent, t];
      return true;
    },
  };
}
