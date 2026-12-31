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
           "glasgow-deploy.yml": "glasgow", "chicago-deploy.yml": "chicago_il"}


def _run(tmp_path, verify_reds: int, build_fails: int = 0):
    """verify is red for its first `verify_reds` calls; build fails for its first `build_fails` calls."""
    vc, bc = tmp_path / "v", tmp_path / "b"
    vc.write_text("0"); bc.write_text("0")
    fake_v = tmp_path / "v.sh"
    # like verify_dist.sh, a red round names its red checks in $VERIFY_FAILED_FILE
    fake_v.write_text(f'n=$(cat "{vc.as_posix()}"); n=$((n+1)); echo $n > "{vc.as_posix()}"; [ $n -gt {verify_reds} ] && exit 0; '
                      'echo "page-css nav-links" > "$VERIFY_FAILED_FILE"; exit 1\n')
    fake_b = tmp_path / "b.sh"
    fake_b.write_text(f'n=$(cat "{bc.as_posix()}"); n=$((n+1)); echo $n > "{bc.as_posix()}"; [ $n -gt {build_fails} ]\n')
    out = tmp_path / "outcome.jsonl"
    env = dict(os.environ, BUILD_CMD=f"bash {fake_b.as_posix()}", VERIFY_CMD=f"bash {fake_v.as_posix()}",
               VERIFY_OUTCOME_FILE=out.as_posix(), GITHUB_STEP_SUMMARY=(tmp_path / "summary").as_posix())
    r = subprocess.run([BASH, SCRIPT.as_posix(), "moreno_valley_ca"], env=env, capture_output=True, text=True)
    lines = [json.loads(l) for l in out.read_text().splitlines()] if out.exists() else []
    _run.lines = lines  # the whole outcome line, for the tests of "failed" / "first_red" / "seconds"
    return r.returncode, int(bc.read_text()), int(vc.read_text()), [l["outcome"] for l in lines], r.stdout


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


@pytest.mark.skipif(BASH is None, reason="bash not available")
def test_outcome_line_names_the_red_checks_and_the_time(tmp_path):
    """Owner 3 dec (6), 2b + 2d: the alert names the check that fell, the measurement week counts flakes and seconds."""
    red, flake = tmp_path / "red", tmp_path / "flake"
    red.mkdir(); flake.mkdir()
    _run(red, 5)
    line = _run.lines[0]
    assert (line["failed"], line["first_red"]) == ("page-css nav-links", "page-css nav-links")
    assert isinstance(line["seconds"], int) and line["seconds"] >= 0
    _run(flake, 1)
    line = _run.lines[0]
    assert (line["outcome"], line["failed"], line["first_red"]) == ("green-after-rebuild", "", "page-css nav-links")


@pytest.mark.skipif(BASH is None, reason="bash not available")
def test_a_red_verifier_that_names_nothing_is_unknown_not_empty(tmp_path):
    fake_v = tmp_path / "v.sh"
    fake_v.write_text("exit 1\n")
    out = tmp_path / "o.jsonl"
    env = dict(os.environ, BUILD_CMD="true", VERIFY_CMD=f"bash {fake_v.as_posix()}", VERIFY_OUTCOME_FILE=out.as_posix())
    subprocess.run([BASH, SCRIPT.as_posix(), "broomfield_co"], env=env, capture_output=True, text=True)
    assert json.loads(out.read_text())["failed"] == "unknown"


# SPEC Fas 5 2a (Broomfield, owner 3 dec (6)) and 2e (the other towns, owner 10 dec): the scrape path builds through build_verify.sh.
SCRAPES = {"broomfield-scrape.yml": "broomfield_co", "scrape.yml": "brookings_sd", "moval-scrape.yml": "moreno_valley_ca",
           "glasgow-scrape.yml": "glasgow", "manchester-scrape.yml": "greater_manchester"}


@pytest.mark.parametrize("wf,town", SCRAPES.items())
def test_scrape_builds_through_build_verify_before_its_deploy(wf, town):
    """Red twice = the build step fails, so the deploy (implicit success()) never runs."""
    text = (ROOT / ".github" / "workflows" / wf).read_text(encoding="utf-8")
    i_build = text.index(f"run: bash ../scripts/build_verify.sh {town}")
    i_deploy = text.index("run: bash ../scripts/wrangler_deploy_retry.sh")
    assert i_build < i_deploy
    assert "npx astro build" not in text
    assert "VERIFY_OUTCOME_FILE:" in text and f"name: verify-outcome-{town}-${{{{ github.run_id }}}}" in text
    deploy_step = text[text.rindex("- name:", 0, i_deploy):i_deploy]
    assert "always()" not in deploy_step and "continue-on-error" not in deploy_step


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
    for name in ("verify_no_empty_messages", "verify_holiday_season", "verify_content_first", "verify_weather_page", "verify_page_css",
                 "verify_no_internal_notes", "verify_no_manual_cwa_beacon", "verify_election_pages", "verify_town_games", "verify_sportmonks_town", "verify_sports_hub", "verify_council_lookup", "verify_local_images",
                 "verify_stub_redirects", "verify_open_late_page", "verify_nav_links", "verify_internal_links", "verify_today_page",
                 "verify_hours_schema_fresh", "verify_this_week_days", "verify_description_days", "verify_description_venue",
                 "verify_no_schedule_time", "verify_sitemap_noindex_disjoint"):
        assert f"{name}.mjs" in text, name


def _clock_run(tmp_path, caller_build_now=None):
    """The build and the checks record the BUILD_NOW they see; verify is red once, so there are two build attempts."""
    seen = tmp_path / "seen"
    fake_b = tmp_path / "b.sh"
    fake_b.write_text(f'echo "build $BUILD_NOW" >> "{seen.as_posix()}"\n')
    flag = tmp_path / "red-once"
    fake_v = tmp_path / "v.sh"
    fake_v.write_text(f'echo "verify $BUILD_NOW" >> "{seen.as_posix()}"; [ -f "{flag.as_posix()}" ] && exit 0; '
                      f'touch "{flag.as_posix()}"; echo "page-css" > "$VERIFY_FAILED_FILE"; exit 1\n')
    env = dict(os.environ, BUILD_CMD=f"bash {fake_b.as_posix()}", VERIFY_CMD=f"bash {fake_v.as_posix()}")
    env.pop("BUILD_NOW", None)
    if caller_build_now:
        env["BUILD_NOW"] = caller_build_now
    r = subprocess.run([BASH, SCRIPT.as_posix(), "glasgow"], env=env, capture_output=True, text=True)
    return r.returncode, seen.read_text().splitlines()


@pytest.mark.skipif(BASH is None, reason="bash not available")
def test_each_build_attempt_pins_one_clock_that_its_checks_also_see(tmp_path):
    # A6 step 1 (owner 12 Dec 2026): the per-build read cache needs one "now" per build.
    rc, seen = _clock_run(tmp_path)
    assert rc == 0 and len(seen) == 4
    first = seen[0].split(" ", 1)[1]
    assert first.endswith("Z") and len(first) == len("2026-12-12T23:30:00Z")
    assert seen[1] == f"verify {first}"                      # the checks see the build's clock
    assert seen[3] == f"verify {seen[2].split(' ', 1)[1]}"   # the rebuild pins its own clock, its checks see it


@pytest.mark.skipif(BASH is None, reason="bash not available")
def test_a_build_now_set_by_the_caller_is_kept(tmp_path):
    rc, seen = _clock_run(tmp_path, "2026-12-12T23:30:00Z")
    assert rc == 0
    assert seen == ["build 2026-12-12T23:30:00Z", "verify 2026-12-12T23:30:00Z"] * 2
