"""scripts/build_verify.sh (owner 2026-12-03 (2), point 6): build + build checks, ONE rebuild on red, deploy only if the second round
is green, outcome logged. scripts/verify_dist.sh holds every check the four deploy workflows used to run as separate steps."""
import json
import os
import shutil
import subprocess
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parent.parent
SCRIPT = ROOT / "scripts" / "build_verify.sh"
BASH = shutil.which("bash")
DEPLOYS = {"deploy.yml": "brookings_sd", "moval-deploy.yml": "moreno_valley_ca", "broomfield-deploy.yml": "broomfield_co",
           "glasgow-deploy.yml": "glasgow"}


def _run(tmp_path, verify_reds: int, build_fails: int = 0):
    """verify is red for its first `verify_reds` calls; build fails for its first `build_fails` calls."""
    vc, bc = tmp_path / "v", tmp_path / "b"
    vc.write_text("0"); bc.write_text("0")
    fake_v = tmp_path / "v.sh"
    fake_v.write_text(f'n=$(cat "{vc.as_posix()}"); n=$((n+1)); echo $n > "{vc.as_posix()}"; [ $n -gt {verify_reds} ]\n')
    fake_b = tmp_path / "b.sh"
    fake_b.write_text(f'n=$(cat "{bc.as_posix()}"); n=$((n+1)); echo $n > "{bc.as_posix()}"; [ $n -gt {build_fails} ]\n')
    out = tmp_path / "outcome.jsonl"
    env = dict(os.environ, BUILD_CMD=f"bash {fake_b.as_posix()}", VERIFY_CMD=f"bash {fake_v.as_posix()}",
               VERIFY_OUTCOME_FILE=out.as_posix(), GITHUB_STEP_SUMMARY=(tmp_path / "summary").as_posix())
    r = subprocess.run([BASH, SCRIPT.as_posix(), "moreno_valley_ca"], env=env, capture_output=True, text=True)
    outcomes = [json.loads(l)["outcome"] for l in out.read_text().splitlines()] if out.exists() else []
    return r.returncode, int(bc.read_text()), int(vc.read_text()), outcomes, r.stdout


@pytest.mark.skipif(BASH is None, reason="bash not available")
def test_green_first_time_builds_once(tmp_path):
    assert _run(tmp_path, 0)[:4] == (0, 1, 1, ["green"])


@pytest.mark.skipif(BASH is None, reason="bash not available")
def test_red_then_green_rebuilds_once_and_is_logged_as_a_flake(tmp_path):
    rc, builds, verifies, outcomes, out = _run(tmp_path, 1)
    assert (rc, builds, verifies, outcomes) == (0, 2, 2, ["green-after-rebuild"])
    assert "verify green after rebuild" in out


@pytest.mark.skipif(BASH is None, reason="bash not available")
def test_red_twice_stops_the_deploy(tmp_path):
    rc, builds, verifies, outcomes, out = _run(tmp_path, 5)
    assert (rc, builds, verifies, outcomes) == (1, 2, 2, ["red-twice"])
    assert "::error" in out


@pytest.mark.skipif(BASH is None, reason="bash not available")
def test_a_failed_build_is_not_verified(tmp_path):
    rc, builds, verifies, outcomes, _ = _run(tmp_path, 0, build_fails=1)
    assert (rc, builds, verifies, outcomes) == (1, 1, 0, ["build-failed"])


@pytest.mark.parametrize("wf,town", DEPLOYS.items())
def test_each_deploy_runs_build_verify_before_deploying_and_keeps_the_outcome(wf, town):
    text = (ROOT / ".github" / "workflows" / wf).read_text(encoding="utf-8")
    i_build = text.index(f"run: bash ../scripts/build_verify.sh {town}")
    i_deploy = text.index("run: bash ../scripts/wrangler_deploy_retry.sh")
    assert i_build < i_deploy
    assert "VERIFY_OUTCOME_FILE:" in text and "verify-outcome-" in text
    assert "node scripts/verify_" not in text  # the checks live in scripts/verify_dist.sh now


def test_verify_dist_runs_every_check_the_workflows_ran_plus_disjoint():
    text = (ROOT / "scripts" / "verify_dist.sh").read_text(encoding="utf-8")
    for name in ("verify_no_empty_messages", "verify_holiday_season", "verify_content_first", "verify_page_css",
                 "verify_no_internal_notes", "verify_election_pages", "verify_town_games", "verify_local_images",
                 "verify_stub_redirects", "verify_nav_links", "verify_internal_links", "verify_today_page",
                 "verify_hours_schema_fresh", "verify_this_week_days", "verify_description_days", "verify_description_venue",
                 "verify_no_schedule_time", "verify_sitemap_noindex_disjoint"):
        assert f"{name}.mjs" in text, name
