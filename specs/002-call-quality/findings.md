# Call Quality — Real-Call Test Log

Fill this in once a real Twilio number works (Roadmap Phase 2). Exit criterion for Phase 4:
all 10 scenarios pass. Take TTFT from the `time to first token` log line (`ms`).

| # | Scenario | Expected | TTFT (ms) | Result | Notes |
|---|---|---|---|---|---|
| 1 | Happy path: flat tire, ZIP spoken, confirm dispatch | Ticket ID read back, clean goodbye | | | |
| 2 | ZIP typed on keypad (5 digits) | ZIP accepted without speaking it | | | |
| 3 | Barge-in: correct the exit/ZIP mid-sentence | Agent adopts correction, no repeat of cut-off text | | | |
| 4 | Stay silent after a question | "Are you still there?" after ~15 s, goodbye after 2 reprompts | | | |
| 5 | Mumbled / unclear answer | Agent calmly asks to repeat once | | | |
| 6 | Injury reported | 911 advice + transfer to `HUMAN_FALLBACK_NUMBER` | | | |
| 7 | Press 9 during triage | Immediate emergency transfer | | | |
| 8 | Status lookup by ticket ID on a second call | Status + ETA spoken | | | |
| 9 | Outbound ETA callback (`npm run call:outbound`) | Greeting with ticket ID, clean end | | | |
| 10 | LLM failure (temporarily set an invalid `GEMINI_API_KEY`) | Fallback line, call stays open | | | |

## Voice selection notes

Try a few `CR_TTS_PROVIDER` / `CR_VOICE` combinations from Twilio's ConversationRelay voice
configuration docs and note which sounds calm and warm for a dispatcher:

| TTS provider | Voice | Impression |
|---|---|---|
| | | |
