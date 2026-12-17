#!/usr/bin/env bash
set -euo pipefail

if ! command -v gcloud >/dev/null 2>&1 && [[ -x "${HOME}/.local/google-cloud-sdk/bin/gcloud" ]]; then
  export PATH="${HOME}/.local/google-cloud-sdk/bin:${PATH}"
fi

for required_command in gcloud; do
  if ! command -v "${required_command}" >/dev/null 2>&1; then
    echo "Missing required command: ${required_command}" >&2
    exit 1
  fi
done

# shellcheck source=deploy-lib.sh
source "$(dirname "$0")/deploy-lib.sh"

PROJECT_ID="${PROJECT_ID:?Set PROJECT_ID}"

# Layout gate: every page at phone/tablet/laptop widths, light and dark (about two minutes). A page that scrolls sideways, a script error or a
# slow Notes draw stops the deploy (exit 1). If the checker itself cannot run (no browser installed: exit 2) the deploy goes on with a warning.
# SKIP_LAYOUT_CHECK=true skips it; LAYOUT_CHECK_ONLY=true runs just the gate.
if [[ "${SKIP_LAYOUT_CHECK:-false}" != "true" && "${SETUP_ONLY:-false}" != "true" && -f "$(dirname "$0")/check-layout.js" ]] && command -v node >/dev/null 2>&1; then
  echo "Running the layout check (set SKIP_LAYOUT_CHECK=true to skip)..."
  layout_status=0
  node "$(dirname "$0")/check-layout.js" || layout_status=$?
  if [[ "${layout_status}" -eq 1 ]]; then
    echo "Layout check failed: fix the FAIL lines above, or rerun with SKIP_LAYOUT_CHECK=true to deploy anyway." >&2
    exit 1
  elif [[ "${layout_status}" -ne 0 ]]; then
    echo "WARNING: the layout check could not run (exit ${layout_status}); deploying without it." >&2
  fi
fi
if [[ "${LAYOUT_CHECK_ONLY:-false}" == "true" ]]; then
  exit 0
fi

REGION="${REGION:-us-central1}"
SERVICE_NAME="${SERVICE_NAME:-familyloop}"
REPOSITORY="${REPOSITORY:-household-hub}"
IMAGE_NAME="${IMAGE_NAME:-household-hub}"
TAG="${TAG:-$(date +%Y%m%d%H%M%S)}"
IMAGE="${REGION}-docker.pkg.dev/${PROJECT_ID}/${REPOSITORY}/${IMAGE_NAME}:${TAG}"
SETUP_ONLY="${SETUP_ONLY:-false}"

CLOUD_SQL_INSTANCE="${CLOUD_SQL_INSTANCE:-familyloop-postgres}"
CLOUD_SQL_TIER="${CLOUD_SQL_TIER:-db-f1-micro}"
CLOUD_SQL_STORAGE_SIZE="${CLOUD_SQL_STORAGE_SIZE:-10GB}"
CLOUD_SQL_CREATE="${CLOUD_SQL_CREATE:-true}"
DB_NAME="${DB_NAME:-household_hub}"
DB_USER="${DB_USER:-household_hub}"
DB_PASSWORD="${DB_PASSWORD:-${POSTGRES_PASSWORD:-}}"
# Set DATABASE_URL to skip Cloud SQL entirely and connect to any external
# Postgres (e.g. Neon, Supabase) instead - the app already supports this
# connection path (see server/index.js), it just was never wired up here.
DATABASE_URL="${DATABASE_URL:-}"
DATABASE_SSL="${DATABASE_SSL:-false}"
USE_CLOUD_SQL="true"
if [[ -n "${DATABASE_URL}" ]]; then
  USE_CLOUD_SQL="false"
fi
CONNECTION_NAME=""

SESSION_SECRET="${SESSION_SECRET:?Set SESSION_SECRET}"
ADMIN_EMAIL="${ADMIN_EMAIL:?Set ADMIN_EMAIL for the private administrator}"
ADMIN_PASSWORD="${ADMIN_PASSWORD:?Set ADMIN_PASSWORD with at least 12 characters}"
ADMIN_NAME="${ADMIN_NAME:-FamilyLoop Administrator}"
APP_BASE_URL="${APP_BASE_URL:-}"
EMAIL_FROM="${EMAIL_FROM:-FamilyLoop <no_reply@familyloop.net>}"
SMTP_HOST="${SMTP_HOST:-smtp-relay.brevo.com}"
SMTP_PORT="${SMTP_PORT:-587}"
SMTP_SECURE="${SMTP_SECURE:-false}"
SMTP_USER="${SMTP_USER:-}"
SMTP_PASS="${SMTP_PASS:-}"
# Receipts by email (optional): the shared mailbox that forwarded order emails land in. Leave RECEIPT_MAILBOX_USER empty to keep the feature off. The password
# (for Gmail, an app password) is kept as a secret like the others, never as a plaintext env var.
RECEIPT_MAILBOX_USER="${RECEIPT_MAILBOX_USER:-}"
RECEIPT_MAILBOX_PASS="${RECEIPT_MAILBOX_PASS:-}"
RECEIPT_MAILBOX_HOST="${RECEIPT_MAILBOX_HOST:-imap.gmail.com}"
REQUIRE_SMTP="${REQUIRE_SMTP:-true}"
NOTIFICATION_SECRET="${NOTIFICATION_SECRET:?Set NOTIFICATION_SECRET to authorize the scheduled notification worker}"
GCS_BUCKET="${GCS_BUCKET:-}"
GOOGLE_CLIENT_ID="${GOOGLE_CLIENT_ID:-}"
FINNHUB_API_KEY="${FINNHUB_API_KEY:-}"
GOOGLE_MAPS_API_KEY="${GOOGLE_MAPS_API_KEY:-}"
GEMINI_API_KEY="${GEMINI_API_KEY:-}"
# Linked accounts (SimpleFIN Bridge / SnapTrade). LINK_ENCRYPTION_KEY encrypts the stored bank/brokerage credentials; if it is not set
# here it is read from Secret Manager, or generated once and stored there on the first deploy - losing it means linked accounts must be
# linked again. The SnapTrade values are optional: without them only the SimpleFIN side is available.
LINK_ENCRYPTION_KEY="${LINK_ENCRYPTION_KEY:-}"
SNAPTRADE_CLIENT_ID="${SNAPTRADE_CLIENT_ID:-}"
SNAPTRADE_CONSUMER_KEY="${SNAPTRADE_CONSUMER_KEY:-}"
SNAPTRADE_MODE="${SNAPTRADE_MODE:-personal}"
SNAPTRADE_PERSONAL_OWNER_EMAIL="${SNAPTRADE_PERSONAL_OWNER_EMAIL:-}"

# Every credential above is stored in Secret Manager, not passed to Cloud Run
# as a plaintext env var — this script only reads them from the environment
# once, to seed/update the corresponding secret.
DB_PASSWORD_SECRET="${DB_PASSWORD_SECRET:-familyloop-db-password}"
SESSION_SECRET_NAME="${SESSION_SECRET_NAME:-familyloop-session-secret}"
ADMIN_PASSWORD_SECRET="${ADMIN_PASSWORD_SECRET:-familyloop-admin-password}"
SMTP_PASS_SECRET="${SMTP_PASS_SECRET:-familyloop-smtp-pass}"
RECEIPT_MAILBOX_PASS_SECRET="${RECEIPT_MAILBOX_PASS_SECRET:-familyloop-receipt-mailbox-pass}"
NOTIFICATION_SECRET_NAME="${NOTIFICATION_SECRET_NAME:-familyloop-notification-secret}"
FINNHUB_API_KEY_SECRET="${FINNHUB_API_KEY_SECRET:-familyloop-finnhub-api-key}"
GEMINI_API_KEY_SECRET="${GEMINI_API_KEY_SECRET:-familyloop-gemini-api-key}"
LINK_ENCRYPTION_KEY_SECRET="${LINK_ENCRYPTION_KEY_SECRET:-familyloop-link-encryption-key}"
SNAPTRADE_CONSUMER_KEY_SECRET="${SNAPTRADE_CONSUMER_KEY_SECRET:-familyloop-snaptrade-consumer-key}"

if [[ "${USE_CLOUD_SQL}" == "true" && -z "${DB_PASSWORD}" ]]; then
  echo "Set DB_PASSWORD or POSTGRES_PASSWORD for Cloud SQL" >&2
  exit 1
fi

if [[ "${REQUIRE_SMTP}" == "true" ]]; then
  SMTP_USER="${SMTP_USER:?Set SMTP_USER from Brevo SMTP credentials}"
  SMTP_PASS="${SMTP_PASS:?Set SMTP_PASS from Brevo SMTP credentials}"
fi

if [[ "${#ADMIN_PASSWORD}" -lt 12 ]]; then
  echo "ADMIN_PASSWORD must contain at least 12 characters" >&2
  exit 1
fi

gcloud_retry services enable \
  artifactregistry.googleapis.com \
  cloudbuild.googleapis.com \
  run.googleapis.com \
  sqladmin.googleapis.com \
  secretmanager.googleapis.com \
  --project "${PROJECT_ID}"

RUNTIME_SERVICE_ACCOUNT="$(gcloud iam service-accounts list --project "${PROJECT_ID}" --filter="displayName:'Compute Engine default service account'" --format='value(email)')"

put_secret() {
  local secret_name="$1"
  local secret_value="$2"
  if ! gcloud secrets describe "${secret_name}" --project "${PROJECT_ID}" >/dev/null 2>&1; then
    printf '%s' "${secret_value}" | gcloud secrets create "${secret_name}" --project "${PROJECT_ID}" --data-file=-
  else
    # Secret Manager bills per active version per month, and every deploy
    # used to call `versions add` unconditionally even when the value was
    # unchanged, silently piling up hundreds of redundant versions. Only
    # write a new version when the value actually differs from `latest`.
    local current_value=""
    current_value="$(gcloud secrets versions access latest --secret="${secret_name}" --project "${PROJECT_ID}" 2>/dev/null || true)"
    if [[ "${current_value}" != "${secret_value}" ]]; then
      printf '%s' "${secret_value}" | gcloud secrets versions add "${secret_name}" --project "${PROJECT_ID}" --data-file=-
    fi
  fi
  gcloud secrets add-iam-policy-binding "${secret_name}" \
    --project "${PROJECT_ID}" \
    --member="serviceAccount:${RUNTIME_SERVICE_ACCOUNT}" \
    --role="roles/secretmanager.secretAccessor" >/dev/null
}

if ! gcloud artifacts repositories describe "${REPOSITORY}" --location "${REGION}" --project "${PROJECT_ID}" >/dev/null 2>&1; then
  gcloud artifacts repositories create "${REPOSITORY}" \
    --repository-format=docker \
    --location="${REGION}" \
    --description="FamilyLoop application containers" \
    --project "${PROJECT_ID}"
fi

if [[ "${USE_CLOUD_SQL}" == "true" ]]; then
  if ! gcloud sql instances describe "${CLOUD_SQL_INSTANCE}" --project "${PROJECT_ID}" >/dev/null 2>&1; then
    if [[ "${CLOUD_SQL_CREATE}" != "true" ]]; then
      echo "Cloud SQL instance ${CLOUD_SQL_INSTANCE} does not exist and CLOUD_SQL_CREATE is not true" >&2
      exit 1
    fi
    gcloud sql instances create "${CLOUD_SQL_INSTANCE}" \
      --project "${PROJECT_ID}" \
      --region "${REGION}" \
      --database-version POSTGRES_16 \
      --edition ENTERPRISE \
      --tier "${CLOUD_SQL_TIER}" \
      --availability-type zonal \
      --storage-size "${CLOUD_SQL_STORAGE_SIZE}" \
      --storage-type HDD \
      --no-storage-auto-increase \
      --no-backup
  fi

  if ! gcloud sql databases describe "${DB_NAME}" --instance "${CLOUD_SQL_INSTANCE}" --project "${PROJECT_ID}" >/dev/null 2>&1; then
    gcloud sql databases create "${DB_NAME}" --instance "${CLOUD_SQL_INSTANCE}" --project "${PROJECT_ID}"
  fi

  if ! gcloud sql users describe "${DB_USER}" --instance "${CLOUD_SQL_INSTANCE}" --project "${PROJECT_ID}" >/dev/null 2>&1; then
    gcloud sql users create "${DB_USER}" \
      --instance "${CLOUD_SQL_INSTANCE}" \
      --password "${DB_PASSWORD}" \
      --project "${PROJECT_ID}"
  else
    gcloud sql users set-password "${DB_USER}" \
      --instance "${CLOUD_SQL_INSTANCE}" \
      --password "${DB_PASSWORD}" \
      --project "${PROJECT_ID}"
  fi

  CONNECTION_NAME="$(gcloud sql instances describe "${CLOUD_SQL_INSTANCE}" --project "${PROJECT_ID}" --format='value(connectionName)')"
fi

if [[ "${SETUP_ONLY}" == "true" ]]; then
  echo "Cloud Run setup complete."
  if [[ "${USE_CLOUD_SQL}" == "true" ]]; then
    echo "Cloud SQL instance: ${CONNECTION_NAME}"
  else
    echo "Using external DATABASE_URL, no Cloud SQL instance provisioned."
  fi
  exit 0
fi

if [[ "${USE_CLOUD_SQL}" == "true" ]]; then
  put_secret "${DB_PASSWORD_SECRET}" "${DB_PASSWORD}"
fi
put_secret "${SESSION_SECRET_NAME}" "${SESSION_SECRET}"
put_secret "${ADMIN_PASSWORD_SECRET}" "${ADMIN_PASSWORD}"
put_secret "${NOTIFICATION_SECRET_NAME}" "${NOTIFICATION_SECRET}"
if [[ -n "${SMTP_PASS}" ]]; then
  put_secret "${SMTP_PASS_SECRET}" "${SMTP_PASS}"
fi
if [[ -n "${RECEIPT_MAILBOX_PASS}" ]]; then
  put_secret "${RECEIPT_MAILBOX_PASS_SECRET}" "${RECEIPT_MAILBOX_PASS}"
fi
if [[ -n "${FINNHUB_API_KEY}" ]]; then
  put_secret "${FINNHUB_API_KEY_SECRET}" "${FINNHUB_API_KEY}"
fi
if [[ -n "${GEMINI_API_KEY}" ]]; then
  put_secret "${GEMINI_API_KEY_SECRET}" "${GEMINI_API_KEY}"
fi
if [[ -z "${LINK_ENCRYPTION_KEY}" ]]; then
  LINK_ENCRYPTION_KEY="$(gcloud secrets versions access latest --secret="${LINK_ENCRYPTION_KEY_SECRET}" --project "${PROJECT_ID}" 2>/dev/null || true)"
fi
if [[ -z "${LINK_ENCRYPTION_KEY}" ]]; then
  LINK_ENCRYPTION_KEY="$(openssl rand -base64 32)"
fi
put_secret "${LINK_ENCRYPTION_KEY_SECRET}" "${LINK_ENCRYPTION_KEY}"
if [[ -n "${SNAPTRADE_CONSUMER_KEY}" ]]; then
  put_secret "${SNAPTRADE_CONSUMER_KEY_SECRET}" "${SNAPTRADE_CONSUMER_KEY}"
fi

gcloud_retry builds submit --tag "${IMAGE}" --project "${PROJECT_ID}" .

SECRET_REFS="SESSION_SECRET=${SESSION_SECRET_NAME}:latest,ADMIN_PASSWORD=${ADMIN_PASSWORD_SECRET}:latest,NOTIFICATION_SECRET=${NOTIFICATION_SECRET_NAME}:latest"
if [[ "${USE_CLOUD_SQL}" == "true" ]]; then
  SECRET_REFS="${SECRET_REFS},DB_PASSWORD=${DB_PASSWORD_SECRET}:latest"
fi
if [[ -n "${SMTP_PASS}" ]]; then
  SECRET_REFS="${SECRET_REFS},SMTP_PASS=${SMTP_PASS_SECRET}:latest"
fi
if [[ -n "${RECEIPT_MAILBOX_USER}" ]]; then
  # Once the mailbox exists the password must stay wired in on every deploy: the secret is only created when RECEIPT_MAILBOX_PASS is given, so a later
  # deploy without it keeps pointing at the secret that is already there.
  SECRET_REFS="${SECRET_REFS},RECEIPT_MAILBOX_PASS=${RECEIPT_MAILBOX_PASS_SECRET}:latest"
fi
if [[ -n "${FINNHUB_API_KEY}" ]]; then
  SECRET_REFS="${SECRET_REFS},FINNHUB_API_KEY=${FINNHUB_API_KEY_SECRET}:latest"
fi
if [[ -n "${GEMINI_API_KEY}" ]]; then
  SECRET_REFS="${SECRET_REFS},GEMINI_API_KEY=${GEMINI_API_KEY_SECRET}:latest"
fi
SECRET_REFS="${SECRET_REFS},LINK_ENCRYPTION_KEY=${LINK_ENCRYPTION_KEY_SECRET}:latest"
if [[ -n "${SNAPTRADE_CONSUMER_KEY}" ]]; then
  SECRET_REFS="${SECRET_REFS},SNAPTRADE_CONSUMER_KEY=${SNAPTRADE_CONSUMER_KEY_SECRET}:latest"
fi

ENV_VARS="ADMIN_EMAIL=${ADMIN_EMAIL},ADMIN_NAME=${ADMIN_NAME},APP_BASE_URL=${APP_BASE_URL},EMAIL_FROM=${EMAIL_FROM},SMTP_HOST=${SMTP_HOST},SMTP_PORT=${SMTP_PORT},SMTP_SECURE=${SMTP_SECURE},SMTP_USER=${SMTP_USER},GCS_BUCKET=${GCS_BUCKET},GOOGLE_CLIENT_ID=${GOOGLE_CLIENT_ID},GOOGLE_MAPS_API_KEY=${GOOGLE_MAPS_API_KEY}"
if [[ -n "${RECEIPT_MAILBOX_USER}" ]]; then
  ENV_VARS="${ENV_VARS},RECEIPT_MAILBOX_USER=${RECEIPT_MAILBOX_USER},RECEIPT_MAILBOX_HOST=${RECEIPT_MAILBOX_HOST}"
fi
if [[ -n "${SNAPTRADE_CLIENT_ID}" ]]; then
  ENV_VARS="${ENV_VARS},SNAPTRADE_CLIENT_ID=${SNAPTRADE_CLIENT_ID},SNAPTRADE_MODE=${SNAPTRADE_MODE},SNAPTRADE_PERSONAL_OWNER_EMAIL=${SNAPTRADE_PERSONAL_OWNER_EMAIL}"
fi
DEPLOY_ARGS=(
  "${SERVICE_NAME}"
  --project "${PROJECT_ID}"
  --region "${REGION}"
  --image "${IMAGE}"
  --allow-unauthenticated
  --execution-environment gen2
  --cpu 1
  --memory 512Mi
  --concurrency 20
  --min-instances 0
  --max-instances 1
  --cpu-throttling
  --no-cpu-boost
  --set-secrets "${SECRET_REFS}"
)
if [[ "${USE_CLOUD_SQL}" == "true" ]]; then
  DEPLOY_ARGS+=(--add-cloudsql-instances "${CONNECTION_NAME}")
  ENV_VARS="CLOUD_SQL_CONNECTION_NAME=${CONNECTION_NAME},DB_NAME=${DB_NAME},DB_USER=${DB_USER},${ENV_VARS}"
else
  ENV_VARS="DATABASE_URL=${DATABASE_URL},DATABASE_SSL=${DATABASE_SSL},${ENV_VARS}"
fi
DEPLOY_ARGS+=(--set-env-vars "${ENV_VARS}")

gcloud_retry run deploy "${DEPLOY_ARGS[@]}"

SERVICE_URL="$(gcloud run services describe "${SERVICE_NAME}" --project "${PROJECT_ID}" --region "${REGION}" --format='value(status.url)')"

if [[ -z "${APP_BASE_URL}" ]]; then
  gcloud run services update "${SERVICE_NAME}" \
    --project "${PROJECT_ID}" \
    --region "${REGION}" \
    --update-env-vars "APP_BASE_URL=${SERVICE_URL}"
fi


# Nightly linked-account sync (SimpleFIN / SnapTrade): fetches each active link, stages the result and applies it to the household on the
# server, recording what each link's run did (see docs/SOPS.md). Created/updated idempotently here, like the other scheduler jobs but
# authenticated with the same NOTIFICATION_SECRET bearer token. A failure to manage the job is reported but never fails the deploy.
LINKED_SYNC_TIME_ZONE="${LINKED_SYNC_TIME_ZONE:-America/New_York}"
LINKED_SYNC_URI="${APP_BASE_URL:-${SERVICE_URL}}/api/internal/linked-accounts/sync-all"
# Creates or updates one scheduler job. "create" takes --headers; "update" only has --update-headers (it rejects --headers, which is why
# updates used to fail silently).
upsert_linked_sync_job() {
  local job_name="$1" schedule="$2" body="$3" verb="create" headers_flag="--headers"
  if gcloud scheduler jobs describe "${job_name}" --project "${PROJECT_ID}" --location "${REGION}" >/dev/null 2>&1; then
    verb="update"
    headers_flag="--update-headers"
  fi
  if ! gcloud scheduler jobs "${verb}" http "${job_name}" \
    --project "${PROJECT_ID}" --location "${REGION}" \
    --schedule "${schedule}" --time-zone "${LINKED_SYNC_TIME_ZONE}" \
    --uri "${LINKED_SYNC_URI}" --http-method POST \
    "${headers_flag}" "Authorization=Bearer ${NOTIFICATION_SECRET},Content-Type=application/json" \
    --message-body "${body}" --attempt-deadline 540s --max-retry-attempts 1 >/dev/null 2>&1; then
    echo "Warning: could not ${verb} the Cloud Scheduler job ${job_name}; the linked-account sync it runs will not happen." >&2
  fi
}
# The main run, and a retry a few hours later that only picks up links whose overnight run did not finish cleanly (a bank that was down).
upsert_linked_sync_job "${LINKED_SYNC_JOB:-familyloop-linked-sync}" "${LINKED_SYNC_SCHEDULE:-30 3 * * *}" "{}"
upsert_linked_sync_job "${LINKED_SYNC_RETRY_JOB:-familyloop-linked-sync-retry}" "${LINKED_SYNC_RETRY_SCHEDULE:-30 6 * * *}" '{"retry":true}'
# A catch-up in the afternoon for a night that never ran at all (a scheduler or service outage): it leaves a link alone when its last clean run is
# under 20 hours old, otherwise it syncs from that link's last successful sync, so nothing between the two is missed.
upsert_linked_sync_job "${LINKED_SYNC_CATCHUP_JOB:-familyloop-linked-sync-catchup}" "${LINKED_SYNC_CATCHUP_SCHEDULE:-30 14 * * *}" '{"retry":true,"maxAgeHours":20}'

# The morning school email (Plan, School): the app sends one only to people who turned it on, only when something is due or new.
SCHOOL_DIGEST_URI="${APP_BASE_URL:-${SERVICE_URL}}/api/internal/school/digest"
if gcloud scheduler jobs describe "${SCHOOL_DIGEST_JOB:-familyloop-school-digest}" --project "${PROJECT_ID}" --location "${REGION}" >/dev/null 2>&1; then
  school_verb="update"; school_headers="--update-headers"
else
  school_verb="create"; school_headers="--headers"
fi
if ! gcloud scheduler jobs "${school_verb}" http "${SCHOOL_DIGEST_JOB:-familyloop-school-digest}" \
  --project "${PROJECT_ID}" --location "${REGION}" \
  --schedule "${SCHOOL_DIGEST_SCHEDULE:-30 6 * * 1-5}" --time-zone "${LINKED_SYNC_TIME_ZONE}" \
  --uri "${SCHOOL_DIGEST_URI}" --http-method POST \
  "${school_headers}" "Authorization=Bearer ${NOTIFICATION_SECRET},Content-Type=application/json" \
  --message-body "{}" --attempt-deadline 300s --max-retry-attempts 1 >/dev/null 2>&1; then
  echo "Warning: could not ${school_verb} the Cloud Scheduler job for the school email; it will not be sent." >&2
fi

# The monthly summary email (Profile): only to people who turned it on. It runs on the 1st-3rd so a missed night is caught up; the app records the
# month it last sent, so nobody gets it twice.
MONTHLY_DIGEST_URI="${APP_BASE_URL:-${SERVICE_URL}}/api/internal/monthly-digest"
if gcloud scheduler jobs describe "${MONTHLY_DIGEST_JOB:-familyloop-monthly-digest}" --project "${PROJECT_ID}" --location "${REGION}" >/dev/null 2>&1; then
  monthly_verb="update"; monthly_headers="--update-headers"
else
  monthly_verb="create"; monthly_headers="--headers"
fi
if ! gcloud scheduler jobs "${monthly_verb}" http "${MONTHLY_DIGEST_JOB:-familyloop-monthly-digest}" \
  --project "${PROJECT_ID}" --location "${REGION}" \
  --schedule "${MONTHLY_DIGEST_SCHEDULE:-0 7 1-3 * *}" --time-zone "${LINKED_SYNC_TIME_ZONE}" \
  --uri "${MONTHLY_DIGEST_URI}" --http-method POST \
  "${monthly_headers}" "Authorization=Bearer ${NOTIFICATION_SECRET},Content-Type=application/json" \
  --message-body "{}" --attempt-deadline 300s --max-retry-attempts 1 >/dev/null 2>&1; then
  echo "Warning: could not ${monthly_verb} the Cloud Scheduler job for the monthly summary email; it will not be sent." >&2
fi

# The overspend alert email (Profile): only to people who turned it on, only when a budget line newly reaches 80% or 100% of its plan.
OVERSPEND_URI="${APP_BASE_URL:-${SERVICE_URL}}/api/internal/overspend-alerts"
if gcloud scheduler jobs describe "${OVERSPEND_JOB:-familyloop-overspend-alerts}" --project "${PROJECT_ID}" --location "${REGION}" >/dev/null 2>&1; then
  overspend_verb="update"; overspend_headers="--update-headers"
else
  overspend_verb="create"; overspend_headers="--headers"
fi
if ! gcloud scheduler jobs "${overspend_verb}" http "${OVERSPEND_JOB:-familyloop-overspend-alerts}" \
  --project "${PROJECT_ID}" --location "${REGION}" \
  --schedule "${OVERSPEND_SCHEDULE:-0 18 * * *}" --time-zone "${LINKED_SYNC_TIME_ZONE}" \
  --uri "${OVERSPEND_URI}" --http-method POST \
  "${overspend_headers}" "Authorization=Bearer ${NOTIFICATION_SECRET},Content-Type=application/json" \
  --message-body "{}" --attempt-deadline 300s --max-retry-attempts 1 >/dev/null 2>&1; then
  echo "Warning: could not ${overspend_verb} the Cloud Scheduler job for the overspend alerts; they will not be sent." >&2
fi

# Bill reminders (Profile): two days before an unpaid monthly bill is due, and the day after.
BILLS_URI="${APP_BASE_URL:-${SERVICE_URL}}/api/internal/bill-reminders"
if gcloud scheduler jobs describe "${BILLS_JOB:-familyloop-bill-reminders}" --project "${PROJECT_ID}" --location "${REGION}" >/dev/null 2>&1; then
  bills_verb="update"; bills_headers="--update-headers"
else
  bills_verb="create"; bills_headers="--headers"
fi
if ! gcloud scheduler jobs "${bills_verb}" http "${BILLS_JOB:-familyloop-bill-reminders}" \
  --project "${PROJECT_ID}" --location "${REGION}" \
  --schedule "${BILLS_SCHEDULE:-0 8 * * *}" --time-zone "${LINKED_SYNC_TIME_ZONE}" \
  --uri "${BILLS_URI}" --http-method POST \
  "${bills_headers}" "Authorization=Bearer ${NOTIFICATION_SECRET},Content-Type=application/json" \
  --message-body "{}" --attempt-deadline 300s --max-retry-attempts 1 >/dev/null 2>&1; then
  echo "Warning: could not ${bills_verb} the Cloud Scheduler job for bill reminders (profile): two days before an unpaid monthly bill is due, and the day after.; it will not run." >&2
fi

# The weekly summary email (Profile): Sunday mornings, only to people who turned it on.
WEEKLY_URI="${APP_BASE_URL:-${SERVICE_URL}}/api/internal/weekly-digest"
if gcloud scheduler jobs describe "${WEEKLY_JOB:-familyloop-weekly-digest}" --project "${PROJECT_ID}" --location "${REGION}" >/dev/null 2>&1; then
  weekly_verb="update"; weekly_headers="--update-headers"
else
  weekly_verb="create"; weekly_headers="--headers"
fi
if ! gcloud scheduler jobs "${weekly_verb}" http "${WEEKLY_JOB:-familyloop-weekly-digest}" \
  --project "${PROJECT_ID}" --location "${REGION}" \
  --schedule "${WEEKLY_SCHEDULE:-0 8 * * 0}" --time-zone "${LINKED_SYNC_TIME_ZONE}" \
  --uri "${WEEKLY_URI}" --http-method POST \
  "${weekly_headers}" "Authorization=Bearer ${NOTIFICATION_SECRET},Content-Type=application/json" \
  --message-body "{}" --attempt-deadline 300s --max-retry-attempts 1 >/dev/null 2>&1; then
  echo "Warning: could not ${weekly_verb} the Cloud Scheduler job for the weekly summary email (profile): sunday mornings, only to people who turned it on.; it will not run." >&2
fi

# Holding prices (Wealth): every night, before the linked-account sync, so that sync reconciles cash against current prices.
PRICES_URI="${APP_BASE_URL:-${SERVICE_URL}}/api/internal/refresh-prices"
if gcloud scheduler jobs describe "${PRICES_JOB:-familyloop-price-refresh}" --project "${PROJECT_ID}" --location "${REGION}" >/dev/null 2>&1; then
  prices_verb="update"; prices_headers="--update-headers"
else
  prices_verb="create"; prices_headers="--headers"
fi
if ! gcloud scheduler jobs "${prices_verb}" http "${PRICES_JOB:-familyloop-price-refresh}" \
  --project "${PROJECT_ID}" --location "${REGION}" \
  --schedule "${PRICES_SCHEDULE:-30 2 * * *}" --time-zone "${LINKED_SYNC_TIME_ZONE}" \
  --uri "${PRICES_URI}" --http-method POST \
  "${prices_headers}" "Authorization=Bearer ${NOTIFICATION_SECRET},Content-Type=application/json" \
  --message-body "{}" --attempt-deadline 300s --max-retry-attempts 1 >/dev/null 2>&1; then
  echo "Warning: could not ${prices_verb} the Cloud Scheduler job for the nightly price refresh; holding prices will only update from the Wealth page." >&2
fi

echo "Cloud Run URL: ${SERVICE_URL}"
if [[ "${USE_CLOUD_SQL}" == "true" ]]; then
  echo "Cloud SQL instance: ${CONNECTION_NAME}"
else
  echo "Database: external (DATABASE_URL)"
fi

# Is it live? Every domain must answer /readyz with 200 and serve the app.js version just deployed. A failure here does not roll anything back: it
# fails the script loudly so nobody assumes the deploy is fine (scripts/rollback.sh goes back to the previous revision). SKIP_LIVE_CHECK=true skips it;
# LIVE_CHECK_DOMAINS changes the list.
if [[ "${SKIP_LIVE_CHECK:-false}" != "true" ]]; then
  expected_version="$(grep -o 'app\.js?v=[0-9A-Za-z-]*' "$(dirname "$0")/../index.html" 2>/dev/null | head -1 || true)"
  echo "Checking the live domains..."
  if ! verify_live "${LIVE_CHECK_DOMAINS:-familyloop.net famelo.net}" "${expected_version}"; then
    echo "The deploy finished but a live domain did not pass the check above. Look at it now; scripts/rollback.sh goes back to the previous revision." >&2
    exit 1
  fi
fi
