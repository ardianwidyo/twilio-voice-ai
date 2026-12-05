<!--
Sync Impact Report
Version: 0.0.0 → 1.0.0 (initial ratification for the hackathon foundation)
Principles added: I–VI. Sections added: Hackathon Constraints, Development Workflow, Governance.
Templates: plan/spec/tasks templates are generic and remain compatible.
Amend with /speckit-constitution.
-->

# Twilio Voice AI Agent Constitution

## Core Principles

### I. The Call Must Feel Natural (NON-NEGOTIABLE)
Every feature is judged by how it sounds on a real phone call. Replies are short (one to three
spoken sentences), plain spoken language with no markdown, and one question at a time. The agent
handles barge-in (interrupt), silence, misunderstanding, and goodbyes gracefully. A feature that
reads well in text but sounds awkward on a call is not done.

### II. Latency Is a Feature
Time from the caller finishing speaking to the first spoken token is tracked ("time to first token"
log) and kept low: stream LLM tokens straight to ConversationRelay, prefer fast models, never block
a turn on work that can happen in parallel or after speaking, and keep tool calls fast (target
under 1.5 s; say a short filler line first if a tool is slower).

### III. Provider-Neutral Core
Call logic (`src/relay/session.ts`) depends only on the `LlmProvider` interface in
`src/llm/types.ts`. Claude, Gemini, DeepSeek and OpenAI adapters must stay interchangeable through
`LLM_PROVIDER`. New capabilities are added to the neutral types first, then to every adapter.

### IV. Test-First on the Session Layer
Conversation behavior (turn-taking, interrupts, tools, handoff, error fallback) is covered by
Vitest tests using `MockProvider`/`ScriptedProvider`, which need no network or API keys.
`npm test` and `npm run typecheck` must pass before any task is marked complete.

### V. Secure by Default
Twilio webhooks are verified with `X-Twilio-Signature`; the outbound-call trigger requires a bearer
token; secrets live only in `.env`/secret manager and are never logged or committed. Caller data is
kept in memory for the call only unless a spec explicitly says otherwise. Personal data such as
full phone numbers is not written to logs beyond what debugging requires.

### VI. Demo-Ready at All Times
`main` always runs end to end: `npm run dev` + `npm run simulate` works offline with
`LLM_PROVIDER=mock`, and a real Twilio number can be dialed. Prefer small vertical slices that each
produce something demonstrable on a call over large unfinished layers.

## Hackathon Constraints

- Twilio Voice AI Hackathon (Devpost), submission deadline **25 Jan 2027, 5:00 PM PT**.
- Must use Twilio ConversationRelay (current), Agent Connect, Media Streams or Elastic SIP Trunking.
- Track 1 (Voice AI Agent / hotline) or Track 2 (Voice-First NPC persona).
- Judges must be able to call a phone number or trigger an outbound call to their own number.
- Public GitHub/GitLab/Bitbucket repo with an open-source license, setup instructions, and a
  public YouTube demo video under 3 minutes; architecture diagram encouraged.
- Judging (equal weight): Technological Implementation, Design (natural call), Potential Impact,
  Innovation.
- Stack: Node.js 22, TypeScript (strict), Fastify, `@fastify/websocket`, Twilio SDK, Vitest.

## Development Workflow

1. `/speckit-specify` → `/speckit-clarify` (optional) → `/speckit-plan` → `/speckit-tasks` →
   `/speckit-implement`, one feature per branch under `specs/`.
2. Each task ends with `npm run typecheck && npm test` green.
3. Before demo recording: test on a real call, check logs for latency and errors.

## Governance

This constitution overrides ad-hoc preferences. Amendments are made with `/speckit-constitution`,
bump the version (MAJOR: principle removed/redefined, MINOR: principle/section added, PATCH:
wording), and update dependent templates. Runtime guidance for coding agents lives in `CLAUDE.md`
and `AGENTS.md`.

**Version**: 1.0.0 | **Ratified**: 2026-12-05 | **Last Amended**: 2026-12-05
