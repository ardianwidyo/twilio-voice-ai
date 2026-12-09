import type { DispatchTicket } from "./types.js";

const MINUTE_MS = 60_000;
/** The driver is always "about a minute away" at worst; never say zero or a negative ETA. */
const MIN_ETA_MINUTES = 1;

/**
 * Minutes until the driver arrives: the estimate minus the time since it was made.
 * Every spoken ETA (callback greeting, status lookup) uses this, so a caller never hears two numbers.
 */
export function remainingEtaMinutes(
  ticket: Pick<DispatchTicket, "etaMinutes" | "createdAt" | "etaSetAt">,
  now: Date = new Date(),
): number {
  const estimatedAt = Date.parse(ticket.etaSetAt ?? ticket.createdAt);
  const elapsed = Number.isFinite(estimatedAt) ? Math.max(0, Math.floor((now.getTime() - estimatedAt) / MINUTE_MS)) : 0;
  return Math.max(MIN_ETA_MINUTES, ticket.etaMinutes - elapsed);
}
