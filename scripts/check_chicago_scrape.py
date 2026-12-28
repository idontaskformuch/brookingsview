"""14:00 UTC: is the day's 12:17 UTC chicago-scrape finished and green? (owner 28 Dec 2026)

Why: GitHub's own schedule had not started the run of 28 Dec at 19:28 UTC, seven hours late, and nothing said so. The Cloudflare cron Worker starts it
now (cron-dispatcher/src/schedule.ts) and starts this check at 14:00 (.github/workflows/chicago-scrape-check.yml). Not done = one issue through
qa/report.py and a red run; the next clean check closes the issue.

Usage:
    python -m scripts.check_chicago_scrape
"""
from __future__ import annotations

import os
import sys
from datetime import datetime, timezone

import requests

from qa.report import report

WORKFLOW = "chicago-scrape.yml"
CHECK_ID = "ops.chicago-scrape-late"
FROM_UTC_HOUR = 12  # a run created from 12:00 UTC on is the day's 12:17 run, or one started by hand in its place


def problem(runs: list[dict], now: datetime) -> str | None:
    """What is wrong with the day's run, or None when one from 12:00 UTC on is finished and green. Pure."""
    since = now.replace(hour=FROM_UTC_HOUR, minute=0, second=0, microsecond=0)
    today = [r for r in runs if datetime.fromisoformat(r["created_at"].replace("Z", "+00:00")) >= since]
    if any(r.get("conclusion") == "success" for r in today):
        return None
    if not today:
        return f"no run has started since {since:%H:%M} UTC"
    newest = max(today, key=lambda r: r["created_at"])
    state = newest.get("conclusion") or f"not finished ({newest.get('status')})"
    return f"the run started {newest['created_at'][11:16]} UTC is {state}: {newest.get('html_url', '')}".strip()


def main() -> int:
    token, repo = os.environ.get("GITHUB_TOKEN"), os.environ.get("GITHUB_REPOSITORY")
    if not (token and repo):
        print("GITHUB_TOKEN/GITHUB_REPOSITORY missing", file=sys.stderr)
        return 2
    r = requests.get(f"https://api.github.com/repos/{repo}/actions/workflows/{WORKFLOW}/runs", params={"per_page": 20}, timeout=30,
                     headers={"Authorization": f"Bearer {token}", "Accept": "application/vnd.github+json"})
    r.raise_for_status()
    now = datetime.now(timezone.utc)
    wrong = problem(r.json().get("workflow_runs", []), now)
    print(f"  [chicago-scrape] {wrong or 'ok, finished and green'}")
    findings = [{"check": CHECK_ID, "town": "chicago_il", "pattern": WORKFLOW, "path": f"/{WORKFLOW}",
                 "message": f"{WORKFLOW} was not done at {now:%H:%M} UTC on {now:%Y-%m-%d}: {wrong}. Chicago keeps yesterday's rows until a run is green."}] if wrong else []
    run = os.environ.get("GITHUB_RUN_ID")
    try:  # always called, so a clean check closes the issue
        report(findings, report_only=False, scope_towns={"chicago_il"}, clean_to_close=1, run_url=f"https://github.com/{repo}/actions/runs/{run}" if run else "",
               scope_checks=lambda c: c == CHECK_ID)
    except Exception as exc:  # pragma: no cover -- the red run must not depend on the issue API
        print(f"  [chicago-scrape] issue reporting failed: {exc}", file=sys.stderr)
    return 1 if wrong else 0


if __name__ == "__main__":
    raise SystemExit(main())
