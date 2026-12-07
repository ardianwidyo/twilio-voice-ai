# Implementation Plan: DispatchLine — AI Roadside Assistance Dispatcher

**Branch**: `001-dispatchline` | **Date**: 2026-12-07 | **Spec**: [spec.md](./spec.md)

**Input**: Feature specification from `/specs/001-dispatchline/spec.md`

## Summary

Build **DispatchLine**, a Track 1 English (`en-US`) AI roadside assistance voice dispatcher on top of the existing Twilio ConversationRelay + Fastify WebSocket foundation with Gemini (`gemini-3.5-flash-lite`) as the primary LLM. The implementation adds:
1. A deterministic local fleet & dispatch ticket store (`src/dispatch/fleet.ts`, `src/dispatch/store.ts`) for sub-10ms unit matching, ticket creation (`DL-XXXX`), status lookup, and ticket updates.
2. The `dispatchline` voice persona (`src/agent/personas.ts`) and 4 roadside dispatch tools (`check_nearest_tow_unit`, `create_dispatch_ticket`, `get_dispatch_status`, `update_dispatch_ticket`) in `src/agent/tools.ts`, alongside existing `end_call` and `transfer_to_human`.
3. Transport-agnostic multi-digit DTMF buffering (for 5-digit US ZIP codes and single-digit safety/emergency presses) and outbound callback context support via `SetupMessage.customParameters` in `src/relay/session.ts`.
4. Outbound callback parameter forwarding on `POST /calls/outbound` → `POST /voice` → TwiML `<Parameter>` (`src/server.ts`, `src/twiml.ts`, `scripts/outbound-call.ts`) plus phone number masking in structured logs.

## Technical Context

**Language/Version**: TypeScript (strict, ESM with `.js` relative imports) on Node.js 22 (`v22.23.5`)  
**Primary Dependencies**: Fastify, `@fastify/websocket`, `@fastify/formbody`, `twilio`, `zod`, `@google/genai` (plus Anthropic & OpenAI-compatible adapters)  
**Storage**: In-memory `Map` with optional atomic JSON file persistence (`DISPATCH_STORE_PATH`, disabled/in-memory in tests)  
**Testing**: Vitest (`npm test` with `MockProvider` / `ScriptedProvider`, zero network/API keys) + `tsc --noEmit` (`npm run typecheck`)  
**Target Platform**: Linux container (Google Cloud Run `--min-instances 1 --timeout 3600`) & local Windows/macOS dev via `ngrok`  
**Project Type**: Real-time WebSocket & HTTP voice web service  
**Performance Goals**: Time-to-first-token < 1.0–1.5 s on live calls; local dispatch tool execution < 20 ms; end-to-end triage call < 2 min  
**Constraints**: Spoken-only replies (1–3 short sentences, no markdown); vendor-agnostic `CallSession`; Twilio webhook signature verification & bearer-protected outbound endpoint; masked phone numbers in logs  
**Scale/Scope**: Hackathon single-instance service handling concurrent demo/judge calls (1–50 simultaneous calls, ~100s of active dispatch tickets)

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

| Principle | Pre-Design Status | Post-Design Status | Verification Notes |
|---|---|---|---|
| **I. The Call Must Feel Natural (NON-NEGOTIABLE)** | ✅ PASS | ✅ PASS | `dispatchline` persona enforces 1–3 short spoken sentences, one question per turn, safety-first triage, barge-in without repeating cut-off text, and DTMF ZIP buffering so keypad entry feels natural. |
| **II. Latency Is a Feature** | ✅ PASS | ✅ PASS | Uses Gemini `gemini-3.5-flash-lite` streaming straight to ConversationRelay; local fleet & ticket store runs in < 10 ms (far below 1.5 s tool budget); `time to first token` remains logged. |
| **III. Provider-Neutral Core** | ✅ PASS | ✅ PASS | Zero vendor SDK imports in `src/relay/session.ts`, `src/agent/`, or `src/dispatch/`. All 4 new tools use standard `ToolDefinition` in `src/llm/types.ts` and work identically across Gemini, Claude, DeepSeek, OpenAI, and `ScriptedProvider`. |
| **IV. Test-First on the Session Layer** | ✅ PASS | ✅ PASS | All new call behaviors (P1–P4, DTMF buffering, outbound callback `customParameters`, barge-in, emergency transfer, duplicate ticket guard) will be covered by offline Vitest tests using `ScriptedProvider`. |
| **V. Secure by Default** | ✅ PASS | ✅ PASS | `POST /voice` keeps `X-Twilio-Signature` check; `POST /calls/outbound` keeps bearer token + Zod validation for `to`/`ticketId`; `maskPhone()` prevents full phone numbers from appearing in logs. |
| **VI. Demo-Ready at All Times** | ✅ PASS | ✅ PASS | `default` and `npc` personas remain intact; `npm run dev` + `npm run simulate` continues working offline with `LLM_PROVIDER=mock`; zero brittle external dispatch APIs. |

**Gate Result**: **ALL GATES PASSED** (no violations; Complexity Tracking not required).

## Project Structure

### Documentation (this feature)

```text
specs/001-dispatchline/
├── plan.md                        # This file (/speckit-plan command output)
├── research.md                    # Phase 0 research decisions
├── data-model.md                  # Entities, validation rules, state transitions
├── quickstart.md                  # Offline & live validation walkthrough
├── contracts/
│   └── http-and-tools.md          # HTTP endpoints, TwiML customParameters, tool schemas
├── checklists/
│   └── requirements.md            # Spec quality checklist
└── tasks.md                       # Phase 2 output (/speckit-tasks — not created here)
```

### Source Code (repository root)

```text
src/
├── config.ts                      # Add optional DISPATCH_STORE_PATH & DTMF_FLUSH_MS (zod-validated)
├── index.ts                       # Entrypoint (unchanged wiring)
├── server.ts                      # Wire DispatchStore, outbound callback query params, maskPhone logs
├── twiml.ts                       # Support outbound_callback greeting & <Parameter> tags in ConversationRelay
├── agent/
│   ├── personas.ts                # Add `dispatchline` persona + outbound callback prompt context helper
│   └── tools.ts                   # Add 4 DispatchLine tools + factory accepting DispatchStore
├── dispatch/
│   ├── types.ts                   # ServiceType, TicketStatus, ServiceUnit, DispatchTicket types
│   ├── fleet.ts                   # Deterministic US ZIP-prefix fleet matcher & ETA estimator
│   └── store.ts                   # In-memory + optional JSON-persisted DispatchStore & maskPhone()
├── llm/                           # Untouched (provider-neutral adapters)
└── relay/
    ├── protocol.ts                # Existing ConversationRelay types (customParameters already typed)
    └── session.ts                 # Add configurable DTMF digit buffer & outbound_callback setup context

scripts/
├── simulate-call.ts               # Existing terminal simulator (supports /dtmf, /int, /quit)
└── outbound-call.ts               # Allow optional second CLI arg `[ticketId]` for callback demos

tests/
├── helpers.ts                     # Existing Mock/ScriptedProvider & collector
├── dispatch.test.ts               # NEW: Unit tests for fleet matching, DispatchStore, maskPhone
├── session.test.ts                # Extend: DTMF 5-digit ZIP buffering, outbound_callback context, DispatchLine P1–P4 flows
└── server.test.ts                 # Extend: POST /voice?mode=outbound_callback TwiML & POST /calls/outbound with ticketId
```

**Structure Decision**: Single TypeScript Node.js service extending the existing `src/` and `tests/` layout. A dedicated `src/dispatch/` domain folder isolates fleet lookup and ticket storage from `src/relay/session.ts` and `src/server.ts`, preserving the transport- and vendor-agnostic architecture rules in `AGENTS.md`.
