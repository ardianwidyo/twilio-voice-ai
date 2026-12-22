# Plan: Claude Haiku as a cross-vendor backup for Gemini

Status: **paused (22 Dec 2026)**. The owner chose not to buy Anthropic credit. Belongs to User Story 2 of `spec.md`
("LLM failure or stall never drops the call").

Done and covered by unit tests:
- §1 the `provider:model` syntax;
- §3 id renaming, plus the Gemini placeholder signature (checked live against Gemini: 400 before the fix, OK after);
- §4 a failing backup no longer cancels the main model;
- §6 deploy secret and docs.

Not done: §2 Haiku latency settings, §5 stall threshold, and every Claude rehearsal. The Claude side of a mixed
history has only been tested offline. The deployed demo keeps Gemini-only backups.

## Why

Real outbound call `CAccc418…` on 22 Dec: across 10 turns, time to first token ranged from 825 ms to 9.6 s, with
8 model switches and 2 `llm timed out`. Two of those switches were `out of capacity` on `gemini-3.5-flash`.
Every backup in `LLM_FALLBACK_MODELS` is also a Gemini model, so when Gemini as a whole is slow the hedge
races one slow model against another. A backup from a different vendor has its own capacity pool.

**Goal:** when Gemini stalls or runs out of capacity, `claude-haiku-5-5` answers. The caller should not hear
the fallback line because one vendor has a bad hour. Gemini stays the primary model.

## Design

### 1. Config: name a backup's provider
- `LLM_FALLBACK_MODELS` entries may be `provider:model`. A bare name keeps today's meaning: the same provider
  as `LLM_PROVIDER`. Example: `LLM_FALLBACK_MODELS=anthropic:claude-haiku-5-5,gemini-3.1-flash-lite`.
- Validate the provider part with the existing `LLM_PROVIDER` enum. If a listed provider has no key set
  (`ANTHROPIC_API_KEY`), fail at startup with a clear message.
- `src/llm/index.ts`: change `providerFor(config, model)` to `providerFor(config, provider, model)`.
  The `required()` key checks stay as they are.

### 2. Make Haiku 5.5 fast in `src/llm/anthropic.ts`
- Haiku 5.5 runs adaptive thinking by default, with effort `medium`. The adapter sends neither field today,
  so every turn would pay for thinking. Candidates:
  - (a) `output_config: { effort: "low" }`
  - (b) `thinking: { type: "disabled" }`, which Haiku 5.5 accepts at effort `high` or below.

  Pick by measured time to first token and by rehearsal pass rate. For (b), watch for tool calls written as
  plain text, a known failure mode when thinking is off.
- Prompt caching: system prompt and tools are a stable prefix. Add `cache_control` only if that prefix reaches
  Haiku's minimum cacheable size. Check with `count_tokens`; a shorter prefix silently does not cache.
- `temperature` stays unsent, as today. Haiku 5.5 rejects non-default sampling values.

### 3. History must survive a vendor switch mid-call (the crux)
The hedge can hand any turn to the other vendor, so a call's history can contain the other vendor's tool calls.
- **Gemini → Claude:** Gemini's fallback ids are `gemini_call_${n++}`, and `n` resets on every stream, so ids
  repeat across turns. Anthropic needs `tool_use` ids that are unique and match `^[a-zA-Z0-9_-]+$`. Fix:
  `toAnthropicMessages` renames ids to unique ones and renames each `tool_result.tool_use_id` to match.
- **Claude → Gemini:** a Claude tool call has no `thoughtSignature`. Gemini 3 validates signatures on function
  calls in the current turn. Verify with a live request during implementation. If it returns 400, send the
  dummy signature Google documents for calls the model did not produce. Check the current docs before
  writing it; do not write it from memory.

### 4. A broken backup must not kill the primary (existing bug)
In `FallbackProvider.firstAnswer`, a racer that fails with a non-capacity error calls `racers.forEach(cancel)`
and throws, even while another model is still working on the same turn. With a second vendor, one bad
`ANTHROPIC_API_KEY` would turn every Gemini stall into the fallback line. Fix:
- If other racers are still running, drop the failed one, cool it down, log it, and keep waiting.
- Throw only when no racer is left.

### 5. Stall threshold
- `LLM_FALLBACK_AFTER_MS` is 4000 today. It was tuned for same-vendor backups, where hedging early mostly
  adds load to the same pool.
- With a cross-vendor backup, try 1500–2000 ms. Measure how often the hedge fires and what time to first token
  looks like per turn. Keep the value below `LLM_TIMEOUT_MS` (8000); the existing startup warning covers that.
- Cost of a hedge: about 3k input tokens per turn × $0.10 per million ≈ $0.0003. Not a constraint.

### 6. Logs, deploy, docs
- `onFallback` labels become `provider/model` (e.g. `anthropic/claude-haiku-5-5`), so logs show the vendor.
- `scripts/deploy-cloudrun.sh`: store `ANTHROPIC_API_KEY` in Secret Manager when it is set in `.env`.
- `.env.example`: document the `provider:model` syntax.
- README: update the feature list ("cross-vendor hedge") and the architecture diagram.

## Tests first (vitest)
1. Config:
   - `anthropic:claude-haiku-5-5` parses to provider + model.
   - A bare name inherits `LLM_PROVIDER`.
   - An unknown provider is rejected.
   - A missing key for a listed provider is an error.
2. `createProvider` builds an `AnthropicProvider` backup behind a Gemini primary.
3. `toAnthropicMessages`: two turns that both use `gemini_call_0` come out with unique ids, and each
   `tool_result` still points at its own `tool_use`.
4. `toGeminiContents` with a Claude tool call: follows whatever the live check in §3 shows.
5. `FallbackProvider`:
   - A hedged backup failing with a 401 does not cancel the primary; the primary's answer is used.
   - It still throws when the last racer fails.

## Verification
- `npm run typecheck && npm test`.
- **Haiku alone:** `LLM_PROVIDER=anthropic npm run rehearse`, 3 runs, every scenario. A backup can take over any
  turn, so it must pass the whole suite by itself.
- **Mixed histories:** rehearse with `LLM_FALLBACK_AFTER_MS=300`, in both directions (Gemini primary + Claude
  backup, then the reverse), so switches happen on almost every turn and tool calls from both vendors end up in
  one history. No 400s; scenario pass rate equal to single-vendor runs.
- **Real phone call:** one outbound call. Record each turn's time to first token, and which vendor answered,
  in `findings.md`.

## Needed from the user
- An Anthropic API key (Claude Console → API Keys) in `.env` as `ANTHROPIC_API_KEY`, and later in Secret Manager
  for Cloud Run. The browser sign-in (`ant auth login`) does not reach a server running on Cloud Run, so a key
  is required here.
- Credit on that Console account. At Haiku 5.5 prices ($0.10 / $0.50 per million tokens), the rehearsals above
  should cost well under $1.

## Out of scope
- Making Claude the primary model.
- Changing the persona or the tools.
