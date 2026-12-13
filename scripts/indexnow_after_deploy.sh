#!/usr/bin/env bash
# IndexNow ping after a deploy (A6 step 2c, owner 13 Dec): the last step of every deploying workflow, off the deploy's critical path.
# scripts/wrangler_deploy_retry.sh records a successful deploy's time in $RUNNER_TEMP/indexnow-deployed-<env>; this waits only what is
# left of INDEXNOW_DELAY (default 20 s, so the edge serves the new HTML before crawlers are told) and pings the URLs that
# `indexnow prepare` found changed. No record = no successful deploy in this job = nothing to ping. Always exits 0.
# Usage (repo root or anywhere): bash scripts/indexnow_after_deploy.sh <wrangler env>
# INDEXNOW_MARK_DIR, INDEXNOW_CMD (default "python -m scripts.indexnow") and INDEXNOW_SLEEP_CMD (default "sleep") exist for the test.
set -u
env="${1:-}"
mark="${INDEXNOW_MARK_DIR:-${RUNNER_TEMP:-${TMPDIR:-/tmp}}}/indexnow-deployed-$env"
if [ -z "$env" ] || [ ! -f "$mark" ]; then
  echo "indexnow: no successful deploy recorded for '${env}' in this job; nothing to ping"
  exit 0
fi
delay="${INDEXNOW_DELAY:-20}"
at="$(cat "$mark" 2>/dev/null)"
case "$at" in ''|*[!0-9]*) left="$delay" ;; *) left=$((at + delay - $(date +%s))) ;; esac
[ "$left" -gt "$delay" ] && left="$delay"
if [ "$left" -gt 0 ]; then
  echo "indexnow: waiting ${left}s more (${delay}s after the deploy)"
  ${INDEXNOW_SLEEP_CMD:-sleep} "$left"
fi
cd "$(dirname "$0")/.." || exit 0
# shellcheck disable=SC2086
${INDEXNOW_CMD:-python -m scripts.indexnow} ping --env "$env" --dist site/dist || echo "indexnow ping failed (ignored)" >&2
rm -f "$mark"
exit 0
