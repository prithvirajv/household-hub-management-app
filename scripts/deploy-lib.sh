#!/usr/bin/env bash
# Helpers shared by deploy-cloud-run.sh and rollback.sh (sourced, never run on its own).

# Runs `gcloud ARGS...` and tries again, up to GCLOUD_RETRIES more times (default 2, 10s apart, GCLOUD_RETRY_SLEEP to change), but ONLY when the
# failure was a network problem (a timeout, a reset connection, a 503). A real error (a bad flag, a permission, a failed build) is returned at once.
# gcloud's own output is passed through as it arrives.
gcloud_retry() {
  local tries="${GCLOUD_RETRIES:-2}" attempt=0 status log
  log="$(mktemp)"
  while true; do
    # gcloud's own exit code, whether or not the caller set pipefail / errexit (the "|| true" list keeps errexit from ending the script before we look).
    status=0
    { gcloud "$@" 2>&1 | tee "${log}"; status="${PIPESTATUS[0]}"; } || true
    if [[ "${status}" -eq 0 ]]; then
      rm -f "${log}"
      return 0
    fi
    if [[ "${attempt}" -lt "${tries}" ]] && grep -Eqi 'ReadTimeout|ConnectTimeout|ConnectionError|Connection (reset|aborted|refused)|timed out|Temporarily unavailable|Service Unavailable|HTTP 503|503 Service' "${log}"; then
      attempt=$((attempt + 1))
      echo "gcloud hit a network problem; trying again (${attempt}/${tries}) in ${GCLOUD_RETRY_SLEEP:-10}s..." >&2
      sleep "${GCLOUD_RETRY_SLEEP:-10}"
      : > "${log}"
      continue
    fi
    rm -f "${log}"
    return "${status}"
  done
}

# After a deploy: every live domain must answer /readyz with 200 and, when an app.js version is given, serve an index.html that names it (so a domain
# that is up but still on the old version is caught). Tries up to LIVE_CHECK_TRIES times (default 6, LIVE_CHECK_SLEEP seconds apart, default 10) because
# a new revision takes a moment to take all traffic. Prints one line per domain; returns 1 if any domain never passed.
#   verify_live "familyloop.net famelo.net" "app.js?v=20261213-2"
verify_live() {
  local domains="$1" expected="${2:-}" tries="${LIVE_CHECK_TRIES:-6}" failed=0 domain attempt code page
  for domain in ${domains}; do
    attempt=0
    while true; do
      attempt=$((attempt + 1))
      code="$(curl -s -m 20 -o /dev/null -w '%{http_code}' "https://${domain}/readyz" 2>/dev/null || true)"
      page=""
      if [[ -n "${expected}" ]]; then
        page="$(curl -s -m 20 "https://${domain}/index.html" 2>/dev/null || true)"
      fi
      if [[ "${code}" == "200" && ( -z "${expected}" || "${page}" == *"${expected}"* ) ]]; then
        echo "  ok    ${domain}: /readyz 200${expected:+, serving ${expected}}"
        break
      fi
      if [[ "${attempt}" -ge "${tries}" ]]; then
        echo "  FAIL  ${domain}: /readyz ${code:-no answer}${expected:+, ${expected} $([[ "${page}" == *"${expected}"* ]] && echo found || echo 'not served')}" >&2
        failed=1
        break
      fi
      sleep "${LIVE_CHECK_SLEEP:-10}"
    done
  done
  return "${failed}"
}
