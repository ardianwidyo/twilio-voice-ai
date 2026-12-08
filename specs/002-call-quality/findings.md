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

## Latency measurements

**2026-12-08, laptop in Indonesia → Gemini API (free tier), `gemini-3.5-flash-lite`, no tools,
one-sentence prompt.** Time to first text token, interleaved runs:

| Setting | Runs (ms) | Median |
|---|---|---|
| default thinking | 3837, 1304, 5395, 3183, 11240, 2669 | ~3.8 s |
| `thinkingLevel: MINIMAL` | 8755, 5623, 6073, 3596, 1059, 1613 | ~5.6 s |

- Variance (0.4–12.7 s across all runs that day) dominates; lowering thinking did **not** help,
  so the adapter keeps the default. The spikes look like server-side queueing on the free tier.
- Spikes above `LLM_TIMEOUT_MS` (8 s) will make the agent speak the fallback line. Re-measure from
  the real call path (`time to first token` log) before tuning the timeout.
