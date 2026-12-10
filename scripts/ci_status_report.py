"""After a CI workflow on main: one ntfy alert when it turns red, "resolved" on the next green run (owner 2026-12-08 p3).

Why: tests.yml was red on main for two pushes (2026-12-05/06, job cron-dispatcher) and nothing alerted; only GitHub's own mail.
Through scrapers/alert_state.reconcile, one key per workflow (`ci|<workflow>|`): the first red run alerts, a daily reminder while it
stays red, "resolved" on the first later run whose jobs all passed. A cancelled job (a newer push cancels the older run) says nothing
about the code: no reconcile, nothing opened or closed. If the alert state cannot be kept, the alert is sent directly.

The alert holds only the workflow file name, the red job names and the run URL. Always exits 0: a report never turns a run red.

Usage: python -m scripts.ci_status_report --workflow tests.yml --results "pytest=success,cron-dispatcher=failure,astro-check=success"
       [--run-url URL]
"""
from __future__ import annotations

import argparse
import re
import sys
from pathlib import Path
from typing import Callable

from scrapers.alert_state import reconcile
from scrapers.alerts import send_alert

OK = {"success", "skipped"}


def alert_key(workflow: str) -> str:
    return f"ci|{workflow}|"


def parse_results(text: str) -> dict[str, str]:
    """"job=result,job=result" -> {job: result}; names and results are reduced to safe slugs."""
    out = {}
    for part in text.split(","):
        if "=" in part:
            job, res = part.split("=", 1)
            out[re.sub(r"[^A-Za-z0-9_.-]", "", job.strip())] = re.sub(r"[^a-z_]", "", res.strip().lower())
    return out


def results_with_done_file(results: str, done_file: str) -> str:
    """Owner 2026-12-10 (alt 2), freshness-check: the marker exists -> the script ran to its end (checks, issues, ntfy), so a red job is
    its own verdict on the data (3 dec (3) A: red for a new finding), not a crash -> every job counts as success (no workflow alert; an
    open crash alert resolves). No marker -> the jobs' real results. No --done-file (tests.yml) -> unchanged."""
    if done_file and Path(done_file).is_file():
        return ",".join(f"{job}=success" for job in parse_results(results))
    return results


def decide(results: dict[str, str]) -> tuple[str, list[str]]:
    """('cancelled', []) when any job was cancelled (no verdict), ('red', [red jobs]) or ('green', [])."""
    if not results or any(r == "cancelled" for r in results.values()):
        return "cancelled", []
    red = sorted(j for j, r in results.items() if r not in OK)
    return ("red", red) if red else ("green", [])


def report(conn, workflow: str, results: dict[str, str], run_url: str = "", send: Callable[..., bool] = send_alert) -> str:
    verdict, red = decide(results)
    if verdict == "cancelled":
        print(f"[ci-report] {workflow}: a job was cancelled, nothing reported")
        return verdict
    key = alert_key(workflow)
    active = {key: f"{workflow} red on main: {', '.join(red)}" + (f" -- {run_url}" if run_url else "")} if red else {}
    title = f"[ci] {workflow} red on main"
    if reconcile(conn, key, active, title=title, priority="high", send=send) is None and red:
        send(active[key], title=title, priority="high")  # alert state unreachable: never lose the alert
    print(f"[ci-report] {workflow}: {verdict}" + (f" ({', '.join(red)})" if red else ""))
    return verdict


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--workflow", required=True)
    ap.add_argument("--results", required=True)
    ap.add_argument("--run-url", default="")
    ap.add_argument("--done-file", default="", help="freshness-check: the script's end-of-run marker (scripts/check_freshness.mark_done)")
    a = ap.parse_args(argv)
    a.results = results_with_done_file(a.results, a.done_file)
    try:
        from db.db import get_conn
        with get_conn() as conn:
            report(conn, re.sub(r"[^A-Za-z0-9_.-]", "", a.workflow), parse_results(a.results), a.run_url)
    except Exception as exc:  # noqa: BLE001 -- no database at all: still alert on red
        verdict, red = decide(parse_results(a.results))
        print(f"[ci-report] database unavailable ({exc.__class__.__name__}); direct alert on red", file=sys.stderr)
        if verdict == "red":
            send_alert(f"{a.workflow} red on main: {', '.join(red)} -- {a.run_url}", title=f"[ci] {a.workflow} red on main", priority="high")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
