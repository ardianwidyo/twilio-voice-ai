---

description: "Actionable, dependency-ordered task list for DispatchLine (001-dispatchline)"
---

# Tasks: DispatchLine — AI Roadside Assistance Dispatcher

**Input**: Design documents from `specs/001-dispatchline/`

**Prerequisites**: `plan.md`, `spec.md`, `research.md`, `data-model.md`, `contracts/http-and-tools.md`, `quickstart.md`

**Tests**: Required by Constitution Principle IV (*Test-First on the Session Layer*). Every user story includes offline Vitest tests using `ScriptedProvider` / unit tests with zero network or API key dependencies.

**Organization**: Tasks are grouped by user story (`US1`–`US4`) in priority order (P1 → P4) so each story can be implemented, tested, and demonstrated independently.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: Can run in parallel (different files, no dependencies on incomplete tasks)
- **[Story]**: User story label (`[US1]`, `[US2]`, `[US3]`, `[US4]`) — used only in User Story phases
- Exact file paths included in every task

## Phase 1: Setup (Shared Configuration)

**Purpose**: Extend zod-validated environment configuration and `.env.example` for DispatchLine without breaking existing modes.

- [X] T001 Add optional `DISPATCH_STORE_PATH` and `DTMF_FLUSH_MS` (default `1200`) env vars to `EnvSchema` in `src/config.ts`
- [X] T002 [P] Document `DISPATCH_STORE_PATH`, `DTMF_FLUSH_MS`, and `AGENT_PERSONA=dispatchline` in `.env.example`

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: Core domain types, deterministic local fleet catalog, ticket store, and phone-masking helper shared across all user stories.

**⚠️ CRITICAL**: No user story work can begin until this phase is complete.

- [X] T003 Define `ServiceType`, `TicketStatus`, `ServiceUnit` (`ServiceUnit.unitId`, `ServiceUnit.unitType`, `ServiceUnit.driverName`, `ServiceUnit.zipPrefixes`, `ServiceUnit.capabilities`, `ServiceUnit.baseEtaMinutes`, `ServiceUnit.available` per `specs/001-dispatchline/data-model.md`), and `DispatchTicket` (`DispatchTicket.ticketId`, `DispatchTicket.callerPhone`, `DispatchTicket.serviceType`, `DispatchTicket.location`, `DispatchTicket.zipCode`, `DispatchTicket.vehicleDescription`, `DispatchTicket.callerSafe`, `DispatchTicket.assignedUnitId`, `DispatchTicket.assignedUnitType`, `DispatchTicket.driverName`, `DispatchTicket.etaMinutes`, `DispatchTicket.status`, `DispatchTicket.createdAt`, `DispatchTicket.updatedAt` per `specs/001-dispatchline/data-model.md`) in `src/dispatch/types.ts`
- [X] T004 [P] Implement deterministic US ZIP-prefix fleet catalog and `findNearestUnit(zipCode, serviceType)` matcher (validating `DispatchTicket.zipCode` and matching `ServiceUnit.zipPrefixes`, `ServiceUnit.capabilities`, `ServiceUnit.unitType`, `ServiceUnit.baseEtaMinutes`, `ServiceUnit.available` per `specs/001-dispatchline/data-model.md`, including high-demand fallback for `"999"` prefix) in `src/dispatch/fleet.ts`
- [X] T005 Implement `DispatchStore` (in-memory `Map` with optional atomic JSON persistence, sequential `DL-XXXX` `DispatchTicket.ticketId` generation, active-ticket duplicate guard by `DispatchTicket.callerPhone`, `createTicket`, `getById`, `getActiveByCaller`, `updateTicket`, and `TicketStatus` transition checks per `specs/001-dispatchline/data-model.md`) plus `maskPhone()` helper in `src/dispatch/store.ts`
- [X] T006 [P] Write offline unit tests covering `findNearestUnit`, `DispatchStore` CRUD/duplicate guard/status transitions, and `maskPhone()` in `tests/dispatch.test.ts`

**Checkpoint**: Foundation ready (`npm run typecheck && npm test` green) — user story implementation can now begin.

---

## Phase 3: User Story 1 - Rapid Roadside Triage and Service Dispatch (Priority: P1) 🎯 MVP

**Goal**: A stranded motorist calls DispatchLine in English (`en-US`), confirms safety, provides issue + vehicle + location/ZIP, receives nearest unit ETA, gets a confirmed `DL-XXXX` dispatch ticket, and ends the call cleanly.

**Independent Test**: Run offline `ScriptedProvider` session test simulating a full P1 triage call (safety check → `check_nearest_tow_unit` → `create_dispatch_ticket` → `end_call`) and verify ticket creation in `DispatchStore` plus spoken confirmation.

### Tests for User Story 1

- [X] T007 [P] [US1] Write `ScriptedProvider` session tests for P1 end-to-end triage, `check_nearest_tow_unit`, `create_dispatch_ticket`, duplicate-ticket warning, high-demand fallback, and `end_call` in `tests/session.test.ts`

### Implementation for User Story 1

- [X] T008 [P] [US1] Add the `dispatchline` persona (calm `en-US` safety-first greeting and concise 1–3 sentence spoken instructions) to `PERSONAS` in `src/agent/personas.ts`
- [X] T009 [US1] Implement `check_nearest_tow_unit` and `create_dispatch_ticket` tools (following `specs/001-dispatchline/contracts/http-and-tools.md` and `DispatchTicket` constraints in `specs/001-dispatchline/data-model.md`) and export `dispatchTools({ store, humanFallback })` alongside `defaultTools` in `src/agent/tools.ts`
- [X] T010 [US1] Wire `DispatchStore` and `dispatchTools` (when `AGENT_PERSONA === "dispatchline"`) into `buildServer` and expose optional `dispatchStore` injection in `BuildOptions` in `src/server.ts`

**Checkpoint**: User Story 1 (MVP) is independently functional, testable offline, and demonstrable via `npm run dev` + `npm run simulate`.

---

## Phase 4: User Story 2 - Natural Interruption (Barge-In) and Keypad Quick Entry (Priority: P2)

**Goal**: Callers can interrupt DispatchLine mid-sentence to correct a highway exit or issue type without hearing cut-off text repeated, and can enter a 5-digit US ZIP code or single-digit safety/emergency press on their phone keypad (DTMF).

**Independent Test**: Run `CallSession` tests verifying (a) 5 consecutive DTMF digits (`94107`) flush once as a single keypad entry turn, (b) single digit (`1` or `9`) flushes after `dtmfFlushMs`, (c) `*` clears the buffer and `#` flushes early, and (d) mid-sentence barge-in followed by location correction updates the unit/ticket via `update_dispatch_ticket`.

### Tests for User Story 2

- [X] T011 [P] [US2] Write `CallSession` tests for 5-digit DTMF ZIP buffering, single-digit timeout flush, `#` early flush, `*` buffer clear, and barge-in location correction in `tests/session.test.ts`

### Implementation for User Story 2

- [X] T012 [US2] Implement configurable DTMF digit buffer (`CallSessionContext.dtmfBuffer` and `CallSessionContext.dtmfTimer` per `specs/001-dispatchline/data-model.md`) with `dtmfFlushMs` option (default `0` to preserve existing synchronous tests) and clean timer teardown in `close()` in `src/relay/session.ts`
- [X] T013 [P] [US2] Implement `update_dispatch_ticket` tool (per `specs/001-dispatchline/contracts/http-and-tools.md`, updating `DispatchTicket.location`, `DispatchTicket.zipCode`, `DispatchTicket.serviceType` per `specs/001-dispatchline/data-model.md` and recalculating unit/ETA) in `src/agent/tools.ts`
- [X] T014 [US2] Pass `dtmfFlushMs: config.DTMF_FLUSH_MS` when constructing `CallSession` in `src/server.ts`

**Checkpoint**: User Stories 1 and 2 both work independently with smooth barge-in and 5-digit DTMF ZIP entry.

---

## Phase 5: User Story 3 - Ticket Status Lookup and Outbound ETA Update Callbacks (Priority: P3)

**Goal**: Returning callers can check status of an existing ticket by ticket ID or caller phone number, and judges/operators can trigger an outbound ETA update callback that greets the recipient with live ticket context and answers follow-ups.

**Independent Test**: Run Vitest tests verifying (a) inbound `get_dispatch_status` by ticket ID, caller phone number, and not-found handling, (b) `POST /calls/outbound` with optional `ticketId` passes query params to Twilio, (c) `POST /voice?mode=outbound_callback&ticketId=DL-1001` emits callback greeting and `<Parameter>` tags, and (d) `CallSession` injects `CallSessionContext.mode` / `CallSessionContext.callbackTicketId` into the system prompt.

### Tests for User Story 3

- [X] T015 [P] [US3] Write `CallSession` tests for `get_dispatch_status` (by ticket ID, by caller phone, not-found) and `outbound_callback` `SetupMessage.customParameters` prompt context in `tests/session.test.ts`
- [X] T016 [P] [US3] Write HTTP route tests for `POST /voice?mode=outbound_callback&ticketId=...` TwiML `<Parameter>` output and `POST /calls/outbound` with optional `ticketId` in `tests/server.test.ts`

### Implementation for User Story 3

- [X] T017 [P] [US3] Implement `get_dispatch_status` tool (lookup by `DispatchTicket.ticketId` or `DispatchTicket.callerPhone` per `specs/001-dispatchline/contracts/http-and-tools.md` and `specs/001-dispatchline/data-model.md`) in `src/agent/tools.ts`
- [X] T018 [P] [US3] Add `buildOutboundGreeting(ticket?)` and extend `buildSystemPrompt` to accept `mode` and `ticketId` (`CallSessionContext.mode`, `CallSessionContext.callbackTicketId` per `specs/001-dispatchline/data-model.md`) in `src/agent/personas.ts`
- [X] T019 [US3] Update `CallSession.handle("setup")` to read `SetupMessage.customParameters` (`mode`, `ticketId`, `greeting`) into `CallSessionContext` and pass them to `buildSystemPrompt` in `src/relay/session.ts`
- [X] T020 [US3] Extend `conversationRelayTwiml` to accept optional `greetingOverride` and `customParameters` (`<Parameter>` elements for `mode`, `ticketId`, and `greeting` inside `<ConversationRelay>`) in `src/twiml.ts`
- [X] T021 [US3] Extend `POST /voice` (parse `mode`/`ticketId` query params, look up ticket for callback greeting) and `POST /calls/outbound` (accept optional `ticketId`/`mode` per `specs/001-dispatchline/contracts/http-and-tools.md`, auto-match latest active ticket for `to` if omitted) in `src/server.ts`
- [X] T022 [P] [US3] Update `scripts/outbound-call.ts` to accept an optional second CLI argument `[ticketId]` and send it in the `POST /calls/outbound` payload

**Checkpoint**: User Stories 1, 2, and 3 work independently across both inbound and outbound call flows.

---

## Phase 6: User Story 4 - Immediate Emergency Escalation and Resilient Error Handling (Priority: P4)

**Goal**: Life-safety emergencies (injuries, collision, unsafe active lane) or explicit human requests trigger immediate handoff via `transfer_to_human` (or safe 911/unavailable guidance when `HUMAN_FALLBACK_NUMBER` is unset), and unclear speech/tool errors recover calmly without dropping the call.

**Independent Test**: Run `CallSession` tests verifying emergency handoff (`live-agent-handoff`), safe message when `HUMAN_FALLBACK_NUMBER` is unset, and graceful recovery on tool failure / LLM error / silence without disconnecting.

### Tests for User Story 4

- [X] T023 [P] [US4] Write `CallSession` tests for emergency injury handoff, `transfer_to_human` when `HUMAN_FALLBACK_NUMBER` is unset, and resilient recovery on tool errors in `tests/session.test.ts`

### Implementation for User Story 4

- [X] T024 [US4] Refine `dispatchline` persona emergency-triage rules (advise 911 for life-threatening injuries, skip routine vehicle questions, immediate `transfer_to_human`, calm single-reprompt on unclear speech or silence) in `src/agent/personas.ts` (note: advanced idle-silence timer tuning is deferred to Phase 4 `specs/002-*`)
- [X] T025 [US4] Always register `transfer_to_human` in `dispatchTools` in `src/agent/tools.ts`, returning clear unavailable/911 guidance without `effect` when `humanFallback: false` and `{ effect: { kind: "transfer" } }` when `humanFallback: true` (keeping `defaultTools` unchanged so existing foundation tests remain green)

**Checkpoint**: All 4 user stories (P1–P4) are independently functional and covered by offline tests.

---

## Phase 7: Polish & Cross-Cutting Concerns

**Purpose**: Privacy hardening (FR-014), documentation sync, and full validation against `quickstart.md`.

- [X] T026 [P] Apply `maskPhone()` to structured call/outbound logs in `src/relay/session.ts` and `src/server.ts` so full phone numbers are never logged (FR-014, Constitution Principle V)
- [X] T027 [P] Update `README.md` feature list and setup instructions for DispatchLine (`AGENT_PERSONA=dispatchline`, outbound callback CLI with `ticketId`)
- [X] T028 Run full validation (`npm run typecheck`, `npm test`, and `npm run build`) and verify all scenarios in `specs/001-dispatchline/quickstart.md`

---

## Dependencies & Execution Order

### Phase Dependencies

- **Setup (Phase 1)**: No dependencies — start immediately.
- **Foundational (Phase 2)**: Depends on Phase 1 — **BLOCKS** all user stories (`US1`–`US4`).
- **User Story 1 (Phase 3 — P1 MVP)**: Depends on Phase 2.
- **User Story 2 (Phase 4 — P2)**: Depends on Phase 2 (enhances `src/relay/session.ts` and `src/agent/tools.ts` alongside US1).
- **User Story 3 (Phase 5 — P3)**: Depends on Phase 2 (extends `src/agent/tools.ts`, `src/twiml.ts`, `src/server.ts`, `src/relay/session.ts`).
- **User Story 4 (Phase 6 — P4)**: Depends on Phase 3 (`dispatchline` persona in `src/agent/personas.ts`).
- **Polish (Phase 7)**: Depends on Phases 3–6.

### Parallel Opportunities

- **Phase 1**: `T001` and `T002` in parallel.
- **Phase 2**: `T004` (`fleet.ts`) and `T006` (`tests/dispatch.test.ts` skeleton) can be authored alongside `T005` (`store.ts`) once `T003` (`types.ts`) is written.
- **Phase 3 (US1)**: `T007` (tests) and `T008` (`personas.ts`) in parallel before `T009`–`T010`.
- **Phase 4 (US2)**: `T011` (tests) and `T013` (`update_dispatch_ticket`) in parallel with `T012` (`session.ts`).
- **Phase 5 (US3)**: `T015`, `T016`, `T017`, `T018`, and `T022` touch separate files and can run in parallel before `T019`–`T021`.
- **Phase 7**: `T026` and `T027` in parallel before final `T028` verification.

## Parallel Example: User Story 3

```text
# Run independent US3 tasks in parallel:
T017 [P] [US3] Implement get_dispatch_status tool in src/agent/tools.ts
T018 [P] [US3] Add buildOutboundGreeting & prompt context in src/agent/personas.ts
T022 [P] [US3] Add optional [ticketId] CLI arg in scripts/outbound-call.ts
T016 [P] [US3] Write HTTP route tests for outbound_callback in tests/server.test.ts
```

## Implementation Strategy

### MVP First (User Story 1 Only)
1. Complete Phase 1 (Setup) + Phase 2 (Foundational).
2. Complete Phase 3 (User Story 1 — P1).
3. **STOP and VALIDATE**: Run `npm run typecheck && npm test` and walk through a live P1 triage call in `npm run simulate`.

### Incremental Delivery
1. Setup + Foundational → core `src/dispatch/` domain ready & tested.
2. Add US1 (P1) → MVP roadside triage & ticket dispatch works end-to-end.
3. Add US2 (P2) → 5-digit DTMF ZIP buffering & mid-sentence barge-in location updates.
4. Add US3 (P3) → inbound ticket status lookup & outbound ETA callback flow.
5. Add US4 (P4) → immediate emergency human handoff & resilient error handling.
6. Polish (Phase 7) → phone masking in logs, README update, full build & test pass.
