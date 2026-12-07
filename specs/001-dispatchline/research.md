# Phase 0 Research: DispatchLine — AI Roadside Assistance Dispatcher

**Feature**: `001-dispatchline`  
**Date**: 2026-12-07

## Research Decisions

### 1. Outbound Callback Context Passing via Twilio ConversationRelay

- **Decision**: Extend `POST /calls/outbound` to accept optional `ticketId` and `mode` (`"outbound_callback"`) fields alongside `to`. Pass them as query parameters on the TwiML webhook URL (`/voice?mode=outbound_callback&ticketId=DL-1042`). In `conversationRelayTwiml()`, when `mode === "outbound_callback"`, generate a context-aware `welcomeGreeting` (referencing the active ticket's unit and ETA, or a realistic demo update if no ticket exists) and emit `<Parameter name="mode" value="outbound_callback" />` and `<Parameter name="ticketId" value="..." />` inside `<ConversationRelay>` so Twilio delivers them in `SetupMessage.customParameters`.
- **Rationale**: `SetupMessage.customParameters` is already typed in `src/relay/protocol.ts` and natively supported by Twilio ConversationRelay `<Parameter>` elements. Passing context via TwiML `<Parameter>` keeps `CallSession` 100% transport-agnostic (Constitution Principle III & IV) and lets unit tests simulate outbound callbacks simply by passing `customParameters` in `SetupMessage`.
- **Alternatives considered**:
  - *Storing CallSid → ticketId map in memory after `client.calls.create()`*: Racy if Twilio hits `/voice` before the REST response returns, and harder to test cleanly in `CallSession`.
  - *Separate `/voice/outbound` endpoint*: Duplicates TwiML generation and Twilio signature verification logic unnecessarily.

### 2. Multi-Digit DTMF Buffering for 5-Digit ZIP Codes vs Single-Digit Confirmations

- **Decision**: Add an optional, transport-agnostic DTMF digit buffer in `CallSession` controlled by `dtmfFlushMs` (default `0` to preserve existing synchronous unit tests; set to `1200` ms in `src/server.ts` for live calls). When `dtmfFlushMs > 0`:
  - Digits `0–9` append to a short-lived buffer.
  - Reaching 5 digits (US ZIP code length) or pressing `#` flushes immediately.
  - Pressing `*` clears the current buffer (allows caller to re-type).
  - If the caller pauses for `dtmfFlushMs` (e.g. single-digit safety press `"1"` or emergency `"9"`), the timer flushes the buffered digits.
  - Single-digit flushes emit `[The caller pressed the phone key "<digit>"]`; multi-digit flushes emit `[The caller entered keypad digits "<digits>"]`.
  - Note: Do **not** special-case leading `"9"` for instant flush because West Coast US ZIP codes (e.g. `94107`) start with `9`.
- **Rationale**: Without buffering, entering `94107` triggers 5 separate back-to-back LLM turns that abort each other. Buffering with a 1.2 s debounce + 5-digit instant flush makes ZIP entry feel instantaneous while still supporting single-digit confirmations and keeping all existing Vitest tests green.
- **Alternatives considered**:
  - *Handling DTMF buffering in the WebSocket layer (`server.ts`)*: Violates the architecture rule that all call behavior lives in `src/relay/session.ts` and must be unit-testable without WebSockets.
  - *Asking the LLM to accumulate digits across 5 turns*: High latency (5× LLM round trips) and prone to race conditions/interrupts.

### 3. Dispatch Ticket & Service Fleet Storage

- **Decision**: Implement a lightweight, zero-dependency `DispatchStore` in `src/dispatch/store.ts` backed by an in-memory `Map` with optional atomic JSON file persistence (path configurable via `DISPATCH_STORE_PATH`, disabled/in-memory in tests). Pair it with a deterministic local fleet catalog (`src/dispatch/fleet.ts`) that matches service units (`roadside_van` for flat tire/battery/fuel/lockout; `flatbed_tow` for mechanical breakdown) by US ZIP prefix (`0`–`9`), returning realistic driver names, unit IDs, and ETAs in < 5 ms.
- **Rationale**: Meets Constitution Principle II (Latency Is a Feature — tool calls well under 1.5 s target, actually < 10 ms) and Principle VI (Demo-Ready at All Times — zero external API keys or third-party dispatch services that could fail during judging). Ticket IDs follow the easy-to-speak format `DL-1001`, `DL-1002`, etc.
- **Alternatives considered**:
  - *SQLite (`better-sqlite3`)*: Adds native C++ compilation friction on Windows and Docker builds with no benefit at hackathon scale.
  - *External Google Maps / Tow API*: Introduces latency, API key setup burden, and outage risk during live judging.

### 4. Phone Number Privacy in Logs (FR-014 & Constitution Principle V)

- **Decision**: Add a small `maskPhone(phone?: string): string` helper (e.g. `+14155551234` → `***1234`) used in structured logs (`call setup`, `outbound call created`, dispatch tool logs) while retaining the full E.164 number only in memory / active ticket lookup so caller-ID ticket matching works.
- **Rationale**: Satisfies FR-014 and Constitution Principle V ("Personal data such as full phone numbers is not written to logs beyond what debugging requires") with zero impact on caller experience.
- **Alternatives considered**:
  - *Omitting caller phone completely*: Breaks caller-ID-based ticket lookup when a stranded driver forgets their ticket number.

### 5. DispatchLine Persona & Tool Design

- **Decision**: Add persona `dispatchline` in `src/agent/personas.ts` (and keep `default` and `npc` intact so existing tests and references don't break; update `.env.example` / `.env` default recommendation to `dispatchline`). Register 4 focused roadside tools in `src/agent/tools.ts` alongside `end_call` and `transfer_to_human`:
  1. `check_nearest_tow_unit` — validates ZIP + service type, returns nearest matching unit, driver name, and ETA (or high-demand wait window).
  2. `create_dispatch_ticket` — checks for duplicate active ticket for the same caller, creates ticket `DL-XXXX`, persists it, and returns confirmation details.
  3. `get_dispatch_status` — looks up an active ticket by `ticketId` or caller phone number (`ctx.from`), returning current status, unit, and ETA.
  4. `update_dispatch_ticket` — updates location, ZIP code, or service type on an existing active ticket (useful if the caller corrects details after creation).
- **Rationale**: Keeps each tool single-purpose, fast (< 10 ms), and strongly typed with clear JSON Schema descriptions for Gemini `gemini-3.5-flash-lite` (and equally compatible with Claude, DeepSeek, OpenAI, and `ScriptedProvider` per Constitution Principle III).
- **Alternatives considered**:
  - *Single monolithic `dispatch_action` tool*: Harder for fast/lite models like `gemini-3.5-flash-lite` to populate accurately without parameter confusion.
