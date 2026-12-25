"""Regression tests for the FAS 2 events fixes (see ai_pipeline/publish.py):
- has_substance() extended to gate thin events (title-only, no description,
  no venue+time) the same way meetings were already gated.
- group_recurring_events() collapses a program repeated 3+ times into one
  canonical series instead of one near-duplicate page per occurrence.
"""
import json
from datetime import date, datetime, timezone
from pathlib import Path
from zoneinfo import ZoneInfo

from ai_pipeline.publish import frozen_show_until, group_recurring_events, has_substance

UTC = timezone.utc
PACIFIC = ZoneInfo("America/Los_Angeles")


def test_event_with_description_has_substance():
    row = {"raw_data": {"description": "Bring your own mat for this all-ages yoga session."}}
    assert has_substance("events", row) is True


def test_event_with_venue_and_time_but_no_description_has_substance():
    row = {"raw_data": {}, "venue": "Main Library", "starts_at": datetime(2026, 9, 1, tzinfo=UTC)}
    assert has_substance("events", row) is True


def test_bare_title_only_event_is_thin():
    row = {"raw_data": {}, "venue": None, "starts_at": None}
    assert has_substance("events", row) is False


def test_recurring_series_row_skips_the_events_check():
    # a canonical series row (built by group_recurring_events) never has its
    # own venue/starts_at/description in the same shape -- has_substance
    # must not thin-gate it a second time
    row = {"is_recurring_series": True, "raw_data": {}}
    assert has_substance("events", row) is True


def test_below_threshold_occurrences_pass_through_ungrouped():
    rows = [
        {"id": 1, "title": "One-off Book Sale", "source": "library", "starts_at": datetime(2026, 9, 1, tzinfo=UTC)},
        {"id": 2, "title": "One-off Book Sale", "source": "library", "starts_at": datetime(2026, 9, 8, tzinfo=UTC)},
    ]
    result = group_recurring_events(rows, PACIFIC)
    assert len(result) == 2
    assert all(not r.get("is_recurring_series") for r in result)


def test_at_threshold_occurrences_collapse_to_one_series():
    rows = [
        {"id": i, "title": "Toddler Time", "source": "library", "starts_at": datetime(2026, 9, 1 + i * 7, tzinfo=UTC)}
        for i in range(3)
    ]
    result = group_recurring_events(rows, PACIFIC)
    assert len(result) == 1
    assert result[0]["is_recurring_series"] is True
    assert result[0]["series_count"] == 3


def test_different_sources_never_collapse_together():
    rows = [
        {"id": 1, "title": "Story Time", "source": "library", "starts_at": datetime(2026, 9, 1, tzinfo=UTC)},
        {"id": 2, "title": "Story Time", "source": "city_calendar", "starts_at": datetime(2026, 9, 8, tzinfo=UTC)},
        {"id": 3, "title": "Story Time", "source": "city_calendar", "starts_at": datetime(2026, 9, 15, tzinfo=UTC)},
        {"id": 4, "title": "Story Time", "source": "city_calendar", "starts_at": datetime(2026, 9, 22, tzinfo=UTC)},
    ]
    result = group_recurring_events(rows, PACIFIC)
    # the lone library instance stays separate; the 3 city_calendar instances collapse
    assert len(result) == 2
    series = [r for r in result if r.get("is_recurring_series")]
    assert len(series) == 1
    assert series[0]["series_count"] == 3


def test_series_slug_is_stable_across_runs():
    rows = [
        {"id": i, "title": "Free Food Giveaway", "source": "county", "starts_at": datetime(2026, 9, 1 + i, tzinfo=UTC)}
        for i in range(3)
    ]
    first = group_recurring_events(rows, PACIFIC)[0]["id"]
    second = group_recurring_events(rows, PACIFIC)[0]["id"]
    assert first == second
    assert first.startswith("series-")


# --- a series is shown by its NEXT occurrence, not the first row ever stored (Glasgow 2026-10-24) ---------------------------
from ai_pipeline.publish import _refresh_series_occurs_at  # noqa: E402

LONDON = ZoneInfo("Europe/London")


def _weekly(first_day, n):
    return [
        {"id": i + 1, "title": "Honey Bees Knitting group", "source": "glasgow_life",
         "starts_at": datetime(2026, 10, first_day + 7 * i, tzinfo=UTC), "raw_data": {}}
        for i in range(n)
    ]


def test_series_starts_at_the_next_upcoming_occurrence_and_lists_only_upcoming_dates():
    rows = _weekly(2, 5)  # 2, 9, 16, 23, 30 Oct
    [series] = group_recurring_events(rows, LONDON, now=datetime(2026, 10, 24, 6, 0, tzinfo=UTC))
    assert series["starts_at"] == datetime(2026, 10, 30, tzinfo=UTC)
    assert series["series_has_upcoming"] is True
    assert series["series_count"] == 1 and len(series["series_dates"]) == 1 and "Oct 30" in series["series_dates"][0]


def test_an_occurrence_on_todays_local_date_still_counts_as_upcoming():
    rows = _weekly(2, 5)
    [series] = group_recurring_events(rows, LONDON, now=datetime(2026, 10, 23, 23, 30, tzinfo=UTC))  # 00:30 BST on the 24th: the 23rd is over
    assert series["starts_at"] == datetime(2026, 10, 30, tzinfo=UTC)
    [series] = group_recurring_events(rows, LONDON, now=datetime(2026, 10, 23, 10, 0, tzinfo=UTC))
    assert series["starts_at"] == datetime(2026, 10, 23, tzinfo=UTC) and series["series_count"] == 2


def test_a_fully_past_series_keeps_the_old_behaviour_and_is_flagged():
    rows = _weekly(2, 3)
    [series] = group_recurring_events(rows, LONDON, now=datetime(2026, 12, 1, tzinfo=UTC))
    assert series["starts_at"] == datetime(2026, 10, 2, tzinfo=UTC)
    assert series["series_has_upcoming"] is False and series["series_count"] == 3


# Frozen sources (owner 2026-11-14): a series from a frozen feed lists no date after the source's last shown day.
# Real rows: events 6206, 24447, 99683, 175535 (moreno_valley_ca, source library, "IRIS PLAZA: Talk MoVal", one per date).
def _talk_moval():
    return [
        {"id": i, "title": "IRIS PLAZA: Talk MoVal", "source": "library", "starts_at": datetime(2026, 12, d, 1, 0, tzinfo=UTC), "raw_data": {}}
        for i, d in ((24447, 4), (99683, 11), (175535, 18))
    ] + [{"id": 6206, "title": "IRIS PLAZA: Talk MoVal", "source": "library", "starts_at": datetime(2026, 11, 20, 1, 0, tzinfo=UTC), "raw_data": {}}]


def test_frozen_show_until_reads_the_town_config():
    cfg = json.loads((Path(__file__).resolve().parent.parent / "configs" / "moreno_valley_ca.json").read_text(encoding="utf-8"))
    assert frozen_show_until(cfg) == {"city_events": date(2026, 11, 27), "library": date(2026, 11, 27)}
    assert frozen_show_until({}) == {}


def test_a_frozen_series_lists_no_date_after_the_show_limit():
    now = datetime(2026, 11, 14, 14, 0, tzinfo=UTC)
    [series] = group_recurring_events(_talk_moval(), PACIFIC, now=now, show_until={"library": date(2026, 11, 27)})
    assert series["series_dates"] == ["Thu, Nov 19, 2026 at 5:00 PM"] and series["series_count"] == 1
    assert series["starts_at"] == datetime(2026, 11, 20, 1, 0, tzinfo=UTC)  # the next occurrence itself is unchanged
    [unfrozen] = group_recurring_events(_talk_moval(), PACIFIC, now=now)
    assert unfrozen["series_count"] == 4


def test_a_frozen_series_whose_next_date_is_past_the_limit_lists_nothing():
    now = datetime(2026, 11, 28, 14, 0, tzinfo=UTC)
    [series] = group_recurring_events(_talk_moval(), PACIFIC, now=now, show_until={"library": date(2026, 11, 27)})
    assert series["series_dates"] == [] and series["series_count"] == 0
    assert series["starts_at"] == datetime(2026, 12, 4, 1, 0, tzinfo=UTC)  # hidden by the site's frozen filter, not "Recently"


class _Cur:
    def __init__(self, log): self.log, self.rowcount = log, 1
    def __enter__(self): return self
    def __exit__(self, *a): return False
    def execute(self, sql, params): self.log.append((sql, params))


class _Conn:
    def __init__(self): self.log = []
    def cursor(self): return _Cur(self.log)


def test_refresh_moves_only_a_flagged_series_story_and_only_when_the_date_differs():
    conn = _Conn()
    nxt = datetime(2026, 10, 30, tzinfo=UTC)
    assert _refresh_series_occurs_at(conn, "glasgow", "event-series-abc", nxt) == 1
    sql, params = conn.log[0]
    assert "is_recurring_series" in sql and "IS DISTINCT FROM" in sql and sql.lstrip().startswith("UPDATE stories")
    assert params == (nxt, "glasgow", "event-series-abc", nxt)
    assert _refresh_series_occurs_at(conn, "glasgow", "event-series-abc", None) == 0 and len(conn.log) == 1


# --- QA data.series-one-venue (owner 25 Dec 2026): Glasgow Life has an "Arts & Crafts Club" at Riddrie Library (Mondays 3:15pm) and one at
# Barmulloch Library (Saturdays 2pm). One title + source was one series, so Riddrie's page got Barmulloch's Saturday. Real events rows
# (ids, titles, venues, times), read live 25 Dec 2026.
from ai_pipeline.venue_closures import closed_at  # noqa: E402

RIDDRIE_SLUG = "event-series-7051366276818077"
CHRISTMAS_DAY = datetime(2026, 12, 25, 9, 0, tzinfo=UTC)


def _clubs():
    rows = [(337774, "Riddrie Library", datetime(2026, 12, 14, 15, 15, tzinfo=UTC)), (337779, "Barmulloch Library", datetime(2026, 12, 19, 14, 0, tzinfo=UTC)),
            (337775, "Riddrie Library", datetime(2026, 12, 21, 15, 15, tzinfo=UTC)), (338259, "Barmulloch Library", datetime(2026, 12, 26, 14, 0, tzinfo=UTC)),
            (337776, "Riddrie Library", datetime(2026, 12, 28, 15, 15, tzinfo=UTC)), (338260, "Barmulloch Library", datetime(2027, 1, 2, 14, 0, tzinfo=UTC)),
            (337777, "Riddrie Library", datetime(2027, 1, 4, 15, 15, tzinfo=UTC)), (338261, "Barmulloch Library", datetime(2027, 1, 9, 14, 0, tzinfo=UTC)),
            (337778, "Riddrie Library", datetime(2027, 1, 11, 15, 15, tzinfo=UTC)), (338262, "Barmulloch Library", datetime(2027, 1, 16, 14, 0, tzinfo=UTC))]
    return [{"id": i, "title": "Arts & Crafts Club", "source": "glasgow_life", "venue": v, "starts_at": at, "raw_data": {}} for i, v, at in rows]


def _is_closed(r):
    return closed_at("glasgow", r["venue"], r["starts_at"], LONDON)


def test_two_libraries_with_the_same_club_name_are_two_series_and_the_old_page_keeps_its_library():
    out = group_recurring_events(_clubs(), LONDON, now=CHRISTMAS_DAY, stored_venues={RIDDRIE_SLUG: "Riddrie Library"})
    by_venue = {r["venue"]: r for r in out}
    assert len(out) == 2
    assert f"event-{by_venue['Riddrie Library']['id']}" == RIDDRIE_SLUG
    assert by_venue["Riddrie Library"]["starts_at"] == datetime(2026, 12, 28, 15, 15, tzinfo=UTC)
    assert by_venue["Barmulloch Library"]["id"] != by_venue["Riddrie Library"]["id"]
    # the next run knows both pages and gives the same slugs
    stored = {f"event-{r['id']}": r["venue"] for r in out}
    again = group_recurring_events(_clubs(), LONDON, now=CHRISTMAS_DAY, stored_venues=stored)
    assert {r["id"]: r["venue"] for r in again} == {r["id"]: r["venue"] for r in out}


def test_barmulloch_never_moves_riddries_page_when_riddrie_has_no_coming_date():
    rows = [r for r in _clubs() if r["venue"] == "Barmulloch Library" or r["starts_at"] < CHRISTMAS_DAY]
    out = group_recurring_events(rows, LONDON, now=CHRISTMAS_DAY, stored_venues={RIDDRIE_SLUG: "Riddrie Library"})
    assert [(r["venue"], f"event-{r['id']}" == RIDDRIE_SLUG) for r in out] == [("Barmulloch Library", False)]


def test_the_next_date_skips_the_days_the_library_is_closed():
    out = group_recurring_events(_clubs(), LONDON, now=CHRISTMAS_DAY, stored_venues={RIDDRIE_SLUG: "Riddrie Library"}, is_closed=_is_closed)
    assert {r["venue"]: r["starts_at"] for r in out} == {
        "Riddrie Library": datetime(2027, 1, 11, 15, 15, tzinfo=UTC), "Barmulloch Library": datetime(2027, 1, 9, 14, 0, tzinfo=UTC)}


def test_one_place_written_two_ways_stays_one_series():
    # Moreno Valley's calendar, both spellings live 25 Dec 2026 (series event-series-853f88d2be3669dc)
    a = "Building Up Lives Foundation,23185 Hemlock Ave suite a, Moreno Valley, CA 92557, USA"
    b = "Building Up Lives Foundation, 23185 Hemlock Ave suite a, Moreno Valley, CA 92557, USA"
    rows = [{"id": i, "title": "Shop for a Cause Fundraiser", "source": "city_events", "venue": v, "raw_data": {},
             "starts_at": datetime(2026, 12, 26 + i, 2, 0, tzinfo=UTC)} for i, v in enumerate([a, b, a, b])]
    [series] = group_recurring_events(rows, PACIFIC, now=CHRISTMAS_DAY, stored_venues={"event-series-853f88d2be3669dc": a})
    assert series["id"] == "series-853f88d2be3669dc" and series["series_count"] == 4


def test_closed_at_reads_short_days_and_leaves_unknown_venues_alone():
    evening = datetime(2026, 12, 31, 18, 0, tzinfo=UTC)
    assert closed_at("glasgow", "Bridgeton Library", evening, LONDON) is True  # shuts at 1:30pm
    assert closed_at("glasgow", "Library at The Bridge", evening, LONDON) is True
    assert closed_at("glasgow", "Shettleston Library", datetime(2026, 12, 29, 18, 0, tzinfo=UTC), LONDON) is False
    assert closed_at("glasgow", "Kelvin Hall", datetime(2026, 12, 30, tzinfo=UTC), LONDON) is False  # date only
    assert closed_at("glasgow", "SWG3", datetime(2026, 12, 25, 19, 0, tzinfo=UTC), LONDON) is False
    assert closed_at("moreno_valley_ca", "Main Library", evening, LONDON) is False
