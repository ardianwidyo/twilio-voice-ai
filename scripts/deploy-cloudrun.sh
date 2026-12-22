#!/usr/bin/env bash
# Deploy DispatchLine to Google Cloud Run with secrets in Secret Manager.
#
#   GCP_PROJECT=my-project ./scripts/deploy-cloudrun.sh
#
# Reads secret values from .env (never printed). Optional overrides:
#   REGION (default us-central1 — close to Twilio's US1 media region for low latency)
#   SERVICE (default dispatchline)
#   MIN_INSTANCES (default 0 — free tier, scales to zero; set 1 for no cold starts, billed while idle)
set -euo pipefail

: "${GCP_PROJECT:?Set GCP_PROJECT to your Google Cloud project id}"
REGION="${REGION:-us-central1}"
SERVICE="${SERVICE:-dispatchline}"
MIN_INSTANCES="${MIN_INSTANCES:-0}"
if ! [[ "$MIN_INSTANCES" =~ ^[01]$ ]]; then
  echo "MIN_INSTANCES must be 0 or 1 (max instances is fixed at 1)" >&2
  exit 1
fi
GCLOUD=(gcloud --project "$GCP_PROJECT" --quiet)

if [[ -f .env ]]; then
  set -a
  # shellcheck disable=SC1091
  . ./.env
  set +a
fi

require() {
  local name="$1"
  if [[ -z "${!name:-}" ]]; then
    echo "Missing $name (set it in .env or the environment)" >&2
    exit 1
  fi
}
for var in GEMINI_API_KEY TWILIO_ACCOUNT_SID TWILIO_AUTH_TOKEN TWILIO_PHONE_NUMBER OUTBOUND_CALL_TOKEN; do
  require "$var"
done

echo "→ Enabling Cloud Run, Cloud Build and Secret Manager APIs"
"${GCLOUD[@]}" services enable run.googleapis.com cloudbuild.googleapis.com secretmanager.googleapis.com

# Store a secret: create it on first deploy, otherwise add a new version.
upsert_secret() {
  local id="$1" value="$2"
  if "${GCLOUD[@]}" secrets describe "$id" >/dev/null 2>&1; then
    printf '%s' "$value" | "${GCLOUD[@]}" secrets versions add "$id" --data-file=- >/dev/null
  else
    printf '%s' "$value" | "${GCLOUD[@]}" secrets create "$id" --replication-policy=automatic --data-file=- >/dev/null
  fi
  echo "  secret $id updated"
}
echo "→ Syncing secrets"
upsert_secret gemini-api-key "$GEMINI_API_KEY"
upsert_secret twilio-auth-token "$TWILIO_AUTH_TOKEN"
upsert_secret outbound-call-token "$OUTBOUND_CALL_TOKEN"
SECRET_IDS=(gemini-api-key twilio-auth-token outbound-call-token)
SECRETS="GEMINI_API_KEY=gemini-api-key:latest,TWILIO_AUTH_TOKEN=twilio-auth-token:latest,OUTBOUND_CALL_TOKEN=outbound-call-token:latest"
# Optional: Claude as a cross-vendor backup model (LLM_FALLBACK_MODELS=anthropic:claude-haiku-5-5,...).
if [[ -n "${ANTHROPIC_API_KEY:-}" ]]; then
  upsert_secret anthropic-api-key "$ANTHROPIC_API_KEY"
  SECRET_IDS+=(anthropic-api-key)
  SECRETS+=",ANTHROPIC_API_KEY=anthropic-api-key:latest"
fi

# Let the Cloud Run runtime service account read them.
PROJECT_NUMBER="$("${GCLOUD[@]}" projects describe "$GCP_PROJECT" --format='value(projectNumber)')"
RUNTIME_SA="${PROJECT_NUMBER}-compute@developer.gserviceaccount.com"
for id in "${SECRET_IDS[@]}"; do
  "${GCLOUD[@]}" secrets add-iam-policy-binding "$id" \
    --member="serviceAccount:${RUNTIME_SA}" --role=roles/secretmanager.secretAccessor >/dev/null
done

# "^|^" makes gcloud split on "|" so values may contain commas (LLM_FALLBACK_MODELS).
ENV_VARS="^|^NODE_ENV=production|LLM_PROVIDER=gemini|AGENT_PERSONA=dispatchline|CR_LANGUAGE=en-US"
ENV_VARS+="|TWILIO_VALIDATE_SIGNATURE=true|TWILIO_ACCOUNT_SID=${TWILIO_ACCOUNT_SID}|TWILIO_PHONE_NUMBER=${TWILIO_PHONE_NUMBER}"
for optional in LLM_MODEL LLM_FALLBACK_MODELS LLM_FALLBACK_AFTER_MS HUMAN_FALLBACK_NUMBER CR_TTS_PROVIDER CR_VOICE CR_TRANSCRIPTION_PROVIDER; do
  if [[ -n "${!optional:-}" ]]; then ENV_VARS+="|${optional}=${!optional}"; fi
done

# --max-instances 1: tickets live in memory, so every call must reach the same instance.
# --min-instances 0 (default): free tier; first call after idle has a short cold start, in-memory tickets reset.
# --timeout 3600: long calls keep their WebSocket.
echo "→ Building and deploying $SERVICE to $REGION (min instances: $MIN_INSTANCES)"
"${GCLOUD[@]}" run deploy "$SERVICE" --source . --region "$REGION" \
  --allow-unauthenticated --min-instances "$MIN_INSTANCES" --max-instances 1 --timeout 3600 \
  --set-env-vars "$ENV_VARS" \
  --set-secrets "$SECRETS"

URL="$("${GCLOUD[@]}" run services describe "$SERVICE" --region "$REGION" --format='value(status.url)')"
echo "→ Setting PUBLIC_BASE_URL=$URL"
"${GCLOUD[@]}" run services update "$SERVICE" --region "$REGION" --update-env-vars "PUBLIC_BASE_URL=$URL" >/dev/null

echo "→ Health check"
curl -fsS "$URL/health"
echo

cat <<EOF

Deployed: $URL
Next: point your Twilio number at it:
  npm run twilio:webhook -- $URL
EOF
