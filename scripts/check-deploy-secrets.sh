#!/usr/bin/env bash
# Fails with a clear message when a deploy secret is missing or was pasted wrong. Never prints values.
set -euo pipefail
bad=0
fail() { echo "::error::$1"; bad=1; }

for name in NEON_API_KEY GEMINI_API_KEY TWILIO_ACCOUNT_SID TWILIO_AUTH_TOKEN TWILIO_PHONE_NUMBER OUTBOUND_CALL_TOKEN; do
  [ -n "${!name:-}" ] || fail "$name is missing."
done
for name in NEON_API_KEY GEMINI_API_KEY TWILIO_ACCOUNT_SID TWILIO_AUTH_TOKEN TWILIO_PHONE_NUMBER OUTBOUND_CALL_TOKEN HUMAN_FALLBACK_NUMBER; do
  [[ "${!name:-}" =~ [[:space:]] ]] && fail "$name contains a space or line break. Paste it again without one."
done
for name in TWILIO_PHONE_NUMBER HUMAN_FALLBACK_NUMBER; do
  value="${!name:-}"
  [[ -z "$value" || "$value" =~ ^\+[1-9][0-9]{6,14}$ ]] || fail "$name must look like +14155550123."
done
[ -n "${HUMAN_FALLBACK_NUMBER:-}" ] || echo "::warning::HUMAN_FALLBACK_NUMBER is not set: emergency calls get 911 advice but no transfer."
exit "$bad"
