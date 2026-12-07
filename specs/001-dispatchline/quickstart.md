# Quickstart Validation Guide: DispatchLine

**Feature**: `001-dispatchline`  
**Date**: 2026-12-07

This guide validates DispatchLine end-to-end offline (no API keys required) and with Gemini + Twilio.

## 1. Prerequisites
- Node.js 22+ (`node -v`)
- Dependencies installed (`npm install`)
- Local `.env` created from `.env.example`

## 2. Offline Automated Verification (Unit & Integration Tests)

Run typecheck and the full Vitest suite (covers `CallSession`, DispatchLine tools, DTMF ZIP buffering, barge-in, outbound callbacks, emergency handoff, and HTTP routes):

```powershell
npm run typecheck
npm test
```

**Expected outcome**:
- `tsc --noEmit` exits with code 0.
- All Vitest suites pass with 0 failures (no network or API keys required).

## 3. Interactive Local Call Simulation (Terminal)

1. In `.env`, set:
   ```env
   AGENT_PERSONA=dispatchline
   LLM_PROVIDER=gemini   # or mock for offline echo testing
   GEMINI_API_KEY=<your-key>
   TWILIO_VALIDATE_SIGNATURE=false
   ```
2. Terminal 1 — start server:
   ```powershell
   npm run dev
   ```
3. Terminal 2 — start fake Twilio caller:
   ```powershell
   npm run simulate
   ```
4. Walk through the 4 validation scenarios:
   - **P1 Triage & Dispatch**: Say you are safe on the shoulder with a flat tire on a blue Toyota Camry at I-95 Exit 42, ZIP `94107` → verify dispatcher checks nearest unit, confirms ETA, creates ticket `DL-1001`, and ends cleanly on goodbye.
   - **P2 Barge-In & Keypad ZIP**: Mid-reply, type `/int` to interrupt and correct the exit number; enter digits with `/dtmf 9`, `/dtmf 4`, `/dtmf 1`, `/dtmf 0`, `/dtmf 7` → verify buffered ZIP `94107` is sent cleanly in one turn.
   - **P3 Ticket Status Lookup**: Start a new simulator call and ask for status of `DL-1001` → verify ticket status, driver name, and ETA are returned.
   - **P4 Emergency Escalation**: Say "I was hit and my passenger is injured" → verify immediate handoff via `transfer_to_human` (when `HUMAN_FALLBACK_NUMBER` is configured).

## 4. Live Twilio Verification (Inbound + Outbound)

1. Expose local port 8080 (`ngrok http 8080`) and set `PUBLIC_BASE_URL` + Twilio credentials + `TWILIO_VALIDATE_SIGNATURE=true` in `.env`.
2. Point your Twilio number's *A call comes in* webhook to `POST <PUBLIC_BASE_URL>/voice`.
3. **Inbound test**: Dial your Twilio number from a mobile phone and complete the P1 triage flow; confirm `time to first token` appears in server logs and full phone numbers are masked.
4. **Outbound callback test**:
   ```powershell
   npm run call:outbound -- +1<your-phone> DL-1001
   ```
   Answer the incoming call and verify DispatchLine announces the ETA update for `DL-1001` and responds naturally to follow-up questions.

## Related Artifacts
- Entity schemas & state transitions: [data-model.md](./data-model.md)
- HTTP endpoints & tool schemas: [contracts/http-and-tools.md](./contracts/http-and-tools.md)
- Feature requirements & 3-minute demo script: [spec.md](./spec.md)
