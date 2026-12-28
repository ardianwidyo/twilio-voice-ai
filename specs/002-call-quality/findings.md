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

## Rehearsal with the real LLM (`npm run rehearse`)

**2026-12-08, `gemini-3.5-flash-lite` + `LLM_FALLBACK_MODELS=gemini-3.1-flash-lite,gemini-3.5-flash`.**

First run (before fixes): 4/6. Found and fixed:

| Finding | Fix |
|---|---|
| Model invented ZIP codes the caller never gave ("94107" copied from a tool description example, later "90210") and dispatched to them | Example removed; persona forbids guessing; **dispatch tools now reject any ZIP not present in what the caller said or typed** (`src/agent/caller-digits.ts`) |
| Free tier allows 15 requests/min per model; 429 made the agent apologise mid-call | `FallbackProvider` switches to a backup model on 429/503 before any output; busy model cools down 30 s |
| A stall timeout surfaced as `llm error` because the SDK throws on abort | Logged as `llm timed out` |
| `gemini-2.5-flash-lite` returns 404 for new users; `gemini-3.5-flash`/`3.6-flash` have ~5 RPM free | Backups: `gemini-3.1-flash-lite` (verified on P1), then `gemini-3.5-flash` |

After fixes: **6/6 passed**. Time to first token 0.4–2.1 s per turn. A last nit (fixed): when the model
tries a lookup without a ZIP, the caller hears the filler "One moment, let me check…" right before
the agent asks for the ZIP. Tools now run before the filler, and a refused call (`ToolResult.rejected`)
gets no filler, so the agent goes straight to its question.

## Emergency path hardening

Rehearsal runs showed two unsafe behaviours on injury calls with the real model:

| Finding (real Gemini) | Fix |
|---|---|
| Transfer without any 911 advice in some runs | `transfer_to_human` requires `emergency`; on an emergency transfer the session adds "If anyone's life is in danger, please call 911 right away." unless the agent already mentioned 911 |
| ~1 in 5 runs: agent said "I'm transferring you to a live dispatcher" but never called the tool | Session detects a promised transfer without the tool and reminds the model once to call `transfer_to_human` |

Rehearsal also checks spoken content now (`expectSpoken`): both emergency scenarios must mention 911.
After the fix: both emergency scenarios passed 4/4 runs, 911 advice present every time.

## Stalled model: race a backup (`LLM_FALLBACK_AFTER_MS`)

Free-tier Gemini sometimes sends nothing for 8–15 s, and the caller hears the fallback line.
`FallbackProvider` now starts the next model when the running one has been silent for
`LLM_FALLBACK_AFTER_MS` (default 4000), keeps both running, uses whichever answers first and
cancels the other.

**2026-12-08, same day, slow free tier (first tokens 2–13 s on every model):**

| Variant | Run 1 | Run 2 | Total |
|---|---|---|---|
| First try: cut the stalled model off at 4 s, then switch | 2/6 | – | 2/6 |
| No stall handling (`LLM_FALLBACK_AFTER_MS=0`) | 4/6 | 5/6 | 9/12 |
| Race the backup (shipped) | 4/6 | 6/6 | 10/12 |

Cutting the model off was worse: on a slow day it threw away answers that would have come at about
5 s, and the backup started from zero with only 4 s left before `LLM_TIMEOUT_MS`. Racing can never
be slower than waiting. The gain is small and the sample is tiny, so it is a safety net, not a fix
for the free tier. Every remaining failure was a timeout where all models were slower than 8 s, or
a model-behaviour miss. Cost: a slow turn uses two requests, which counts against the per-model
free quota.

## Outbound ETA callback rehearsal

**2026-12-09.** Two new scenarios start the call the way `POST /calls/outbound` does (a ticket
exists, `mode=outbound_callback`, ETA greeting): the caller asks who is coming and how long, or says
they have moved. Rehearsal found three problems on the outbound path:

| Finding (real Gemini) | Fix |
|---|---|
| The greeting said "about **8** minutes away" (ETA was capped at 3–8 for the demo) while the status tool said "about **20** minutes" a moment later | One `remainingEtaMinutes()` (estimate minus time since it was made, at least 1) for the greeting, status lookup, duplicate notice and update result. The countdown only restarts when the unit is re-matched |
| The agent said "Goodbye!" without calling `end_call`, leaving the line open for silence reprompts (also seen once on the inbound happy path) | Same safety net as the promised transfer: a spoken goodbye without `end_call` (and not a question) makes the session remind the model once |
| On "same ZIP code" the model guessed a ZIP for `update_dispatch_ticket`; the guard refused it, and then also refused the ticket's own ZIP, so the location change was never saved even though the agent said it was | The ZIP already on the ticket is accepted. The rehearsal now counts only accepted tool calls and marks refused ones, so this cannot pass silently again |

After the fixes: **8/8** scenarios passed, ETA consistent ("about 20 minutes") across the callback.
Reminder recoveries are shown as `recovered:` in the rehearsal output instead of failures.

## Earlier hedge: `LLM_FALLBACK_AFTER_MS` 4000 → 2500

**2026-12-22.** The first real outbound calls had Gemini time to first token of 4–10 s on most turns
(the backups are Gemini too, so a busy period slows every model). Full rehearsal, 4 runs alternating the
two values so both saw the same Gemini conditions:

| Run | Stall limit | Turns | Median TTFT | p90 | Max | Turns > 4 s | Timeouts | Failed scenarios |
|---|---|---|---|---|---|---|---|---|
| 1 | 4000 | 18 | 3.9 s | 7.9 s | 10.4 s | 9 | 1 | 2 |
| 1 | 2500 | 21 | 3.0 s | 4.8 s | 8.1 s | 6 | 0 | 0 |
| 2 | 4000 | 19 | 2.2 s | 6.7 s | 9.0 s | 3 | 2 | 2 |
| 2 | 2500 | 22 | 1.4 s | 4.4 s | 6.0 s | 4 | 1 | 2 |

2500 ms wins on median, p90, max, timeouts (3 → 1) and failed scenarios (4 → 2). Cost: more hedges
(14 → 24 stalls raced), i.e. more requests against the per-model free quota; no extra rate-limit
errors were seen. Default stays 4000 in code; `.env` and the Cloud Run deploy set 2500.

Remaining failures with 2500: a timeout where every model was slower than 8 s, and one **mid-stream
503** ("Got it" was spoken, then Gemini returned `UNAVAILABLE`). A switch after output has started is
deliberately not done (the caller already heard part of the reply), so the fallback line played. Gemini
was slow overall during these runs (medians 1.4–3.9 s against 579 ms on the second real call that morning).

## Thinking level and free-tier quota

**2026-12-23.** Real DispatchLine system prompt and tools, two caller turns, 6 requests per model and
variant, interleaved. Time to first text or tool call:

| Model | Default thinking: median / max | `thinkingLevel: minimal`: median / max | Thought tokens |
|---|---|---|---|
| `gemini-3.5-flash-lite` | 919 / 1104 ms | 791 / 891 ms | 0 in both |
| `gemini-3.1-flash-lite` | 739 / 1249 ms | 826 / 1089 ms | 0 in both |
| `gemini-3.5-flash` | no result (503, abort, 429) | one result, 992 ms | — |

- **Thinking is not the cause of slow turns** on the flash-lite models, so the adapter stays as it is.
- With Gemini healthy, both flash-lite models meet the ±1 s first-token target. The 4–10 s turns seen
  on 2026-12-22 are Gemini capacity, not prompt size or settings.
- **The API key is on the free tier.** The 429 names `generate_content_free_tier_requests`, 5 requests
  per minute, for `gemini-3.5-flash` (reported by the API as `gemini-3.6-flash`). As a second backup it
  drops out after a few turns, and concurrent judge calls would hit the other models' limits too.

## Production check without a phone (Neon Functions)

**2026-12-26.** Signed `/voice` webhook plus relay WebSocket against the live service, client in Indonesia,
real Gemini. This covers everything except Twilio's own speech-to-text, voice and audio path, so the
real-call table above stays open.

| Scenario | Result |
|---|---|
| Flat tire, ZIP `94107` on the keypad, confirm | Ticket `DL-1003` created and read back |
| Barge-in: "Sorry, it's exit 44, not 42" | Correction used, and saved on the ticket |
| Status on a second call from the same number | Ticket found in Postgres, exit 44 and ETA spoken, clean goodbye |
| Injured passenger | 911 advice, then `<Dial>` TwiML to the fallback number after about 11 s (the line is spoken first) |
| Press `9` | 911 advice, then the same transfer after about 10 s |

Time to first token over 7 turns: median 990 ms, range 747–1345 ms, network from Indonesia included.
About an hour earlier the same service took about 3.2 s per turn while Gemini was slow, so check Gemini
right before recording the demo.

## Real calls to the live service (Neon Functions)

**2026-12-28.** Three calls placed by the live service to one Indonesian mobile, recorded with
`npm run demo:record`. This is the first check of real speech-to-text, voice and audio on Neon.

| Call | Length | Result |
|---|---|---|
| New caller, flat tire | 2:50 | Ticket `DL-1009` created and read back, clean goodbye |
| ETA callback for `DL-1009` | 0:34 | Status looked up, ETA spoken, clean goodbye |
| Same caller, second flat tire | 2:16 | Existing ticket found and offered first, then `DL-1012` created on request |

- Time to first token over 19 turns: median 777 ms, range 369–5991 ms. Two turns of the third call took
  over 5 s.
- Speech-to-text misheard accented, quiet speech ("flat tire" became "And a few"). The agent asked again
  and recovered each time.
- **Not covered:** keypad ZIP and the emergency transfer on a real call, a caller dialing in, and other
  networks.
