"""scrapers/chicago_library_events.py (Chicago C3, CPL events from the City Data Portal, vsdy-d8k7). Dry run only: the source is paused.

Fixture: 8 rows verbatim from the dry run's reply read 2026-12-18 (rule 15), only Socrata's :@computed_region_* fields dropped: the three
"Creating Better Resumes" at West Englewood (6b0f3d42821b6e002c0d82a5, 6b21ac3412cb5700450efbf5/-f6), "Holiday Ornament Painting" at
Oriole Park (6b0f0568821b6e002c0d70bd), two "Stitch Your Stash" without a location or point (6a860184d4b10d0030079e2a/-2b, online), the
cancelled "Zumba Go Chair Fitness" at North Austin (693b1ab67ed7c62f00aa04eb) and "All CPL Locations Closed Friday, December 25"
(6900d76c831f063d005414a5, event_types "Library Closures").
"""
import json
from datetime import date
from pathlib import Path

import pytest

from scrapers import chicago_library_events as cpl
from scrapers.event_sources import EVENT_SOURCE_KINDS
from scrapers.events_gone import plan_gone

FIX = Path("tests/fixtures/chicago_library_events/cpl_events_2026-12-18.json")
TZ = "America/Chicago"


@pytest.fixture(scope="module")
def blob() -> dict:
    return json.loads(FIX.read_text(encoding="utf-8"))


@pytest.fixture(scope="module")
def records(blob) -> dict[str, dict]:
    rows = cpl.parse_cpl_events("chicago_public_library", json.dumps(blob).encode(), TZ)
    return {r["title"]: r for r in rows}


def test_kind_is_registered_and_config_entry_is_paused():
    kind = EVENT_SOURCE_KINDS["cpl_portal_events"]
    assert kind.parse is cpl.parse_cpl_events and kind.listed_from is cpl.listed_from
    cfg = json.loads(Path("configs/chicago_il.json").read_text(encoding="utf-8"))
    src = next(s for s in cfg["data_sources"]["events"]["sources"] if s["name"] == "chicago_public_library")
    assert src["paused"], "enabling the CPL source needs the owner's own yes"
    assert src["url"] == "https://data.cityofchicago.org/resource/vsdy-d8k7.json", "portal, never chipublib.org (bot challenge)"


def test_closures_and_cancelled_rows_are_left_out(records):
    assert set(records) == {"Creating Better Resumes", "Holiday Ornament Painting", "Stitch Your Stash"}


def test_same_title_same_branch_is_one_record_with_every_date(records):
    r = records["Creating Better Resumes"]
    assert r["venue"] == "West Englewood"
    assert r["starts_at"] == "2026-12-18T13:00:00-06:00" and r["ends_at"] == "2026-12-18T14:00:00-06:00"
    assert r["url"] == "https://chipublib.bibliocommons.com/events/6b0f3d42821b6e002c0d82a5"
    d = r["raw_data"]
    assert d["grouped"] == 3 and d["date_range"] == {"first": "2026-12-18", "last": "2027-01-11"}
    assert d["event_ids"] == ["6b0f3d42821b6e002c0d82a5", "6b21ac3412cb5700450efbf5", "6b21ac3412cb5700450efbf6"]
    assert d["uid"] == "cpl:creating-better-resumes@west-englewood"
    assert (d["area"], d["citywide"]) == ("west-englewood", False)
    assert d["attribution"] == "Chicago Public Library, via the City of Chicago Data Portal"


def test_single_event_gets_its_branch_area(records):
    d = records["Holiday Ornament Painting"]["raw_data"]
    assert "grouped" not in d and (d["area"], d["area_name"]) == ("norwood-park", "Norwood Park")
    assert d["lat"] == 41.978137 and d["lon"] == -87.813665


def test_no_point_is_city_wide_never_a_guess(records):
    r = records["Stitch Your Stash"]
    assert r["venue"] is None and r["raw_data"]["citywide"] is True and r["raw_data"]["area"] is None
    assert r["raw_data"]["uid"] == "cpl:stitch-your-stash@no-place" and r["raw_data"]["grouped"] == 2


def test_a_row_flagged_cancelled_on_a_later_run_is_removed(blob):
    # The one changed field: "Holiday Ornament Painting" (6b0f0568821b6e002c0d70bd) gets cancelled true.
    before = cpl.parse_cpl_events("chicago_public_library", json.dumps(blob).encode(), TZ)
    later = {**blob, "rows": [{**r, "cancelled": True} if r["event_id"] == "6b0f0568821b6e002c0d70bd" else r for r in blob["rows"]]}
    raw = json.dumps(later).encode()
    after = cpl.parse_cpl_events("chicago_public_library", raw, TZ)
    stored = [{"id": i, "content_hash": r["content_hash"], "title": r["title"], "starts_at": r["starts_at"], "ends_at": r["ends_at"],
               "raw_data": r["raw_data"]} for i, r in enumerate(before, 1)]
    assert cpl.listed_from(raw) == date(2026, 12, 18)
    plan = plan_gone("chicago_public_library", stored, {r["content_hash"] for r in after}, cpl.listed_from(raw), TZ)
    assert plan.removed_titles == ["Holiday Ornament Painting"] and not plan.warnings


class _Got:
    def __init__(self, rows, cut=False):
        self.status, self.cut, self.body, self.url = 200, cut, json.dumps(rows).encode(), "u"


class _Fetcher:
    """Answers pages of the fixture's rows; a page of more than `cap` rows comes back cut at the size cap."""

    def __init__(self, rows, cap):
        self.rows, self.cap, self.calls = rows, cap, []

    def get(self, url, params=None):
        off, lim = int(params["$offset"]), int(params["$limit"])
        self.calls.append((off, lim))
        return _Got(self.rows[off:off + lim], cut=lim > self.cap)


def test_pages_are_read_whole_and_a_cut_page_is_asked_again_smaller(blob, monkeypatch):
    rows = blob["rows"]
    f = _Fetcher(rows, cap=200)
    monkeypatch.setattr("scrapers.event_sources._fetcher", lambda *_: f)
    raw = cpl.fetch_cpl_events({"name": "chicago_public_library", "url": "u"}, {}, today=date(2026, 12, 18))
    assert json.loads(raw)["rows"] == rows
    assert f.calls == [(0, 400), (0, 200)]


def test_a_page_still_cut_at_the_smallest_size_fails_the_run(blob, monkeypatch):
    f = _Fetcher(blob["rows"], cap=0)
    monkeypatch.setattr("scrapers.event_sources._fetcher", lambda *_: f)
    with pytest.raises(RuntimeError, match="size cap"):
        cpl.fetch_cpl_events({"name": "chicago_public_library", "url": "u"}, {}, today=date(2026, 12, 18))


# --- Owner 19 Dec: grouping rule + "gone from source" guards on CPL rows ---------------------------------------------------------------
# Second fixture, rows verbatim from the reply read 2026-12-18 (rule 15, :@computed_region_* dropped): both "A Stitch in Time Crochet Club
# / Club de Tejer" rows (6a99be22be148200298c4298/-99) and the first two "A Stitch in Time Crochet Club | Club de Tejer" (6b0f3f47bc2a
# 23003352632c/-2d), all Back of the Yards, plus the first row of 10 other titles with a point (Seed Library: Seeds Available ...
# Holiday Ornament Painting).
GROUPING = Path("tests/fixtures/chicago_library_events/cpl_grouping_2026-12-18.json")


@pytest.fixture(scope="module")
def grouping() -> dict:
    return json.loads(GROUPING.read_text(encoding="utf-8"))


def _parse(blob: dict) -> list[dict]:
    return cpl.parse_cpl_events("chicago_public_library", json.dumps(blob).encode(), TZ)


def _stored(records: list[dict]) -> list[dict]:
    return [{"id": i, "content_hash": r["content_hash"], "title": r["title"], "starts_at": r["starts_at"], "ends_at": r["ends_at"],
             "raw_data": r["raw_data"]} for i, r in enumerate(records, 1)]


def test_one_identity_is_one_record(grouping):
    # " / " and " | " give the same uid slug: before 19 Dec they were two records with ONE content_hash (the upsert keeps one).
    recs = _parse(grouping)
    assert len({r["content_hash"] for r in recs}) == len(recs) == 11
    club = [r for r in recs if r["raw_data"]["uid"] == "cpl:a-stitch-in-time-crochet-club-club-de-tejer@back-of-the-yards"]
    assert len(club) == 1 and club[0]["raw_data"]["grouped"] == 4
    assert club[0]["starts_at"] == "2026-12-22T18:00:00-06:00"  # the next date, under its own title
    assert club[0]["raw_data"]["date_range"] == {"first": "2026-12-22", "last": "2027-01-12"}


def test_same_title_two_location_names_one_place_is_one_record(blob):
    # The one changed field: location_name of 6b21ac3412cb5700450efbf6 ("Creating Better Resumes", West Englewood) is
    # "West Englewood Branch"; same point. Same title at the same place = one record, identity of the smallest place key.
    later = {**blob, "rows": [{**r, "location_name": "West Englewood Branch"} if r["event_id"] == "6b21ac3412cb5700450efbf6" else r
                              for r in blob["rows"]]}
    recs = [r for r in _parse(later) if r["title"] == "Creating Better Resumes"]
    assert len(recs) == 1 and recs[0]["raw_data"]["grouped"] == 3
    assert recs[0]["raw_data"]["uid"] == "cpl:creating-better-resumes@west-englewood"


def test_same_title_another_place_stays_apart(blob):
    # EDGE, two changed fields on 6b21ac3412cb5700450efbf6: location_name "Elsewhere" and the point moved +0.01 lat (~1.1 km).
    def moved(r):
        lon, lat = r["location"]["coordinates"]
        return {**r, "location_name": "Elsewhere", "location": {**r["location"], "coordinates": [lon, lat + 0.01]}}
    later = {**blob, "rows": [moved(r) if r["event_id"] == "6b21ac3412cb5700450efbf6" else r for r in blob["rows"]]}
    assert len([r for r in _parse(later) if r["title"] == "Creating Better Resumes"]) == 2


def test_gone_from_source_removes_a_missing_title(grouping):
    before = _parse(grouping)
    later = {**grouping, "rows": [r for r in grouping["rows"] if r["event_id"] != "6b0f0568821b6e002c0d70bd"]}
    raw = json.dumps(later).encode()
    plan = plan_gone("chicago_public_library", _stored(before), {r["content_hash"] for r in _parse(later)}, cpl.listed_from(raw), TZ)
    assert plan.removed_titles == ["Holiday Ornament Painting"] and not plan.warnings


def test_gone_guard_an_empty_reply_removes_nothing(grouping):
    raw = json.dumps({**grouping, "rows": []}).encode()
    plan = plan_gone("chicago_public_library", _stored(_parse(grouping)), set(), cpl.listed_from(raw), TZ)
    assert plan.remove == [] and "the reply had no events" in plan.warnings[0]


def test_gone_guard_more_than_half_missing_removes_nothing(grouping):
    # 11 current records; a reply with only the first 4 rows (the crochet club) lists 1 of them: 10 of 11 missing at once.
    later = {**grouping, "rows": grouping["rows"][:4]}
    raw = json.dumps(later).encode()
    plan = plan_gone("chicago_public_library", _stored(_parse(grouping)), {r["content_hash"] for r in _parse(later)},
                     cpl.listed_from(raw), TZ)
    assert plan.remove == [] and "10 of 11 current rows are missing at once" in plan.warnings[0]


def test_a_record_that_ended_on_its_own_is_never_removed(grouping):
    # The reply of a later day (its own `today` 2026-12-23) no longer lists Holiday Ornament Painting: it ended (18 Dec) = history.
    before = _parse(grouping)
    later = {**grouping, "today": "2026-12-23"}
    raw = json.dumps(later).encode()
    plan = plan_gone("chicago_public_library", _stored(before), {r["content_hash"] for r in _parse(later)}, cpl.listed_from(raw), TZ)
    assert "Holiday Ornament Painting" not in plan.removed_titles
