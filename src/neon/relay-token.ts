import { createHmac, timingSafeEqual } from "node:crypto";

const TTL_MS = 5 * 60 * 1000;
const sign = (secret: string, expires: string) => createHmac("sha256", secret).update(`relay:${expires}`).digest("hex");

/**
 * Short-lived path segment for the relay URL. Only the signature-checked /voice webhook hands it
 * out, so a stranger who finds the public URL cannot open sockets and use up the call budget.
 */
export function createRelayToken(secret: string, now = Date.now()): string {
  const expires = String(now + TTL_MS);
  return `${expires}.${sign(secret, expires)}`;
}

export function isValidRelayToken(token: string, secret: string, now = Date.now()): boolean {
  const [expires = "", signature = ""] = token.split(".");
  if (!/^\d+$/.test(expires) || Number(expires) < now) return false;
  const given = Buffer.from(signature);
  const expected = Buffer.from(sign(secret, expires));
  return given.length === expected.length && timingSafeEqual(given, expected);
}
