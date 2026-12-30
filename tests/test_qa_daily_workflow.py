"""QA ci.qa-daily-time-and-links (30 Dec 2026, issue #41). Plain text: the battery's Python has no PyYAML."""
import re
from pathlib import Path

WF = (Path(__file__).resolve().parent.parent / ".github" / "workflows" / "qa-daily.yml").read_text(encoding="utf-8")


def job(name: str) -> str:
    return re.search(rf"^  {name}:\n(.*?)(?=^  [a-z-]+:\n|\Z)", WF, re.M | re.S).group(1)


def test_both_sweep_jobs_have_45_minutes():
    # 29 Dec 06:00Z and 15:14Z, 30 Dec 06:00Z: "sweep (chicago_il)" cut off after 25 min, the whole run "cancelled"
    assert "timeout-minutes: 45" in job("sweep") and "timeout-minutes: 45" in job("sweep-chicago")


def test_chicago_is_a_job_of_its_own_with_the_same_steps():
    assert "chicago_il" not in job("sweep") and "town: [chicago_il]" in job("sweep-chicago")
    assert "steps: &sweep-steps" in job("sweep") and "steps: *sweep-steps" in job("sweep-chicago")
    assert "needs: guard" in job("sweep-chicago")  # not of the other towns, nor they of it


def test_a_second_run_the_same_day_reads_no_outside_links():
    assert 'if [ "$earlier" -gt 0 ]' in job("guard") and 'echo "links=off"' in job("guard")
    assert 'LINKS="${{ needs.guard.outputs.links || inputs.links }}"' in job("sweep")


def test_the_times_are_shown_also_when_a_sweep_was_cut_off():
    assert "needs: [guard, sweep, sweep-chicago]" in job("times") and "if: always()" in job("times")
    assert "GITHUB_STEP_SUMMARY" in job("times")
