# Project guide for coding agents

Real-time phone voice agent for the **Twilio Voice AI Hackathon** (deadline 25 Jan 2027, 5 PM PT).
Twilio ConversationRelay ↔ Fastify WebSocket ↔ pluggable LLM (Claude / Gemini / DeepSeek / OpenAI).

Read first: `.specify/memory/constitution.md` (principles), `docs/hackathon-brief.md` (rules, judging)
and `docs/ROADMAP.md` (phased plan; work on the current phase and respect its exit criteria).

## Commands
- `npm run dev` — start server with reload (port 8080)
- `npm run simulate` — fake Twilio caller in the terminal (needs `npm run dev`)
- `npm run rehearse` — scripted demo calls against the real LLM in `.env`; checks tool use (uses API quota)
- `npm test` / `npm run typecheck` — must both pass before a task is done
- `npm run build` — compile to `dist/`

## Architecture rules
- `src/relay/session.ts` holds all call behavior and must stay transport- and vendor-agnostic.
  Test it with `MockProvider` / `ScriptedProvider` from `tests/helpers.ts`.
- Vendor SDK code lives only in `src/llm/<provider>.ts`. Add features to `src/llm/types.ts` first,
  then implement in **every** adapter.
- New agent abilities = new entries in `src/agent/tools.ts` (`AgentTool`). Keep them fast; side
  effects that change the call use `ToolEffect`.
- Persona/voice text lives in `src/agent/personas.ts`. Output is spoken: short, no markdown.
- WebSocket messages follow `src/relay/protocol.ts` (ConversationRelay spec:
  https://www.twilio.com/docs/voice/conversationrelay/websocket-messages).
- Config only through `src/config.ts` (zod-validated env). Document new vars in `.env.example`.

## Conventions
- TypeScript strict, ESM (`.js` suffix in relative imports), Node 22.
- Don't log secrets or full transcripts at warn/error level.
- Keep README's feature list, architecture diagram and setup steps current — judges read it.

## Spec Kit workflow
`/speckit-specify` → `/speckit-clarify` → `/speckit-plan` → `/speckit-tasks` → `/speckit-implement`.
Specs go in `specs/<NNN-feature>/`.
