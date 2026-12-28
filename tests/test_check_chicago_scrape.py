"""The real runs of chicago-scrape on 28 Dec 2026 (gh run list): 06:31 UTC (GitHub's late 00:17) and 18:50 UTC (started by hand)."""
from datetime import datetime, timezone

from scripts.check_chicago_scrape import problem

NIGHT = {"created_at": "2026-12-28T06:31:09Z", "status": "completed", "conclusion": "success", "html_url": "https://github.com/x/runs/52240040464"}
HAND = {"created_at": "2026-12-28T18:50:49Z", "status": "completed", "conclusion": "success", "html_url": "https://github.com/x/runs/52362163759"}


def at(hour):
    return datetime(2026, 12, 28, hour, 0, tzinfo=timezone.utc)


def test_28_december_at_14_no_run_had_started_and_the_night_run_does_not_count():
    assert problem([NIGHT], at(14)) == "no run has started since 12:00 UTC"


def test_a_green_run_in_the_afternoon_is_fine():
    assert problem([NIGHT, HAND], at(19)) is None


def test_a_red_or_unfinished_run_is_named():
    # the real run with only its conclusion (and status) changed
    assert "failure" in problem([{**HAND, "conclusion": "failure"}], at(19))
    assert "not finished (in_progress)" in problem([{**HAND, "status": "in_progress", "conclusion": None}], at(19))
