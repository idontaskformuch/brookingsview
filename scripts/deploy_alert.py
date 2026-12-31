"""The last step of every workflow that deploys a site: a run that fails opens one issue per site (owner 31 Dec 2026).

Why: chicago-deploy of 31 Dec 00:25 UTC failed in the build itself (the database's answer was too large) and nothing said so: verify_run_report
speaks only of the checks after a build, and qa-daily sees a site that stays up with old pages. Any failed step counts, whatever it is.

One open issue per site through qa/report.py (GitHub mails it), whichever workflow failed; while it is open, later failures say nothing more. The
next green run that deployed the same site closes it: scripts/wrangler_deploy_retry.sh records its deploy in $RUNNER_TEMP/deployed-<env>, so a
green run that had nothing to deploy closes nothing. A canceled run (a newer push took over) says nothing. Always exits 0: a report never turns a
run red or green. A run that ends before Python and the repository are there cannot say anything here.

Usage: python -m scripts.deploy_alert --town chicago_il --env chicago --workflow chicago-deploy --job-status "${{ job.status }}"
"""
from __future__ import annotations

import argparse
import os
import sys
from pathlib import Path

from qa.report import report

CHECK_ID = "ops.deploy-failed"


def findings_of(town: str, workflow: str, status: str, deployed: bool, run_url: str = "") -> list[dict] | None:
    """What to report: a finding for a failed run, [] (closes the issue) for a green one that deployed, None = nothing to say. Pure."""
    if status == "failure":
        after = "The new pages were deployed, a later step failed." if deployed else "Nothing was deployed: the site stays up with the pages of its last deploy."
        return [{"check": CHECK_ID, "town": town, "pattern": "deploy", "url": run_url, "message": f"{workflow} failed. {after}"}]
    return [] if status == "success" and deployed else None


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__)
    for name in ("--town", "--env", "--workflow", "--job-status"):
        ap.add_argument(name, required=True)
    a = ap.parse_args(argv)
    try:
        repo, run = os.environ.get("GITHUB_REPOSITORY", ""), os.environ.get("GITHUB_RUN_ID", "")
        found = findings_of(a.town, a.workflow, a.job_status, (Path(os.environ.get("RUNNER_TEMP", ".")) / f"deployed-{a.env}").exists(),
                            f"https://github.com/{repo}/actions/runs/{run}" if run else "")
        if found is None:
            print(f"  [deploy-alert] {a.workflow}: {a.job_status}, nothing to report")
        else:
            report(found, report_only=False, scope_towns={a.town}, clean_to_close=1, scope_checks=lambda c: c == CHECK_ID)
    except Exception as exc:  # noqa: BLE001 -- see the docstring
        print(f"::warning title=Deploy alert::{type(exc).__name__}: {exc}", file=sys.stderr)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
