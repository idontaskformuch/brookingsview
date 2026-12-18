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
