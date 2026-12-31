"""scripts/deploy_alert.py: a failed deploying run opens one issue per site, the next green deploy closes it (owner 31 Dec 2026)."""
import re
from pathlib import Path

import pytest

import scripts.deploy_alert as da
from qa.report import REGISTRY, plan_actions
from tests.test_side_deploys import DEPLOYING, TOWN_OF_ENV, WORKFLOWS

RUN = "https://github.com/x/actions/runs/52870266261"  # chicago-deploy, 31 Dec 2026 00:25 UTC: the build failed with Neon's 507


def _plan(found, issues, town="chicago_il"):
    return plan_actions(found, issues, 1, {town}, lambda c: c == da.CHECK_ID)


def test_one_issue_per_fault_closed_by_the_next_green_deploy():
    red = da.findings_of("chicago_il", "chicago-deploy", "failure", False, RUN)
    [made] = _plan(red, [])
    assert made["op"] == "create" and RUN in made["body"] and "Nothing was deployed" in made["body"]
    issue = {"number": 1, "body": made["body"], "comments": []}
    assert _plan(red, [issue]) == []  # still failing: said once
    assert _plan(da.findings_of("chicago_il", "chicago-scrape", "failure", False), [issue]) == []  # another workflow, the same site
    assert [a["op"] for a in _plan(da.findings_of("chicago_il", "chicago-deploy", "success", True), [issue])] == ["close"]
    assert _plan(da.findings_of("glasgow", "glasgow-deploy", "success", True), [issue], "glasgow") == []  # another site's green deploy


def test_a_canceled_run_and_a_green_one_without_a_deploy_say_nothing():
    assert da.findings_of("chicago_il", "chicago-deploy", "cancelled", False) is None
    assert da.findings_of("brookings_sd", "scrape", "success", False) is None
    assert "deployed" in da.findings_of("glasgow", "glasgow-deploy", "failure", True)[0]["message"]


def test_the_report_never_turns_a_run_red(monkeypatch, tmp_path):
    seen = []
    monkeypatch.setenv("RUNNER_TEMP", str(tmp_path))
    monkeypatch.setattr(da, "report", lambda found, **_k: seen.append(found) or 1 / 0)
    args = ["--town", "chicago_il", "--env", "chicago", "--workflow", "chicago-deploy", "--job-status"]
    assert da.main([*args, "success"]) == 0 and seen == []
    (tmp_path / "deployed-chicago").write_text("1")
    assert da.main([*args, "success"]) == 0 and seen == [[]]
    assert da.main([*args, "failure"]) == 0 and len(seen[1]) == 1


@pytest.mark.parametrize("wf", DEPLOYING)
def test_it_is_the_last_step_of_every_deploying_job(wf):
    text = (WORKFLOWS / wf).read_text(encoding="utf-8")
    env = re.search(r"wrangler_deploy_retry\.sh --env (\S+)", text)[1]
    job = next(j for j in re.split(r"\n(?=  [a-z][\w-]*:\n)", text) if "wrangler_deploy_retry.sh" in j)
    assert "    permissions:\n      contents: read\n      issues: write\n" in job
    last = job[job.rindex("\n      - "):]
    assert "if: always() && github.ref == 'refs/heads/main'" in last and "GITHUB_TOKEN: ${{ secrets.GITHUB_TOKEN }}" in last
    assert (f"python -m scripts.deploy_alert --town {TOWN_OF_ENV[env]} --env {env} --workflow {wf.removesuffix('.yml')} "
            '--job-status "${{ job.status }}"') in " ".join(last.split())
    assert REGISTRY[da.CHECK_ID]["severity"] == "hard"


def test_the_deploy_is_recorded_for_it():
    assert 'date +%s > "${RUNNER_TEMP:-${TMPDIR:-/tmp}}/deployed-$indexnow_env"' in (Path(da.__file__).parent / "wrangler_deploy_retry.sh").read_text(encoding="utf-8")
