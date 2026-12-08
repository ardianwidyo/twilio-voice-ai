# Feature Specification: DispatchLine Call Quality

**Feature Branch**: `002-call-quality`
**Created**: 2026-12-08
**Status**: Implemented (code + automated tests); real-call verification pending Phase 2
**Input**: "Improve DispatchLine call quality: latency, barge-in, voice selection, and error resilience."

## User Scenarios & Testing

### User Story 1 — No dead air while a tool runs (Priority: P1)

A stranded caller gives their ZIP code. If the model goes straight to a lookup tool without saying
anything, the caller hears silence and may think the line dropped.

**Acceptance Scenarios**

1. **Given** the model calls a data tool (e.g. `check_nearest_tow_unit`) without speaking first,
   **When** the tool call arrives, **Then** a short filler line ("One moment, let me check the nearest
   unit for you.") is spoken immediately, before the tool runs.
2. **Given** the model already spoke this turn, **When** it calls a tool, **Then** no filler is added.
3. **Given** the tool is `end_call` or `transfer_to_human`, **Then** no filler is spoken (the existing
   closing line handles those).

### User Story 2 — LLM failure or stall never drops the call (Priority: P1)

**Acceptance Scenarios**

1. **Given** the LLM stream produces no event for `LLM_TIMEOUT_MS`, **Then** the request is aborted,
   the caller hears the fallback line, and the call stays open.
2. **Given** the LLM throws, **Then** the same fallback line is spoken (existing behavior, kept).

### User Story 3 — Silence is handled calmly (Priority: P2)

**Acceptance Scenarios**

1. **Given** the agent finished speaking, **When** the caller says nothing for `SILENCE_REPROMPT_MS`
   (after the estimated speaking time), **Then** the agent asks once, calmly, if they are still there.
2. **Given** `SILENCE_MAX_REPROMPTS` reprompts went unanswered, **Then** the agent says a short goodbye
   and ends the call.
3. **Given** the caller speaks or presses a key, **Then** the silence timer and reprompt count reset.
4. **Given** the caller speaks during the silence goodbye, **Then** the call is not ended.

### User Story 4 — Barge-in feels natural (Priority: P2)

1. After an interrupt the model sees only what the caller heard (existing) and is instructed not to
   repeat the cut-off sentence but to respond to the correction.

### Edge Cases

- Tools slower than 200 ms are logged at warn level with their duration (latency budget).
- A silence timer must never fire while a reply is streaming or after the call ended.

## Requirements

- **FR-001**: `AgentTool` MAY define `filler`; the session speaks it (as its own utterance, `last: true`)
  when the model calls that tool and nothing has been spoken yet in this caller turn.
- **FR-002**: Session aborts an LLM round when no stream event arrives within `llmTimeoutMs`
  (0 disables) and speaks `FALLBACK_LINE`.
- **FR-003**: Session reprompts after `silenceTimeoutMs` of silence (0 disables), up to
  `maxSilenceReprompts`, then ends the call with reason `caller silent`.
- **FR-004**: Every tool call logs its duration (`ms`); > 200 ms logs a warning.
- **FR-005**: New env vars `LLM_TIMEOUT_MS`, `SILENCE_REPROMPT_MS`, `SILENCE_MAX_REPROMPTS` are
  validated in `src/config.ts` and documented in `.env.example`.
- **FR-006**: Spoken text for reprompts/goodbye lives in `src/agent/personas.ts`.

## Success Criteria

- **SC-001**: `npm test` and `npm run typecheck` pass with new tests for FR-001…FR-003.
- **SC-002** (manual, needs Phase 2): time to first token < ~1 s in logs on 10 real test calls covering
  interruptions, silence, DTMF ZIP entry and emergency escalation. Record findings in
  `specs/002-call-quality/findings.md`.
