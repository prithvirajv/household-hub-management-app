#!/usr/bin/env bash
# Sends all traffic back to an earlier Cloud Run revision (a bad version went out and you want the last good one NOW).
#
#   scripts/rollback.sh                  lists the newest revisions and which one takes traffic; changes nothing
#   scripts/rollback.sh REVISION         asks you to type the revision's name to confirm, then switches 100% of traffic to it
#   scripts/rollback.sh REVISION --yes   switches without asking (for scripts)
#
# It only moves traffic: the newer revisions stay deployed and nothing is deleted, so deploying again (or moving traffic to the newer revision
# with this script) puts them back. The database is not touched; a version that changed stored data needs thought before going back.
# Needs PROJECT_ID (same as the deploy script: `set -a; source .env.deploy; set +a`). REGION and SERVICE_NAME default to the deploy script's.
set -euo pipefail

# shellcheck source=deploy-lib.sh
source "$(dirname "$0")/deploy-lib.sh"

PROJECT_ID="${PROJECT_ID:?Set PROJECT_ID (source .env.deploy first)}"
REGION="${REGION:-us-central1}"
SERVICE_NAME="${SERVICE_NAME:-familyloop}"
target="${1:-}"
confirm_flag="${2:-}"

if ! command -v gcloud >/dev/null 2>&1; then
  echo "Missing required command: gcloud" >&2
  exit 1
fi

serving="$(gcloud run services describe "${SERVICE_NAME}" --project "${PROJECT_ID}" --region "${REGION}" --format='value(status.traffic[0].revisionName)' 2>/dev/null || true)"

echo "Newest revisions of ${SERVICE_NAME} (traffic goes to: ${serving:-unknown}):"
gcloud run revisions list --service "${SERVICE_NAME}" --project "${PROJECT_ID}" --region "${REGION}" --limit 6 \
  --format='table(metadata.name:label=REVISION, metadata.creationTimestamp.date("%Y-%m-%d %H:%M"):label=CREATED, status.conditions[0].status:label=READY)'

if [[ -z "${target}" ]]; then
  echo
  echo "Nothing changed. To go back: scripts/rollback.sh REVISION"
  exit 0
fi

if [[ "${target}" == "${serving}" ]]; then
  echo "${target} already takes all the traffic; nothing to do."
  exit 0
fi

if ! gcloud run revisions describe "${target}" --project "${PROJECT_ID}" --region "${REGION}" >/dev/null 2>&1; then
  echo "No revision called ${target} (see the list above)." >&2
  exit 1
fi

if [[ "${confirm_flag}" != "--yes" ]]; then
  if [[ ! -t 0 ]]; then
    echo "Refusing to switch traffic without a terminal to confirm in (use --yes to skip the question)." >&2
    exit 1
  fi
  echo
  echo "This sends ALL traffic of ${SERVICE_NAME} (familyloop.net and famelo.net) from ${serving:-the current revision} to ${target}."
  read -r -p "Type the revision name to confirm: " typed
  if [[ "${typed}" != "${target}" ]]; then
    echo "Not confirmed; nothing changed." >&2
    exit 1
  fi
fi

gcloud_retry run services update-traffic "${SERVICE_NAME}" --project "${PROJECT_ID}" --region "${REGION}" --to-revisions "${target}=100"

echo "Checking the live domains..."
verify_live "${LIVE_CHECK_DOMAINS:-familyloop.net famelo.net}" "" || {
  echo "Traffic moved to ${target}, but a domain did not answer 200 yet; check it now." >&2
  exit 1
}
echo "Done: ${target} takes all traffic. To undo: scripts/rollback.sh ${serving:-NEWER_REVISION}"
