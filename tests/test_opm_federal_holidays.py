"""scripts/opm_federal_holidays.py against a verbatim slice of OPM's federal holidays page as read 2026-12-10 through
scrapers.polite_fetch (tests/fixtures/opm/federal-holidays-2026-12-10.html: the 2026, 2027 and 2028 tables and their notes)."""
from pathlib import Path

from scripts.opm_federal_holidays import parse

PAGE = (Path(__file__).parent / "fixtures" / "opm" / "federal-holidays-2026-12-10.html").read_text(encoding="utf-8")
ROWS = parse(PAGE)
BY = {(r["date"], r["title"]): r for r in ROWS}


def test_eleven_holidays_a_year():
    for year in (2026, 2027, 2028):
        assert sum(1 for r in ROWS if r["scheduleYear"] == year) == 11


def test_saturday_new_year_in_next_years_table_is_the_year_before():
    # The 2028 table lists "Friday, December 31 *" for New Year's Day: January 1, 2028 is a Saturday.
    row = BY[("2027-12-31", "New Year’s Day")]
    assert row["scheduleYear"] == 2028
    assert row["notes"] == "Observed day (the holiday falls on a weekend)"


def test_in_lieu_marker_differs_by_year():
    # 2026: "Friday, July 03 **" is the in-lieu note; "Monday, February 16 *" is only the name note.
    assert BY[("2026-07-03", "Independence Day")]["notes"] == "Observed day (the holiday falls on a weekend)"
    assert BY[("2026-02-16", "Washington’s Birthday")]["notes"] == ""
    # 2028: "Friday, November 10 *" is the in-lieu note there.
    assert BY[("2028-11-10", "Veterans Day")]["notes"] == "Observed day (the holiday falls on a weekend)"


def test_plain_dates():
    assert ("2026-12-25", "Christmas Day") in BY
    assert BY[("2026-12-25", "Christmas Day")]["notes"] == ""
    assert ("2027-06-18", "Juneteenth National Independence Day") in BY


def test_committed_json_holds_the_parsed_rows():
    import json
    data = json.loads((Path(__file__).parent.parent / "site/src/config/holiday-pages/us/federal-holidays.json").read_text(encoding="utf-8"))
    committed = {(e["date"], e["title"], e["notes"]) for e in data["events"]}
    for r in ROWS:
        assert (r["date"], r["title"], r["notes"]) in committed
