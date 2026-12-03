#!/usr/bin/env bash
# Build + every build check, with ONE rebuild on red (owner 2026-12-03 (2), point 6; SPEC Fas 5 "falskt rött").
# The build reads the live database while scrapers may be writing, so one build can contradict itself and a check goes red with nothing
# really wrong. A red check therefore triggers one new build and the same checks again; the deploy (the workflow's next step) runs only
# if this script exits 0. A real fault is red twice and stops the deploy as before.
# The outcome is logged: a line in the run summary, an annotation, and one JSON line in $VERIFY_OUTCOME_FILE (uploaded as an artifact):
#   green | green-after-rebuild | red-twice | build-failed | build-failed-on-rebuild
# Run from site/. Usage: bash ../scripts/build_verify.sh <town_id>
# BUILD_CMD (default: bash ../scripts/build_retry.sh, which itself retries a transient DB/network error once) and VERIFY_CMD
# (default: bash ../scripts/verify_dist.sh <town> dist) exist for the test.
set -u
town="$1"
build="${BUILD_CMD:-bash ../scripts/build_retry.sh}"
verify="${VERIFY_CMD:-bash ../scripts/verify_dist.sh $town dist}"

log_outcome() {
  local line="verify-outcome town=$town outcome=$1"
  echo "$line"
  if [ -n "${GITHUB_STEP_SUMMARY:-}" ]; then echo "- $line" >> "$GITHUB_STEP_SUMMARY"; fi
  if [ -n "${VERIFY_OUTCOME_FILE:-}" ]; then
    printf '{"town":"%s","outcome":"%s","utc":"%s","run_id":"%s"}\n' "$town" "$1" "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "${GITHUB_RUN_ID:-local}" >> "$VERIFY_OUTCOME_FILE"
  fi
}

# shellcheck disable=SC2086
if ! $build; then log_outcome build-failed; exit 1; fi
# shellcheck disable=SC2086
if $verify; then log_outcome green; exit 0; fi

echo "::warning title=verify red, rebuilding once::$town: a build check was red; building again and re-running the checks once"
# shellcheck disable=SC2086
if ! $build; then log_outcome build-failed-on-rebuild; exit 1; fi
# shellcheck disable=SC2086
if $verify; then
  echo "::warning title=verify green after rebuild::$town: red on the first build, green on the second (counted as a flake)"
  log_outcome green-after-rebuild
  exit 0
fi
echo "::error title=verify red twice::$town: a build check was red on two builds in a row; no deploy"
log_outcome red-twice
exit 1
