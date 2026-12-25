"""After a scrape run's build checks: the alert (SPEC Fas 5 steg 2b) and the per-run measurement (steg 2d). Owner 3 dec (6).

Reads the outcome line scripts/build_verify.sh wrote to the outcome file and

  * 2b: when the checks were red on both builds (outcome red-twice, or red-twice-deployed: a closure morning that deployed
    anyway, owner 25 Dec 2026), sends ONE alert via ALERT_WEBHOOK naming the workflow, the town, the
    red checks and the link to the run. Through scrapers/alert_state.reconcile, one key per town + workflow, so the same fault alerts once,
    then once a day while it lasts, and "resolved" on the first later run whose checks are green (green or green-after-rebuild). A run that
    did not build or whose build itself failed says nothing about the checks: no reconcile, nothing opened or closed. If the alert state
    cannot be kept (no database, read-only), the alert is sent directly so it is never lost.
  * 2d: appends one "kind":"run" line to the same file (uploaded as the run's verify-outcome-<town>-<run_id> artifact): run time from the
    job's start (RUN_T0, epoch seconds set by the workflow's first step), whether it built, the check outcome and the job status. The
    measurement week counts minutes per run and green-after-rebuild from these lines.

The alert text holds only the town, the workflow file name, the branch, check names (slugs) and the run URL: no secrets, no page text.
Always exits 0: a report must never turn a run red or green.

Usage: python -m scripts.verify_run_report --town broomfield_co --workflow broomfield-scrape --outcome-file F --built true|false
       [--job-status success]
"""
from __future__ import annotations

import argparse
import json
import os
import re
import sys
import time
from datetime import datetime, timezone
from pathlib import Path
from typing import Callable

from scrapers.alert_state import reconcile
from scrapers.alerts import send_alert

GREEN = {"green", "green-after-rebuild"}
RED = {"red-twice", "red-twice-deployed"}


def alert_key(town: str, workflow: str) -> str:
    return f"build-verify|{town}|{workflow}"


def _slug(text: str) -> str:
    return re.sub(r"[^A-Za-z0-9 ._/-]", "", text or "").strip()


def run_url(env: dict) -> str:
    repo, run = env.get("GITHUB_REPOSITORY"), env.get("GITHUB_RUN_ID")
    server = env.get("GITHUB_SERVER_URL") or "https://github.com"
    return f"{server}/{repo}/actions/runs/{run}" if repo and run else "(no run URL: not run in GitHub Actions)"


def last_outcome(path: Path, town: str) -> dict | None:
    """The last build_verify line for `town` (not a "kind":"run" line), or None when the run did not reach the checks."""
    if not path.exists():
        return None
    found = None
    for raw in path.read_text(encoding="utf-8").splitlines():
        try:
            line = json.loads(raw)
        except ValueError:
            continue
        if line.get("town") == town and "kind" not in line:
            found = line
    return found


def message(town: str, workflow: str, failed: str, ref: str, url: str, deployed: bool = False) -> str:
    """One line (alert_state's "resolved" message repeats the first line of the last one)."""
    what = "deployed anyway, the fault is not in the school closures" if deployed else "no deploy, the previous version stays live"
    return (f"{town}: build checks red on two builds in a row in {_slug(workflow)} (branch {_slug(ref) or '?'}); {what}. "
            f"Red checks: {_slug(failed) or 'unknown'}. Run: {url}")


def active_for(outcome: dict | None, town: str, workflow: str, ref: str, url: str) -> dict[str, str] | None:
    """{key: message} when red twice, {} when green (closes an open alert), None when the checks did not decide (no reconcile)."""
    if outcome is None:
        return None
    if outcome.get("outcome") in RED:
        return {alert_key(town, workflow): message(town, workflow, outcome.get("failed", ""), ref, url, outcome["outcome"] == "red-twice-deployed")}
    if outcome.get("outcome") in GREEN:
        return {}
    return None  # build-failed / build-failed-on-rebuild: the checks never ran on a whole build


def alert(conn_factory: Callable, town: str, workflow: str, active: dict[str, str], send: Callable[..., bool] = send_alert) -> str:
    """Returns what happened: 'state' (reconcile ran) or 'direct' (state unavailable, red alert sent directly) or 'none'."""
    title = f"[{town}] build checks red twice -- {_slug(workflow)}"
    try:
        with conn_factory() as conn:
            if reconcile(conn, alert_key(town, workflow), active, title=title, priority="high", send=send) is not None:
                return "state"
    except Exception as exc:  # noqa: BLE001 -- no database: fall through to the direct alert
        print(f"[verify_run_report] database unavailable ({exc.__class__.__name__})", file=sys.stderr)
    if active:
        send(next(iter(active.values())), title=title, priority="high")
        return "direct"
    return "none"


def run_line(town: str, workflow: str, env: dict, built: bool, outcome: dict | None, job_status: str, now: float) -> dict:
    t0 = env.get("RUN_T0", "")
    return {"kind": "run", "town": town, "workflow": workflow, "run_id": env.get("GITHUB_RUN_ID", "local"),
            "ref": env.get("GITHUB_REF_NAME", ""), "utc": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
            "seconds": int(now - int(t0)) if t0.isdigit() else None, "built": built,
            "outcome": (outcome or {}).get("outcome", "not-built" if not built else "no-outcome"),
            "verify_seconds": (outcome or {}).get("seconds"), "job_status": job_status}


def main(argv: list[str] | None = None, env: dict | None = None, conn_factory: Callable | None = None,
         send: Callable[..., bool] = send_alert) -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--town", required=True)
    ap.add_argument("--workflow", required=True, help="the workflow file name without .yml, e.g. broomfield-scrape")
    ap.add_argument("--outcome-file", required=True, type=Path)
    ap.add_argument("--built", default="false", help="'true' when the build step ran (steps.changed.outputs.changed)")
    ap.add_argument("--job-status", default="")
    args = ap.parse_args(argv)
    env = os.environ if env is None else env
    built = args.built == "true"
    outcome = last_outcome(args.outcome_file, args.town) if built else None
    try:
        active = active_for(outcome, args.town, args.workflow, env.get("GITHUB_REF_NAME", ""), run_url(env))
        if active is not None:
            if conn_factory is None:
                from db.db import get_conn as conn_factory
            print(f"[verify_run_report] alert: {alert(conn_factory, args.town, args.workflow, active, send)}"
                  f" ({'red twice' if active else 'green'})")
    except Exception as exc:  # noqa: BLE001 -- never fail the run over its report
        print(f"[verify_run_report] alert step failed ({exc.__class__.__name__})", file=sys.stderr)
    line = run_line(args.town, args.workflow, env, built, outcome, args.job_status, time.time())
    try:
        args.outcome_file.parent.mkdir(parents=True, exist_ok=True)
        with args.outcome_file.open("a", encoding="utf-8") as fh:
            fh.write(json.dumps(line) + "\n")
    except OSError as exc:
        print(f"[verify_run_report] could not write the run line ({exc})", file=sys.stderr)
    print("verify-run " + " ".join(f"{k}={v}" for k, v in line.items() if k != "kind"))
    summary = env.get("GITHUB_STEP_SUMMARY")
    if summary:
        with open(summary, "a", encoding="utf-8") as fh:
            fh.write(f"- run: {line['seconds']} s, built={built}, checks={line['outcome']}\n")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
