"""A6 step 2c (owner 13 Dec): the IndexNow pause and ping are off the deploy's critical path. scripts/wrangler_deploy_retry.sh only
records a successful deploy's time; the workflow's LAST step (scripts/indexnow_after_deploy.sh) waits what is left of the 20 s,
pings, and can never fail the job. Before: the deploy step itself slept 20 s and pinged, so purge and the content check waited."""
import os
import re
import shutil
import subprocess
import time
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parent.parent
DEPLOY = ROOT / "scripts" / "wrangler_deploy_retry.sh"
AFTER = ROOT / "scripts" / "indexnow_after_deploy.sh"
BASH = shutil.which("bash")
CSS_FIX = ROOT / "tests" / "fixtures" / "qa_page_css_2026-11-25"
WF_DIR = ROOT / ".github" / "workflows"
needs_bash = pytest.mark.skipif(BASH is None, reason="bash not available")


def _stub(tmp_path: Path, name: str, body: str) -> str:
    f = tmp_path / name
    f.write_text(body + "\n")
    return f"bash {f.as_posix()}"


@needs_bash
def test_deploy_step_records_the_deploy_and_does_not_wait_or_ping(tmp_path):
    site = tmp_path / "site"
    shutil.copytree(CSS_FIX / "after", site / "dist")  # a build whose pages all carry CSS
    marks = tmp_path / "marks"
    marks.mkdir()
    # env "x" is no IndexNow site: `prepare` fails at once and is ignored, as before; nothing is fetched.
    env = dict(os.environ, DEPLOY_RETRY_PAUSE="0", INDEXNOW_DELAY="60", INDEXNOW_MARK_DIR=marks.as_posix(), DEPLOY_CMD="true")
    t0 = time.monotonic()
    r = subprocess.run([BASH, DEPLOY.as_posix(), "--env", "x"], env=env, capture_output=True, text=True, cwd=site)
    assert r.returncode == 0, r.stderr
    assert time.monotonic() - t0 < 30, "the deploy step still waits INDEXNOW_DELAY"
    at = int((marks / "indexnow-deployed-x").read_text())
    assert abs(at - time.time()) < 60
    assert not re.search(r"^\s*indexnow ping", DEPLOY.read_text(encoding="utf-8"), re.M)


@needs_bash
def test_failed_deploy_records_nothing(tmp_path):
    site = tmp_path / "site"
    shutil.copytree(CSS_FIX / "after", site / "dist")
    marks = tmp_path / "marks"
    marks.mkdir()
    env = dict(os.environ, DEPLOY_RETRY_PAUSE="0", INDEXNOW_MARK_DIR=marks.as_posix(),
               DEPLOY_CMD=_stub(tmp_path, "fail.sh", 'echo "Authentication error [code: 10000]"; exit 1'))
    r = subprocess.run([BASH, DEPLOY.as_posix(), "--env", "x"], env=env, capture_output=True, text=True, cwd=site)
    assert r.returncode == 1
    assert list(marks.iterdir()) == []


def _after(tmp_path: Path, mark_at: int | None, ping_body: str = 'echo "$@" >> "$PING_LOG"'):
    marks = tmp_path / "marks"
    marks.mkdir(exist_ok=True)
    if mark_at is not None:
        (marks / "indexnow-deployed-x").write_text(f"{mark_at}\n")
    pings, sleeps = tmp_path / "pings", tmp_path / "sleeps"
    env = dict(os.environ, INDEXNOW_DELAY="20", INDEXNOW_MARK_DIR=marks.as_posix(), PING_LOG=pings.as_posix(),
               SLEEP_LOG=sleeps.as_posix(), INDEXNOW_CMD=_stub(tmp_path, "ping.sh", ping_body),
               INDEXNOW_SLEEP_CMD=_stub(tmp_path, "sleep.sh", 'echo "$1" >> "$SLEEP_LOG"'))
    r = subprocess.run([BASH, AFTER.as_posix(), "x"], env=env, capture_output=True, text=True)
    read = lambda p: p.read_text().split() if p.exists() else []  # noqa: E731
    return r, read(pings), read(sleeps), (marks / "indexnow-deployed-x").exists()


@needs_bash
def test_no_recorded_deploy_means_no_ping(tmp_path):
    r, pings, sleeps, _ = _after(tmp_path, None)
    assert (r.returncode, pings, sleeps) == (0, [], [])


@needs_bash
def test_just_deployed_waits_the_rest_of_the_20_s_then_pings(tmp_path):
    r, pings, sleeps, left = _after(tmp_path, int(time.time()))
    assert r.returncode == 0
    assert len(sleeps) == 1 and 15 <= int(sleeps[0]) <= 20
    assert pings == ["ping", "--env", "x", "--dist", "site/dist"]
    assert not left, "the record is used once"


@needs_bash
def test_deployed_long_enough_ago_pings_without_waiting(tmp_path):
    r, pings, sleeps, _ = _after(tmp_path, int(time.time()) - 100)
    assert (r.returncode, sleeps) == (0, [])
    assert pings[:1] == ["ping"]


@needs_bash
def test_a_failing_ping_never_fails_the_step(tmp_path):
    r, *_ = _after(tmp_path, int(time.time()) - 100, ping_body="exit 3")
    assert r.returncode == 0
    assert "ignored" in r.stderr


def _deploying_workflows() -> list[Path]:
    return sorted(p for p in WF_DIR.glob("*.yml") if "wrangler_deploy_retry.sh" in p.read_text(encoding="utf-8"))


def test_number_of_deploying_workflows():
    # 18 since Chicago C2 (chicago-deploy.yml, 2026-12-17), 19 since Manchester M2 (manchester-deploy.yml, 2026-12-20), 20 since manchester-scrape.yml (31 Dec 2026).
    # A new one must get the ping step too (and this number).
    assert len(_deploying_workflows()) == 20


@pytest.mark.parametrize("wf", _deploying_workflows(), ids=lambda p: p.name)
def test_ping_is_the_last_step_of_the_deploying_job_and_cannot_fail_it(wf):
    lines = wf.read_text(encoding="utf-8").splitlines()
    dep = next(i for i, l in enumerate(lines) if "wrangler_deploy_retry.sh --env" in l)
    env = re.search(r"--env (\w+)", lines[dep])[1]
    job_end = next((i for i in range(dep + 1, len(lines)) if re.match(r"^  [\w-]+:\s*$|^\S", lines[i])), len(lines))
    steps = [i for i in range(dep, job_end) if re.match(r"^      - ", lines[i])]
    assert steps, f"{wf.name}: nothing after the deploy step"
    # only the deploy alert, which reports how the whole job went, stands after it (owner 31 Dec 2026, tests/test_deploy_alert.py)
    assert "scripts.deploy_alert" in "\n".join(lines[steps[-1]:job_end])
    last = "\n".join(lines[steps[-2]:steps[-1]])
    assert f"run: bash scripts/indexnow_after_deploy.sh {env}" in last, f"{wf.name}: the ping is not the last step before the alert"
    assert re.search(r"^\s+continue-on-error: true$", last, re.M)
    cond = re.search(r"^\s+if:\s*(.*)$", last, re.M)[1]
    assert "success()" not in cond and "!cancelled()" in cond  # a later red check must not lose the ping of a live deploy
