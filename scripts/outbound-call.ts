/**
 * Ask the running server to call a phone number (the same trigger judges can use).
 *
 *   npm run call:outbound -- +6281234567890
 */
import "dotenv/config";

const to = process.argv[2];
const base = process.env.PUBLIC_BASE_URL ?? `http://localhost:${process.env.PORT ?? 8080}`;
const token = process.env.OUTBOUND_CALL_TOKEN;

if (!to || !token) {
  console.error("Usage: npm run call:outbound -- +<E.164 number>   (OUTBOUND_CALL_TOKEN must be set in .env)");
  process.exit(1);
}

const res = await fetch(`${base}/calls/outbound`, {
  method: "POST",
  headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
  body: JSON.stringify({ to }),
});
console.log(res.status, await res.text());
