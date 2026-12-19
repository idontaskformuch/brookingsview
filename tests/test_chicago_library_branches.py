"""scrapers/chicago_library_branches.py (Chicago C3 facilities: CPL branches + usual hours, x8fc-8rcq). Dry run only, no DB write.

Fixture: one row per distinct service_hours text, verbatim from the 17 Dec read (.claude/evidence/chicago-c0/cpl-locations.json, rule 15),
only Socrata's :@computed_region_* fields dropped: Albany Park, Altgeld, Austin, Bucktown-Wicker Park (two spaces in "Sun.,  1-5"),
Galewood-Mont Clare (closed), Harold Washtington Library Center (the source's own spelling), Water Works (no ";" before "Fri.").
Edge cases change ONE field of a real row (named in the test)."""
import json
from pathlib import Path

import pytest

from scrapers import chicago_library_branches as b

ROWS = json.loads(Path("tests/fixtures/chicago_library_branches/x8fc-8rcq_2026-12-17.json").read_text(encoding="utf-8"))
BY = {r["branch_"]: r for r in ROWS}
MON_WED_10_6 = {1: ("10:00", "18:00"), 2: ("12:00", "20:00"), 3: ("10:00", "18:00"), 4: ("12:00", "20:00"),
                5: ("09:00", "17:00"), 6: ("09:00", "17:00"), 0: ("13:00", "17:00")}
MON_WED_NOON_8 = {1: ("12:00", "20:00"), 2: ("10:00", "18:00"), 3: ("12:00", "20:00"), 4: ("10:00", "18:00"),
                  5: ("09:00", "17:00"), 6: ("09:00", "17:00"), 0: ("13:00", "17:00")}


def week(branch: str):
    return b.parse_service_hours(BY[branch]["service_hours"])


def test_the_two_common_weeks():
    assert week("Albany Park").week == MON_WED_10_6
    for name in ("Altgeld", "Austin", "Bucktown-Wicker Park"):  # Tue./Tues., two spaces
        assert week(name).week == MON_WED_NOON_8, name


def test_day_range_and_missing_semicolon():
    assert week("Harold Washtington Library Center").week == {
        **{d: ("09:00", "20:00") for d in (1, 2, 3, 4)}, 5: ("09:00", "17:00"), 6: ("09:00", "17:00"), 0: ("13:00", "17:00")}
    assert week("Water Works").week == {
        **{d: ("10:00", "18:00") for d in (1, 2, 3, 4)}, 5: ("09:00", "17:00"), 6: ("09:00", "17:00"), 0: ("13:00", "17:00")}


def test_closed_until_further_notice_is_closed_not_a_week():
    h = week("Galewood-Mont Clare")
    assert h.closed_indefinitely and h.week is None and h.reason is None


@pytest.mark.parametrize("changed, why", [
    ("Mon. & Wed., 10-6; Tues. & Thurs., Noon-8; Fri. & Sat., 9-5", "missing sun"),            # Sun. group dropped
    ("Mon. & Wed., 10-6; Tues. & Thurs., Noon-8; Fri. & Sat., 7-5; Sun., 1-5", "opening hour '7'"),  # 9 -> 7
    ("Mon. & Wed., 10-6; Wed. & Thurs., Noon-8; Fri. & Sat., 9-5; Sun., 1-5", "wed given twice"),    # Tues. -> Wed.
    ("Mon. & Wed., 10-6; Tues. & Thurs., Noon-8; Fri. & Sat., 9-5; Sun., 1-5 (summer)", "group"),    # a caveat appended
])
def test_anything_else_is_unparseable_never_guessed(changed, why):
    """Albany Park's service_hours with the one change shown per case."""
    h = b.parse_service_hours(changed)
    assert h.week is None and not h.closed_indefinitely and why in h.reason


def test_places_area_link_and_name():
    places = {p["branch"]: p for p in b.branch_places(ROWS)}
    ap = places["Albany Park"]
    assert (ap["name"], ap["slug"], ap["category"]) == ("Albany Park Branch, Chicago Public Library", "cpl-albany-park", "library")
    # The point decides, not the name: 3401 W. Foster Ave. is on Foster's north side, in North Park (C-7 mapping).
    assert ap["area_name"] == "North Park" and ap["website"] == "https://www.chipublib.org/locations/3/"
    assert ap["address"] == "3401 W. Foster Ave., Chicago, IL 60625"
    assert places["Water Works"]["area_name"] == "Near North Side"
    assert places["Harold Washtington Library Center"]["name"] == "Harold Washtington Library Center, Chicago Public Library"
    assert all(p["website"].startswith("https://www.chipublib.org/locations/") for p in places.values())
