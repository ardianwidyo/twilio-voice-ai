/**
 * Ask the running server to call a phone number (the same trigger judges can use).
 *
 *   npm run call:outbound -- +14155550123            ETA callback (default for DispatchLine)
 *   npm run call:outbound -- +14155550123 DL-1001    ETA callback for that ticket
 *   npm run call:outbound -- +14155550123 triage     a normal new-caller triage call, rung out to you
 *                                                    (tests the inbound flow without paying for the call in)
 */
import "dotenv/config";

const to = process.argv[2];
const option = process.argv[3];
const base = process.env.PUBLIC_BASE_URL ?? `http://localhost:${process.env.PORT ?? 8080}`;
const token = process.env.OUTBOUND_CALL_TOKEN;

if (!to || !token) {
  console.error("Usage: npm run call:outbound -- +<E.164 number> [DL-XXXX | triage]   (OUTBOUND_CALL_TOKEN must be set in .env)");
  process.exit(1);
}

const body =
  option === "triage" ? { to, mode: "inbound_triage" } : option ? { to, ticketId: option } : { to };

const res = await fetch(`${base}/calls/outbound`, {
  method: "POST",
  headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
  body: JSON.stringify(body),
});
console.log(res.status, await res.text());
