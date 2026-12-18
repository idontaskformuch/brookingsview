"""scrapers/chicago_park_events.py + scrapers/area_lookup.py (Chicago C3, Park District events from the Data Portal, tn7v-6rnw).

Fixture: 17 rows verbatim from the portal's type 'Event' reply read 2026-12-18 (rule 15), only Socrata's :@computed_region_* fields
dropped: the 10 "Skate-N-Peace at Hamilton" slots (628450-628460), "Holiday Flower Show W at Garfield Conservatory" (630556, started
25 Nov), "Veterans Boccia Clinic and Tournament at McKinley" (630221), "Girls Day of P.L.A.Y. at Bosley" (630206, the one Event row
without a point), the three "Children's Theater Performance at Munroe" rows (633251-633253) and the cancelled "6th Ward Alderman
Winter Wonderland at Hamilton" (579498).
"""
import json
from pathlib import Path

import pytest

from scrapers import chicago_park_events as cpd
from scrapers.area_lookup import area_at
from scrapers.event_sources import EVENT_SOURCE_KINDS

FIX = Path("tests/fixtures/chicago_park_events/cpd_activities_events_2026-12-18.json")
TZ = "America/Chicago"


@pytest.fixture(scope="module")
def blob() -> dict:
    return json.loads(FIX.read_text(encoding="utf-8"))


@pytest.fixture(scope="module")
def records(blob) -> dict[str, dict]:
    rows = cpd.parse_cpd_events("chicago_park_district", json.dumps(blob).encode(), TZ)
    return {r["title"]: r for r in rows}


def test_kind_is_registered_and_config_entry_is_enabled():
    assert EVENT_SOURCE_KINDS["cpd_portal_events"].parse is cpd.parse_cpd_events
    cfg = json.loads(Path("configs/chicago_il.json").read_text(encoding="utf-8"))
    ev = cfg["data_sources"]["events"]
    src = next(s for s in ev["sources"] if s["name"] == "chicago_park_district")
    # Enabled on the owner's yes 2026-12-18 (scrape only: .github/workflows/chicago-scrape.yml has no publish step).
    assert ev["enabled"] is True and not src.get("paused")
    assert src["url"].startswith("https://data.cityofchicago.org/"), "portal, never www.chicagoparkdistrict.com (its terms)"


def test_area_lookup_matches_the_sites_areaAt_points():
    """The same three real TM venue points as site/src/lib/client/area-lookup-us.test.ts."""
    assert area_at(41.93307591, -87.7311328, "chicago_il")["slug"] == "avondale"
    assert area_at(41.878101, -87.628304, "chicago_il")["slug"] == "loop"
    assert area_at(41.693099, -87.5082446, "chicago_il") is None  # Hammond IN
    assert area_at(None, None, "chicago_il") is None


def test_repeated_slots_collapse_into_one_listing_with_a_date_range(records):
    skate = records["Skate-N-Peace at Hamilton"]
    raw = skate["raw_data"]
    assert raw["grouped"] == 10 and len(raw["occurrences"]) == 10
    assert raw["date_range"] == {"first": "2026-12-18", "last": "2027-04-16"}
    assert skate["starts_at"] == "2026-12-18T19:00:00-06:00" and skate["ends_at"] == "2026-12-18T21:00:00-06:00"
    assert raw["uid"] == "cpd:skate-n-peace-at-hamilton@hamilton-alexander-park"
    theater = records["Children's Theater Performance at Munroe"]["raw_data"]
    assert theater["grouped"] == 3


def test_identity_is_title_and_park_so_it_survives_passed_slots(blob):
    later = {**blob, "today": "2027-01-01"}
    rows = cpd.parse_cpd_events("chicago_park_district", json.dumps(later).encode(), TZ)
    skate = next(r for r in rows if r["title"] == "Skate-N-Peace at Hamilton")
    assert skate["raw_data"]["grouped"] == 8 and skate["starts_at"] == "2027-01-15T19:00:00-06:00"
    first = cpd.parse_cpd_events("chicago_park_district", json.dumps(blob).encode(), TZ)
    assert skate["content_hash"] == next(r for r in first if r["title"] == "Skate-N-Peace at Hamilton")["content_hash"]


def test_area_comes_from_the_parks_coordinates(records):
    boccia = records["Veterans Boccia Clinic and Tournament at McKinley"]
    assert boccia["raw_data"]["area"] == "mckinley-park" and boccia["raw_data"]["citywide"] is False
    assert boccia["venue"] == "McKinley (William) Park"
    assert boccia["url"] == "https://www.chicagoparkdistrict.com/events/veterans-boccia-clinic-and-tournament-mckinley-1"
    assert "grouped" not in boccia["raw_data"]


def test_no_point_is_citywide_never_a_guess(records):
    bosley = records["Girls Day of P.L.A.Y. at Bosley"]["raw_data"]
    assert bosley["area"] is None and bosley["citywide"] is True


def test_cancelled_rows_are_left_out(records):
    assert "6th Ward Alderman Winter Wonderland at Hamilton" not in records


def test_a_running_multi_day_event_is_kept_until_it_ends(records):
    show = records["Holiday Flower Show W at Garfield Conservatory"]
    assert show["starts_at"] == "2026-11-25T10:00:00-06:00" and show["ends_at"] == "2027-01-06T20:00:00-06:00"
    assert show["raw_data"]["area"] == "east-garfield-park"
