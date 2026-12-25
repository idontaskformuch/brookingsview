#!/usr/bin/env bash
# Build + every build check, with ONE rebuild on red (owner 2026-12-03 (2), point 6; SPEC Fas 5 "falskt rött").
# The build reads the live database while scrapers may be writing, so one build can contradict itself and a check goes red with nothing
# really wrong. A red check therefore triggers one new build and the same checks again; the deploy (the workflow's next step) runs only
# if this script exits 0. A real fault is red twice and stops the deploy as before.
# The outcome is logged: a line in the run summary, an annotation, and one JSON line in $VERIFY_OUTCOME_FILE (uploaded as an artifact):
#   green | green-after-rebuild | red-twice | red-twice-deployed | build-failed | build-failed-on-rebuild
# plus "seconds" (time spent here, builds + checks), "failed" (the checks red on the LAST verify round, space-separated) and "first_red"
# (the checks red on the first round when a rebuild followed) (owner 3 dec (6), 2b + 2d). scripts/verify_run_report.py reads the line for the alert and the per-run measurement.
# DEPLOY_UNLESS_FAULT (owner 25 Dec 2026, only the two closure mornings set it): a command that gets the last verify output as a file and
# exits 0 when the red checks are about something else than what the run is for. Then red twice still exits 0 (the deploy runs) with the
# outcome red-twice-deployed, which alerts like red-twice. Unset = red twice always stops the deploy.
# Run from site/. Usage: bash ../scripts/build_verify.sh <town_id>
# BUILD_CMD (default: bash ../scripts/build_retry.sh, which itself retries a transient DB/network error once) and VERIFY_CMD
# (default: bash ../scripts/verify_dist.sh <town> dist) exist for the test.
set -u
town="$1"
build="${BUILD_CMD:-bash ../scripts/build_retry.sh}"
verify="${VERIFY_CMD:-bash ../scripts/verify_dist.sh $town dist}"
t0=$(date +%s)
failed_file="$(mktemp)"
verify_out="$(mktemp)"  # everything the last verify round printed (DEPLOY_UNLESS_FAULT reads it)
export VERIFY_FAILED_FILE="$failed_file"  # verify_dist.sh writes the names of its red checks here
# Ticketmaster's per-query reach (site/src/lib/ticketmaster.ts writes one JSON line per query; verify_dist.sh reads it). Outside dist/,
# emptied before every build so a rebuild does not count the first build's queries (multi-authority A1, 2026-12-11).
export TM_HORIZON_FILE="$(mktemp)"
failed=""
first_red=""  # the checks red on the first round when a rebuild followed (which check flaked, for the 2d count)
# One clock per build (multi-authority A6 step 1, owner 12 Dec 2026): BUILD_NOW is pinned at the start of each build attempt, so every
# page, every cached read (lib/query-cache.ts) and the checks after it mean the same instant. A rebuild gets a fresh instant, as before.
# A BUILD_NOW set by the caller (a pinned diff) is kept.
caller_build_now="${BUILD_NOW:-}"
pin_clock() {
  export BUILD_NOW="${caller_build_now:-$(date -u +%Y-%m-%dT%H:%M:%SZ)}"
  echo "build clock: BUILD_NOW=$BUILD_NOW"
}

log_outcome() {
  local line="verify-outcome town=$town outcome=$1"
  echo "$line"
  if [ -n "${GITHUB_STEP_SUMMARY:-}" ]; then echo "- $line${failed:+ (red: $failed)}" >> "$GITHUB_STEP_SUMMARY"; fi
  if [ -n "${VERIFY_OUTCOME_FILE:-}" ]; then
    printf '{"town":"%s","outcome":"%s","utc":"%s","run_id":"%s","seconds":%d,"failed":"%s","first_red":"%s"}\n' "$town" "$1" \
      "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "${GITHUB_RUN_ID:-local}" "$(( $(date +%s) - t0 ))" "$failed" "$first_red" >> "$VERIFY_OUTCOME_FILE"
  fi
  rm -f "$failed_file" "$TM_HORIZON_FILE" "$verify_out"
}

run_verify() {  # sets $failed to the red checks of this round ("" when green; "unknown" if the verifier named none)
  : > "$failed_file"
  # shellcheck disable=SC2086
  $verify 2>&1 | tee "$verify_out"
  if [ "${PIPESTATUS[0]}" -eq 0 ]; then failed=""; return 0; fi
  failed="$(tr -cd 'a-z0-9 -' < "$failed_file")"  # check names are slugs; nothing else reaches the JSON line or the alert
  failed="${failed:-unknown}"
  return 1
}

# shellcheck disable=SC2086
if ! { pin_clock; : > "$TM_HORIZON_FILE"; $build; }; then log_outcome build-failed; exit 1; fi
if run_verify; then log_outcome green; exit 0; fi

first_red="$failed"
echo "::warning title=verify red, rebuilding once::$town: a build check was red ($failed); building again and re-running the checks once"
# shellcheck disable=SC2086
if ! { pin_clock; : > "$TM_HORIZON_FILE"; $build; }; then log_outcome build-failed-on-rebuild; exit 1; fi
if run_verify; then
  echo "::warning title=verify green after rebuild::$town: red on the first build, green on the second (counted as a flake)"
  log_outcome green-after-rebuild
  exit 0
fi
if [ -n "${DEPLOY_UNLESS_FAULT:-}" ] && $DEPLOY_UNLESS_FAULT "$verify_out"; then
  echo "::warning title=verify red twice, deploying anyway::$town: a build check was red on two builds in a row ($failed), not about what this run is for; the deploy goes ahead"
  log_outcome red-twice-deployed
  exit 0
fi
echo "::error title=verify red twice::$town: a build check was red on two builds in a row ($failed); no deploy"
log_outcome red-twice
exit 1
