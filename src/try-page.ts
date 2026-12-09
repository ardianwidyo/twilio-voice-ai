/**
 * Judge-facing page: enter a phone number and the access code from the submission notes,
 * and DispatchLine calls you. It only posts to POST /calls/outbound; no secret is embedded.
 */

export const TRY_PAGE_CSP = [
  "default-src 'none'",
  "script-src 'unsafe-inline'",
  "style-src 'unsafe-inline'",
  "connect-src 'self'",
  "form-action 'self'",
  "base-uri 'none'",
  "frame-ancestors 'none'",
].join("; ");

export function tryPageHtml(): string {
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>DispatchLine · Get a call</title>
<style>
  :root { color-scheme: light dark; --accent: #c8102e; }
  body { font: 16px/1.5 system-ui, sans-serif; max-width: 34rem; margin: 3rem auto; padding: 0 1.25rem; }
  h1 { font-size: 1.6rem; margin-bottom: .25rem; }
  p.lead { margin-top: 0; opacity: .8; }
  label { display: block; font-weight: 600; margin-top: 1rem; }
  .hint { font-weight: 400; font-size: .875rem; opacity: .7; }
  input { width: 100%; box-sizing: border-box; font: inherit; padding: .6rem .7rem; margin-top: .3rem;
          border: 1px solid #8888; border-radius: .4rem; }
  button { margin-top: 1.25rem; font: inherit; font-weight: 600; padding: .7rem 1.2rem; border: 0;
           border-radius: .4rem; background: var(--accent); color: #fff; cursor: pointer; }
  button:disabled { opacity: .6; cursor: progress; }
  #status { margin-top: 1rem; min-height: 1.5rem; }
  #status.error { color: var(--accent); }
  ul { padding-left: 1.2rem; }
</style>
</head>
<body>
<main>
  <h1>DispatchLine</h1>
  <p class="lead">AI roadside assistance dispatcher. Enter your number and it calls you within a few seconds.</p>

  <form id="call" autocomplete="on">
    <label for="to">Your phone number <span class="hint">with country code, e.g. +14155550123</span></label>
    <input id="to" name="to" type="tel" required pattern="\\+[1-9][0-9]{6,14}" placeholder="+14155550123" autocomplete="tel">

    <label for="code">Access code <span class="hint">from the submission's testing instructions</span></label>
    <input id="code" name="code" type="password" required autocomplete="off">

    <label for="ticket">Ticket ID <span class="hint">optional, e.g. DL-1001, for an ETA update on that ticket</span></label>
    <input id="ticket" name="ticketId" pattern="[Dd][Ll]-[0-9]{4}" placeholder="DL-1001">

    <button type="submit">Call me</button>
    <p id="status" role="status" aria-live="polite"></p>
  </form>

  <h2>Things to try on the call</h2>
  <ul>
    <li>Say you have a flat tire near I-95 exit 42.</li>
    <li>Type your 5-digit ZIP code on the keypad (e.g. 94107).</li>
    <li>Interrupt the agent to correct your location.</li>
    <li>Say someone is hurt, or press 9: it advises 911 and transfers you to a person.</li>
  </ul>
</main>
<script>
  const form = document.getElementById("call");
  const status = document.getElementById("status");
  const show = (text, isError) => { status.textContent = text; status.className = isError ? "error" : ""; };

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const button = form.querySelector("button");
    const data = new FormData(form);
    const body = { to: String(data.get("to")).trim() };
    const ticketId = String(data.get("ticketId") || "").trim();
    if (ticketId) body.ticketId = ticketId.toUpperCase();

    button.disabled = true;
    show("Placing the call…", false);
    try {
      const res = await fetch("/calls/outbound", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: "Bearer " + String(data.get("code")).trim() },
        body: JSON.stringify(body),
      });
      const result = await res.json().catch(() => ({}));
      if (res.ok) show("Calling you now. Pick up and talk to DispatchLine.", false);
      else if (res.status === 401) show("That access code is not right.", true);
      else show(result.error || "Something went wrong. Please try again.", true);
    } catch {
      show("Could not reach the server. Please try again.", true);
    } finally {
      button.disabled = false;
    }
  });
</script>
</body>
</html>`;
}
