# Twilio Voice AI Agent

A real-time voice AI agent that answers (and places) phone calls, built on
**Twilio ConversationRelay** with a pluggable LLM backend: **Claude**, **Gemini**, **DeepSeek**
or any OpenAI-compatible model.

Built for the [Twilio Voice AI Hackathon](https://twilio.devpost.com).

> 📞 **Call the agent:** `+X XXX XXX XXXX` *(fill in before submitting)*

## Features

- Streams LLM tokens straight to Twilio text-to-speech for low latency (time-to-first-token is logged).
- Handles barge-in: the reply stops instantly, and the agent remembers only what the caller actually heard.
- Keypad (DTMF) input, tool calling, graceful goodbye (`end_call`) and optional human handoff (`transfer_to_human` → `<Dial>`).
- Same conversation code for every LLM provider: switch with one env var.
- Personas for both tracks: a hotline assistant (`default`) and an in-character NPC (`npc`).
- Outbound-call trigger so anyone with the token can have the agent call their phone.
- Twilio webhook signature validation, typed config, offline test suite.

## Architecture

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
| `src/server.ts` | Routes: `POST /voice`, `POST /voice/handoff`, `POST /calls/outbound`, `GET /health`, WS `/relay` |
| `src/relay/session.ts` | One call: turn-taking, streaming, interrupts, tools, handoff |
| `src/relay/protocol.ts` | ConversationRelay message types |
| `src/llm/*` | Provider-neutral interface + Anthropic, Gemini, OpenAI-compatible (DeepSeek/OpenAI) and mock adapters |
| `src/agent/personas.ts` | Who the agent is + voice rules |
| `src/agent/tools.ts` | Tools the agent can call |
| `src/twiml.ts` | TwiML builders |

## Quick start (offline, no keys)

Requires Node.js 22+.

```bash
npm install
cp .env.example .env          # then set LLM_PROVIDER=mock and TWILIO_VALIDATE_SIGNATURE=false
npm run dev                   # terminal 1
npm run simulate              # terminal 2 — type as the caller; /int interrupts, /dtmf 1, /quit
npm test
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
  -d '{"to":"+14155550123"}'
# or: npm run call:outbound -- +14155550123
```

## Choosing the LLM

| `LLM_PROVIDER` | Key | Default model (override with `LLM_MODEL`) |
|---|---|---|
| `anthropic` | `ANTHROPIC_API_KEY` | `claude-haiku-5-5` |
| `gemini` | `GEMINI_API_KEY` | `gemini-3.5-flash-lite` |
| `deepseek` | `DEEPSEEK_API_KEY` | `deepseek-flash` |
| `openai` | `OPENAI_API_KEY` (+ `OPENAI_BASE_URL` for other compatible APIs) | `gpt-5-mini` |
| `mock` | – | offline echo for tests |

## Deploy (Google Cloud Run example)

```bash
gcloud run deploy voice-agent --source . --region asia-southeast2 \
  --allow-unauthenticated --min-instances 1 --timeout 3600 \
  --set-env-vars NODE_ENV=production,LLM_PROVIDER=anthropic,PUBLIC_BASE_URL=https://<service-url> \
  --set-secrets TWILIO_AUTH_TOKEN=twilio-auth-token:latest,ANTHROPIC_API_KEY=anthropic-key:latest
```

`--min-instances 1` avoids cold starts during judging; `--timeout 3600` keeps long calls' WebSockets open.

## Development

This repo uses [GitHub Spec Kit](https://github.com/github/spec-kit) for spec-driven development
(`/speckit-specify`, `/speckit-plan`, `/speckit-tasks`, `/speckit-implement`). Project principles
are in `.specify/memory/constitution.md`; hackathon rules summary in `docs/hackathon-brief.md`.

## License

MIT — see [LICENSE](LICENSE).
