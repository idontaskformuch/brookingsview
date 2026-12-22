"""QA build.holiday-season (owner 2026-11-14, .claude/specs/glasgow-christmas-2026.md): Glasgow's /christmas/ never shows a passed
day or event, every card has a source link, no day section is built without a card, and the same card has the same status pill on
every day.

built/ = the Glasgow /christmas/ page as built 2026-11-14 (first build of the day-by-day page; Mon 4 Jan was built with no card).
The same page checked as if it were 25 Dec is the passed-dates case. nosource/ = that page with one change: the source of the first
ScotRail card removed. fixed/ = the page as built 2026-11-14 after the owner's changes (no empty day). pill/ = fixed/ with one change:
the ScotRail "No trains" card on 1 Jan marked "Changed" instead of "Closed".
series/ = the page as built 2026-11-15 with Ticketmaster rows (owner 2026-11-15: same title and venue = one series card). dup/ = series/
with one change: the Òran Mór panto's real 2pm performance on 28 Dec as a card of its own ("2pm" instead of "12 noon and 2pm").
duplist/ = series/ with one change: the panto's season row listed twice.
checked/ = the page as built 2026-11-15 after Ticketmaster rows became feed rows ("Checked 2 November – 14 November 2026"). checkedtm/ =
checked/ with one change: the heading's end date 15 November 2026, what the build before the fix showed (owner 2026-11-15)."""
import os
import subprocess
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
FIX = ROOT / "tests" / "fixtures" / "qa_holiday_season_2026-11-14"
# strip/ = Glasgow /christmas/ as built 22 Dec 2026 19:13Z before the adventStrip fix: its day strip still began on 20 Dec.
STRIP = ROOT / "tests" / "fixtures" / "qa_holiday_season_2026-12-22" / "strip"


def run(dist: Path, *extra: str, **env: str) -> subprocess.CompletedProcess:
    return subprocess.run(["node", str(ROOT / "scripts" / "verify_holiday_season.mjs"), str(dist), *extra],
                          capture_output=True, text=True, encoding="utf-8", env={**os.environ, **env})


def test_the_fixed_page_passes_on_its_build_day():
    r = run(FIX / "fixed", "--today", "2026-11-14")
    assert r.returncode == 0, r.stderr


def test_the_first_build_fails_on_its_empty_day():
    r = run(FIX / "built", "--today", "2026-11-14")
    assert r.returncode == 1
    assert "/christmas/: the day 2027-01-04 has no card" in r.stderr
    assert "FAIL: 1 problem(s)" in r.stderr


def test_the_same_page_fails_once_its_days_have_passed():
    r = run(FIX / "built", "--today", "2026-12-25")
    assert r.returncode == 1
    assert "/christmas/: shows the passed day 2026-12-24" in r.stderr
    assert "/christmas/: shows an event that ended 2026-12-23" in r.stderr


def test_a_card_without_its_source_link_fails():
    r = run(FIX / "nosource", "--today", "2026-11-14")
    assert r.returncode == 1
    assert "an item without a source link" in r.stderr


PANTO = '"Òran Mór Christmas Panto: The Wonderful Wizard of Partick Cross" at Oran Mor'


def test_the_page_with_ticketmaster_series_passes():
    r = run(FIX / "series", "--today", "2026-11-15")
    assert r.returncode == 0, r.stderr


def test_a_performance_as_its_own_card_under_a_day_fails():
    r = run(FIX / "dup", "--today", "2026-11-15")
    assert r.returncode == 1
    assert f"/christmas/: {PANTO} is listed more than once in the day 2026-12-28" in r.stderr
    assert "FAIL: 1 problem(s)" in r.stderr


def test_a_series_twice_in_the_season_list_fails():
    r = run(FIX / "duplist", "--today", "2026-11-15")
    assert r.returncode == 1
    assert f"/christmas/: {PANTO} is listed more than once in the season list" in r.stderr
    assert "FAIL: 1 problem(s)" in r.stderr


def test_checked_ending_on_the_newest_read_row_passes():
    r = run(FIX / "checked", "--today", "2026-11-15")
    assert r.returncode == 0, r.stderr


def test_checked_ending_on_the_ticketmaster_build_day_fails():
    r = run(FIX / "checkedtm", "--today", "2026-11-15")
    assert r.returncode == 1
    assert '/christmas/: "Checked" ends 2026-11-15, the newest read row is 2026-11-14' in r.stderr
    assert "FAIL: 1 problem(s)" in r.stderr


def test_one_card_with_two_markings_fails():
    r = run(FIX / "pill", "--today", "2026-11-14")
    assert r.returncode == 1
    assert '"ScotRail · No trains" is marked "Closed" and "Changed" on different days' in r.stderr
    assert "FAIL: 1 problem(s)" in r.stderr


# closedline/ = fixed/ with one change: the 25 Dec section's three closure cards replaced by the closures line the page prints since
# 2026-11-21 (owner: a named day without events keeps its section with "St Enoch closed · No trains"; data, not an empty state;
# the line is the real 25 Dec line from the grid rows). closedgone/ = the same section with neither cards nor line.
def test_a_day_with_only_its_closures_line_passes():
    r = run(FIX / "closedline", "--today", "2026-11-14")
    assert r.returncode == 0, r.stderr


def test_a_day_with_neither_cards_nor_closures_line_fails():
    r = run(FIX / "closedgone", "--today", "2026-11-14")
    assert r.returncode == 1
    assert "/christmas/: the day 2026-12-25 has no card" in r.stderr


def test_a_strip_that_still_shows_passed_days_fails():
    """22 Dec 2026: every Glasgow deploy since 21 Dec was blocked by this."""
    r = run(STRIP, "--today", "2026-12-22")
    assert r.returncode == 1
    assert "/christmas/: shows the passed day 2026-12-20" in r.stderr and "/christmas/: shows the passed day 2026-12-21" in r.stderr
    assert "FAIL: 2 problem(s)" in r.stderr


def test_today_is_build_now_in_the_town_s_timezone():
    # 06:30Z on 21 Dec: still 20 Dec in Los Angeles, 21 Dec in London.
    assert run(STRIP, "--tz", "America/Los_Angeles", BUILD_NOW="2026-12-21T06:30:00Z").returncode == 0
    r = run(STRIP, "--tz", "Europe/London", BUILD_NOW="2026-12-21T06:30:00Z")
    assert r.returncode == 1 and "FAIL: 1 problem(s) on 1 season page(s), today 2026-12-21" in r.stderr


def test_verify_dist_runs_it_for_every_town():
    line = next(x for x in (ROOT / "scripts" / "verify_dist.sh").read_text(encoding="utf-8").splitlines() if "verify_holiday_season.mjs" in x)
    assert line.startswith("check holiday-season ") and '--tz "$town_tz"' in line
