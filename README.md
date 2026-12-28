# DispatchLine — AI Roadside Assistance Dispatcher

A real-time **Track 1** voice AI roadside assistance hotline built on **Twilio ConversationRelay**
with **Gemini** (`gemini-3.5-flash-lite`) — and pluggable support for Claude, DeepSeek, or any
OpenAI-compatible model.

Built for the [Twilio Voice AI Hackathon](https://twilio.devpost.com).

> 📞 **Call DispatchLine:** **+1 915 350 6814**

## Try it (for judges)

1. **Call the number above** and pretend you're stranded: *"I have a flat tire on I-95 near exit 42."*
   Things worth trying:
   - Type your 5-digit ZIP code on the keypad instead of saying it (e.g. `94107`).
   - Interrupt the agent mid-sentence to correct your location — it adopts the correction without repeating itself.
   - Stay silent for a while — it checks whether you're still there.
   - Say someone is injured (or press `9`) — it advises 911 and hands off to a human right away.
   - Call back and ask *"What's the status of my ticket?"* — it finds your ticket by your phone number.
2. **Or let DispatchLine call you**: open <https://br-round-leaf-blnhaeyq-dispatchline.compute.c-17.us-east-1.aws.neon.tech/try>, enter your number and the
   access code from the submission's testing instructions, and press **Call me**. The same trigger
   with `curl`:

   ```bash
   curl -X POST "https://br-round-leaf-blnhaeyq-dispatchline.compute.c-17.us-east-1.aws.neon.tech/calls/outbound" \
     -H "Authorization: Bearer <OUTBOUND_CALL_TOKEN>" -H "Content-Type: application/json" \
     -d '{"to":"+1XXXXXXXXXX"}'
   ```

## Features

- **Safety-first roadside triage (`en-US`)**: verifies caller safety first, handles flat tire, dead battery, mechanical breakdown, out of fuel, and lockout requests, and dispatches the nearest matching unit (`DL-XXXX` ticket ID + ETA).
- **Low-latency streaming**: streams LLM tokens straight to Twilio TTS (`time to first token` logged) with sub-10ms local fleet/ticket lookups.
- **Natural barge-in & 5-digit DTMF ZIP entry**: interrupts stop immediately without repeating cut-off text; callers can type 5-digit US ZIP codes or single-digit confirmations on their phone keypad.
- **Inbound status lookup & outbound ETA callbacks**: returning callers can check ticket status by ID or phone number, and judges/operators can trigger outbound ETA update calls (`POST /calls/outbound` with optional `ticketId`).
- **No dead air, no dropped calls**: a short filler line ("One moment, let me check the nearest unit for you.") plays while a lookup runs; a stalled or failing LLM is cut off after `LLM_TIMEOUT_MS` and replaced with a calm fallback line; silent callers are gently reprompted (`SILENCE_REPROMPT_MS`) before a polite goodbye.
- **Never dispatches to an invented location**: dispatch tools only accept a ZIP code the caller actually said or typed (digits, digit words like "nine four one oh seven", or keypad entry). If the model guesses one, the tool tells it to ask instead.
- **Survives free-tier rate limits and slowdowns**: list backup models in `LLM_FALLBACK_MODELS`. When the main model returns 429/503 before speaking, the next model answers at once. When it has said nothing after `LLM_FALLBACK_AFTER_MS` (4 s), a backup model is started alongside it and whichever answers first is used, so a slow moment never costs more than waiting. Busy or slower models sit out a short cooldown. Backups can come from another vendor (`anthropic:claude-haiku-5-5`), so an outage at one provider is answered from a separate capacity pool; tool calls in the conversation are translated so either model can pick up mid-call.
- **Says goodbye, then actually hangs up**: if the agent says goodbye without ending the call, the session reminds it to, so the caller never hears "Are you still there?" after a farewell.
- **One ETA per call**: the callback greeting, status lookup and updates all speak the same remaining ETA (estimate minus time elapsed), never two different numbers.
- **Emergency human escalation, guaranteed**: reports of injuries, collisions, or unsafe traffic (or pressing `9`) hand off via `transfer_to_human` → `<Dial>`. The 911 advice is enforced in code, not left to the model: every emergency transfer includes it, and if the agent promises a transfer without calling the tool, it is reminded to do so.
- **One-click callback for judges**: `GET /try` is a small page where a judge enters their number and the access code and DispatchLine calls them. Outbound calls are capped (`OUTBOUND_CALLS_PER_HOUR`, default 10) so a leaked code cannot drain Twilio credit.
- **Provider-neutral & secure by default**: switch LLM with one env var, `X-Twilio-Signature` validation, bearer-protected outbound endpoint, masked phone numbers in logs, and an offline Vitest test suite.

## Architecture

![DispatchLine architecture](docs/architecture.svg)

Call flow in detail:

```mermaid
sequenceDiagram
    participant Caller
    participant Twilio as Twilio Voice + ConversationRelay
    participant App as Fastify app (this repo)
    participant LLM as LLM (Claude / Gemini / DeepSeek)

    Caller->>Twilio: dials the number
    Twilio->>App: POST /voice (webhook)
    App-->>Twilio: TwiML <Connect><ConversationRelay url="wss://…/relay">
    Twilio->>Caller: welcome greeting (TTS)
    Twilio->>App: WS setup
    loop each turn
        Caller->>Twilio: speaks
        Twilio->>App: WS prompt (speech-to-text)
        App->>LLM: stream(history, tools)
        LLM-->>App: tokens / tool calls
        App-->>Twilio: WS text tokens (streamed)
        Twilio->>Caller: speech (TTS)
        Caller--)Twilio: barge-in
        Twilio--)App: WS interrupt → abort generation
    end
    App-->>Twilio: WS end {handoffData}
    Twilio->>App: POST /voice/handoff
    App-->>Twilio: <Hangup/> or <Dial> human
```

| Path | What it does |
|---|---|
| `src/server.ts` | Routes: `POST /voice`, `POST /voice/handoff`, `POST /voice/transfer-result`, `POST /calls/outbound`, `GET /try`, `GET /health`, WS `/relay` |
| `src/try-page.ts`, `src/rate-limit.ts` | Judge callback page and the hourly outbound call cap |
| `src/relay/session.ts` | One call: turn-taking, streaming, interrupts, tools, handoff |
| `src/relay/protocol.ts` | ConversationRelay message types |
| `src/llm/*` | Provider-neutral interface + Anthropic, Gemini, OpenAI-compatible (DeepSeek/OpenAI) and mock adapters |
| `src/agent/personas.ts` | Who the agent is + voice rules |
| `src/agent/tools.ts` | Tools the agent can call (including DispatchLine triage, ticket, and status tools) |
| `src/dispatch/*` | Local fleet matcher, `DispatchStore` (`DL-XXXX` tickets), and `maskPhone()` helper |
| `src/neon/*`, `neon.ts` | Neon Functions host: request adapter, Postgres state, call-time budget |
| `src/twiml.ts` | TwiML builders (including outbound callback greetings and `<Parameter>` tags) |

## Quick start (offline, no keys)

Requires Node.js 22+.

```bash
npm install
cp .env.example .env          # then set LLM_PROVIDER=mock and TWILIO_VALIDATE_SIGNATURE=false
npm run dev                   # terminal 1
npm run simulate              # terminal 2 — type as the caller; /int interrupts, /dtmf 1, /quit
npm test
```

Rehearse the demo against the real LLM from `.env` (no Twilio needed). It plays eight scripted calls
(happy path, status lookup, keypad ZIP + barge-in correction, injury, keypad 9, two outbound ETA
callbacks, unclear speech) and checks which tools the model calls and what it says:

```bash
npm run rehearse                # all scenarios, ~20 s apart to respect free-tier quotas
npm run rehearse -- emergency   # only matching scenarios
```

## Run with a real phone number

1. Create a Twilio account, buy a voice-capable number, and make sure ConversationRelay is enabled
   for your account (it is not available on trial accounts).
2. Fill `.env`: Twilio credentials and number, one LLM key, `LLM_PROVIDER`.
3. Expose your local server: `ngrok http 8080`, and put the HTTPS URL in `PUBLIC_BASE_URL`.
4. Twilio Console → Phone Numbers → your number → **A call comes in** → Webhook
   `POST https://<PUBLIC_BASE_URL>/voice`.
5. `npm run dev` and call the number.

Outbound call to any phone:

```bash
curl -X POST "$PUBLIC_BASE_URL/calls/outbound" \
  -H "Authorization: Bearer $OUTBOUND_CALL_TOKEN" -H "Content-Type: application/json" \
  -d '{"to":"+14155550123","ticketId":"DL-1001"}'
# or: npm run call:outbound -- +14155550123 DL-1001
```

## Choosing the LLM

| `LLM_PROVIDER` | Key | Default model (override with `LLM_MODEL`) |
|---|---|---|
| `anthropic` | `ANTHROPIC_API_KEY` | `claude-haiku-5-5` |
| `gemini` | `GEMINI_API_KEY` | `gemini-3.5-flash-lite` |
| `deepseek` | `DEEPSEEK_API_KEY` | `deepseek-flash` |
| `openai` | `OPENAI_API_KEY` (+ `OPENAI_BASE_URL` for other compatible APIs) | `gpt-5-mini` |
| `mock` | – | offline echo for tests |

## Deploy

### Neon Functions (used for the demo)

Runs `src/neon/function.ts` in AWS US East next to a small Postgres database, with nothing to keep awake.
Neon is a serverless host, so tickets, the outbound call cap and the call-time budget live in Postgres.

```bash
# .env needs GEMINI_API_KEY, the three TWILIO_* values, OUTBOUND_CALL_TOKEN and HUMAN_FALLBACK_NUMBER
npm run deploy:neon                                   # opens a browser login the first time, prints the URL
npm run twilio:webhook -- https://<function-url>      # points your Twilio number at it
```

Without a computer: add the same values plus `NEON_API_KEY` as GitHub repository secrets, then run
**Actions → Deploy to Neon**. It deploys, checks the live service and sets the Twilio webhook.

For your own Neon project, change the project ID in `package.json` and `.github/workflows/deploy-neon.yml` and run `src/neon/schema.sql` once.

Cost control: new calls are refused with a spoken 911 notice after `MONTHLY_CALL_MINUTES` (240) in a
calendar month, one call lasts at most `MAX_CALL_MINUTES` (10), and the relay socket opens only with a
short-lived token from a signature-checked webhook. The project also has a 15-hour monthly database quota.
At Neon's Launch rates that is about $0.40 for functions plus $0.40 for the database at most, excluding
charges from unsolicited web traffic.

### Hugging Face Spaces (Docker SDK, needs a PRO subscription)

Uses the existing `Dockerfile` (runs as non-root `node` UID 1000, WebSockets supported, sleeps after 48 hours idle):

1. Create a Space at [huggingface.co/new-space](https://huggingface.co/new-space) with **SDK: Docker (Blank)**, **CPU basic (Free)**, **Public**.
2. Set `app_port: 8080` in the Space's `README.md` YAML front matter (`sdk: docker`, `app_port: 8080`).
3. In **Settings → Variables and secrets**, add your 6 secrets (`GEMINI_API_KEY`, `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_PHONE_NUMBER`, `OUTBOUND_CALL_TOKEN`, and `HUMAN_FALLBACK_NUMBER`, without which emergency calls get 911 advice but no transfer to a person) and non-secret variables (`LLM_PROVIDER=gemini`, `LLM_FALLBACK_MODELS=gemini-3.1-flash-lite,gemini-3.5-flash`, `LLM_FALLBACK_AFTER_MS=2500`, `AGENT_PERSONA=dispatchline`, `CR_LANGUAGE=en-US`, `CR_TTS_PROVIDER=ElevenLabs`, `CR_VOICE=XrExE9yKIg1WjnnlVkGX`, `CR_TRANSCRIPTION_PROVIDER=Deepgram`, `TWILIO_VALIDATE_SIGNATURE=true`). `PUBLIC_BASE_URL` is auto-detected from `SPACE_HOST`.
4. Push this repo (keeping the Space's `README.md` front matter). Keep it awake with a light daily ping to `GET https://<user>-<space>.hf.space/health`.
5. Point your Twilio number at the live URL:

   ```bash
   npm run twilio:webhook -- https://<user>-<space>.hf.space
   ```

### Render (Blueprint alternative)

Uses [`render.yaml`](render.yaml) with the existing `Dockerfile` (single free instance, US East `virginia`, WebSocket supported; Render asks for a payment card even on the free plan):

1. Open [Render Blueprints](https://dashboard.render.com/blueprints), sign in with GitHub, and select this repository.
2. Fill the 6 prompted secrets from your `.env` (`GEMINI_API_KEY`, `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_PHONE_NUMBER`, `OUTBOUND_CALL_TOKEN`, `HUMAN_FALLBACK_NUMBER`). `PUBLIC_BASE_URL` is auto-detected from Render's `RENDER_EXTERNAL_URL` (explicit `PUBLIC_BASE_URL` still takes precedence).
3. Keep the free service awake within the 750 free hrs/month allowance (744 hrs in a 31-day month) by pinging `GET https://<service-url>/health` every 10 minutes (e.g. UptimeRobot or cron-job.org), since Render free instances spin down after 15 minutes idle (30–60 s cold start exceeds Twilio's 15 s webhook timeout).
4. Point your Twilio number at the live URL:

   ```bash
   npm run twilio:webhook -- https://<service-url>
   ```

### Google Cloud Run

One command, with your `.env` filled in (`GEMINI_API_KEY`, Twilio credentials, `OUTBOUND_CALL_TOKEN`):

```bash
GCP_PROJECT=<your-project-id> ./scripts/deploy-cloudrun.sh   # builds, stores secrets, deploys, health-checks
npm run twilio:webhook -- https://<service-url>              # points your Twilio number at it
```

The script stores `GEMINI_API_KEY`, `TWILIO_AUTH_TOKEN` and `OUTBOUND_CALL_TOKEN` (plus `ANTHROPIC_API_KEY` when set, for a Claude backup model) in Secret Manager,
deploys with Gemini + the DispatchLine persona, then sets `PUBLIC_BASE_URL` to the service URL.

- Free by default: `--min-instances 0` scales to zero and stays within the Cloud Run free tier at demo traffic (a billing account must still be linked). The first call after idle has a cold start of a few seconds, well within Twilio's 15 s webhook timeout. Use `MIN_INSTANCES=1` for no cold starts (billed while idle). `--timeout 3600` keeps long calls' WebSockets open.
- `--max-instances 1` because tickets live in memory: a status lookup must reach the instance that created the ticket. With scale-to-zero, tickets reset after the service has been idle.
- Default region `us-central1` keeps the server close to Twilio's US media edge (override with `REGION=`).
- On startup the server logs warnings for settings that would quietly break calls (e.g. signature
  validation without `TWILIO_AUTH_TOKEN`, or no `HUMAN_FALLBACK_NUMBER` for emergency transfers).

## Development

This repo uses [GitHub Spec Kit](https://github.com/github/spec-kit) for spec-driven development
(`/speckit-specify`, `/speckit-plan`, `/speckit-tasks`, `/speckit-implement`). Project principles
are in `.specify/memory/constitution.md`; hackathon rules summary in `docs/hackathon-brief.md`.

## Built during the submission period

Every commit in this repository was made after the submission period opened (1 Dec 2026); see
`git log`. In order:

1. **Foundation** — ConversationRelay WebSocket server, streaming token relay, barge-in and DTMF
   handling, provider-neutral LLM layer with Claude / Gemini / DeepSeek / OpenAI adapters, simulator.
2. **DispatchLine (spec `001-dispatchline`)** — roadside persona with safety-first triage,
   deterministic fleet matching, dispatch ticket store, status lookup, outbound ETA callbacks,
   emergency human escalation, 5-digit DTMF ZIP buffering.
3. **Gemini hardening** — preserves Gemini `thoughtSignature` on tool calls; closing line fallback.
4. **Call quality (spec `002-call-quality`)** — filler lines during lookups, LLM stall timeout with
   spoken fallback, silence reprompts and polite hang-up, tool latency budget logging.
5. **Deploy tooling** — one-command Cloud Run deploy with Secret Manager, Twilio webhook setup,
   startup configuration warnings.
6. **Real-LLM rehearsal & hardening** — `npm run rehearse` plays the demo calls against Gemini;
   fixes it uncovered: ZIP codes must come from the caller, model fallback on free-tier rate limits,
   guaranteed 911 advice and real transfers on emergencies, backup model raced against a stalled one.
7. **Judge access** — `/try` callback page with an hourly call cap, architecture diagram
   (`docs/architecture.svg`), Devpost submission text (`docs/devpost-submission.md`).
8. **Outbound callback rehearsal** — two callback scenarios; fixes: one consistent remaining ETA,
   a spoken goodbye always ends the call, the ticket's own ZIP is accepted on updates.
9. **Serverless hosting** — Neon Functions adapter with Postgres-backed tickets and a monthly call-time budget.

## License

MIT — see [LICENSE](LICENSE).
