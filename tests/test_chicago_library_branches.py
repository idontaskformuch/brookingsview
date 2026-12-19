"""scrapers/chicago_library_branches.py (Chicago C3 facilities: CPL branches + usual hours, x8fc-8rcq; closures from vsdy-d8k7).

Fixture: one row per distinct service_hours text, verbatim from the 17 Dec read (.claude/evidence/chicago-c0/cpl-locations.json, rule 15),
only Socrata's :@computed_region_* fields dropped: Albany Park, Altgeld, Austin, Bucktown-Wicker Park (two spaces in "Sun.,  1-5"),
Galewood-Mont Clare (closed), Harold Washtington Library Center (the source's own spelling), Water Works (no ";" before "Fri.").
Closures: the 18 "Library Closures" rows of the 19 Dec read, verbatim (.claude/evidence/chicago-c3/cpl-closures-2026-12-19.json).
Edge cases change ONE field of a real row (named in the test)."""
import copy
import json
from datetime import date, time
from pathlib import Path

import pytest

from scrapers import chicago_library_branches as b

ROWS = json.loads(Path("tests/fixtures/chicago_library_branches/x8fc-8rcq_2026-12-17.json").read_text(encoding="utf-8"))
BY = {r["branch_"]: r for r in ROWS}
CLOSURES = json.loads(Path("tests/fixtures/chicago_library_branches/cpl-closures_2026-12-19.json").read_text(encoding="utf-8"))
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
    # The source's "Washtington" is corrected; the display name is the owner's (19 Dec).
    hw = places["Harold Washington Library Center"]
    assert (hw["name"], hw["slug"], hw["source_branch"]) == (
        "Harold Washington Library Center", "cpl-harold-washington-library-center", "Harold Washtington Library Center")
    assert all(p["website"].startswith("https://www.chipublib.org/locations/") for p in places.values())


def test_all_locations_closures_go_to_every_branch_with_a_week():
    places = b.branch_places(ROWS)
    ex, problems = b.closure_exceptions(CLOSURES, places)
    assert problems == []
    with_week = {p["slug"] for p in places if p["hours"].week}  # Galewood-Mont Clare (closed until further notice) gets none
    assert "cpl-galewood-mont-clare" not in with_week
    assert len(ex) == 18 * len(with_week)
    xmas = [e for e in ex if e["date"] == date(2026, 12, 25)]
    assert {e["slug"] for e in xmas} == with_week
    assert xmas[0]["reason"] == "All CPL Locations Closed Friday, December 25"
    assert xmas[0]["source_url"] == "https://chipublib.bibliocommons.com/events/6900d76c831f063d005414a5"


def test_a_branch_named_closure_and_a_partial_day_and_an_unknown_place():
    places = b.branch_places(ROWS)
    named = copy.deepcopy(CLOSURES[0]); named["location_name"] = "Harold Washington Library Center"   # only location_name changed
    partial = copy.deepcopy(CLOSURES[0]); partial["end"] = "2026-12-25T12:00:00.000"                 # only end changed
    other = copy.deepcopy(CLOSURES[0]); other["location_name"] = "Some Other Library"                 # only location_name changed
    cancelled = copy.deepcopy(CLOSURES[0]); cancelled["cancelled"] = True                             # only cancelled changed
    ex, problems = b.closure_exceptions([named, partial, other, cancelled], places)
    assert [e["slug"] for e in ex] == ["cpl-harold-washington-library-center"]
    assert len(problems) == 2 and "not a whole day" in problems[0] and "Some Other Library" in problems[1]


class FakeCursor:
    def __init__(self, db):
        self.db, self.rowcount, self._res = db, 0, []

    def execute(self, sql, params=()):
        s = " ".join(sql.split())
        self.db.log.append(s)
        if s.startswith("SELECT id, slug FROM places"):
            self._res = [(pid, slug) for slug, pid in self.db.places.items()]
        elif s.startswith("INSERT INTO places"):
            pid = len(self.db.places) + 1
            cols = s[s.index("(") + 1:s.index(")")].split(", ")
            row = dict(zip(cols, params))
            self.db.places[row["slug"]] = pid
            self.db.verified[pid] = row["verified_date"]
            self._res = [(pid,)]
        elif s.startswith("UPDATE places"):
            if "verified_date = %s" in s:
                self.db.verified[params[-1]] = params[-2]
        elif s.startswith("SELECT day_of_week"):
            self._res = [(d, time.fromisoformat(o), time.fromisoformat(c)) for d, o, c in self.db.hours.get(params[0], set())]
        elif s.startswith("DELETE FROM place_hours WHERE"):
            self.db.hours[params[0]] = set()
        elif s.startswith("INSERT INTO place_hours "):
            self.db.hours.setdefault(params[0], set()).add((params[1], params[2], params[3]))
        elif s.startswith("SELECT id, place_id, date, reason, source_url FROM place_hours_exceptions"):
            self._res = [(i, *e) for i, e in enumerate(self.db.exceptions)]
        elif s.startswith("DELETE FROM place_hours_exceptions"):
            self.db.exceptions = [e for i, e in enumerate(self.db.exceptions) if i not in params[0]]
        elif s.startswith("INSERT INTO place_hours_exceptions"):
            self.db.exceptions.append(params)

    def fetchall(self):
        return self._res

    def fetchone(self):
        return self._res[0]


class FakeDb:
    def __init__(self):
        self.places, self.verified, self.hours, self.exceptions, self.log = {}, {}, {}, [], []

    def cursor(self):
        return FakeCursor(self)


def test_apply_writes_then_reverifies_without_rewriting_and_keeps_a_broken_week():
    places = b.branch_places(ROWS)
    ex, _ = b.closure_exceptions(CLOSURES, places)
    db = FakeDb()
    s1 = b.apply(db, places, ex, date(2026, 12, 19))
    assert s1["places inserted"] == len(ROWS) and s1["weeks written"] == len(ROWS) - 1  # Galewood: text only, no week
    assert s1["exceptions written"] == len(ex)
    ap = db.places["cpl-albany-park"]
    assert db.hours[ap] == {(d, o, c) for d, (o, c) in MON_WED_10_6.items()}
    # Next day, same source: no week rewritten, every branch re-verified (the 45-day staleness never hides them).
    db.log.clear()
    s2 = b.apply(db, places, ex, date(2026, 12, 20))
    assert s2["weeks unchanged"] == len(ROWS) - 1 and "weeks written" not in s2
    assert (s2["exceptions written"], s2["exceptions removed"], s2["exceptions unchanged"]) == (0, 0, len(ex))
    assert set(db.verified.values()) == {date(2026, 12, 20)}
    # Albany Park's service_hours with a caveat appended (unparseable): rows on file kept, verified_date not moved.
    broken = copy.deepcopy(ROWS)
    next(r for r in broken if r["branch_"] == "Albany Park")["service_hours"] += " (summer)"
    s3 = b.apply(db, b.branch_places(broken), None, date(2026, 12, 21))
    assert s3["unparseable, rows kept"] == 1 and db.verified[ap] == date(2026, 12, 20)
    assert db.hours[ap] == {(d, o, c) for d, (o, c) in MON_WED_10_6.items()}
    assert len(db.exceptions) == len(ex)  # a failed closure read (None) leaves the exceptions on file
    # A closure gone from the source (Christmas row dropped): its exceptions go, nothing else is touched.
    ex2, _ = b.closure_exceptions(CLOSURES[1:], places)
    s4 = b.apply(db, places, ex2, date(2026, 12, 21))
    assert s4["exceptions removed"] == len(ex) - len(ex2) and s4["exceptions written"] == 0
    assert all(e[1] != date(2026, 12, 25) for e in db.exceptions)
