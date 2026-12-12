"""Hobo Week events are SDSU campus programming, not Arts & Culture."""
import pytest

from scrapers.parsers.sdsu_events_v1 import _bucket_for


@pytest.mark.parametrize("title", [
    "Hobo Day Committee (HDC) Bum Over",
    "Hobo Day Committee (HDC) Bum Over - Winning Displays",
    "University Program Council (UPC) - HOBO Bingo",
    "Hobo Day Committee (HDC) Bum Alum Social",
    "Hobo Day Committee (HDC) Rally at the Rails",
    "Hobo Day Committee (HDC) Bum Fire",
    "Bum- A - Meal - Registration Table",
    "Bum Over - Winning Shanty Display",
])
def test_hobo_week_events_are_campus(title):
    assert _bucket_for("Special Events", "University Student Union", title) == "university"


@pytest.mark.parametrize("title,category,location", [
    ("BCT Fall Show - Dearly Beloved", "Theatre/Dance", "The Oscar Larson Performing Arts Center"),
    ("Steiger Manson Recital", "Music", "The Oscar Larson Performing Arts Center"),
    ("Museum Shop Yule Market Opens", None, "South Dakota Art Museum"),
    ("Dirty Lil's Disco", "Special Events", "University Student Union"),
])
def test_arts_events_unchanged(title, category, location):
    assert _bucket_for(category, location, title) == "arts_culture"


def test_athletics_still_university():
    assert _bucket_for("Athletics", "Stanley J. Marshall Center", "VB vs USD") == "university"


# --- date rule: SDSU "Special Events" during Hobo Week -> campus ------------
from datetime import datetime
from zoneinfo import ZoneInfo

from scrapers.parsers.sdsu_events_v1 import apply_hobo_week, hobo_day_date

_CT = ZoneInfo("America/Chicago")


def _row(title, day, hour, category="Special Events", bucket="arts_culture"):
    return {"title": title, "starts_at": datetime(2026, 10, day, hour, tzinfo=_CT),
            "primary_category": category, "bucket": bucket}


def _week():
    return [
        _row("Hobo Day Committee (HDC) Bum Alum Social", 23, 17),
        _row("University Program Council (UPC) - Mulligan Stew", 22, 20),
        _row("SDSU Alumni + Foundation - Board of Trustees Dinner", 22, 17),
        _row("Dirty Lil's Disco", 23, 19),
        _row("The Weary Will Chill", 24, 19),
        _row("Dylan Hartman Recital", 25, 16, "Music"),
        _row("Annual SDSU Jazz Second Option", 19, 19, "Music"),
        _row("Special Events before the week", 16, 12),
        _row("Special Events a day later", 25, 12),
    ]


def test_hobo_day_is_the_saturday_after_the_last_committee_event():
    assert hobo_day_date(_week()).isoformat() == "2026-10-24"
    assert hobo_day_date([_row("Dylan Hartman Recital", 25, 16, "Music")]) is None


def test_special_events_in_hobo_week_go_to_campus():
    rows = _week()
    apply_hobo_week(rows)
    by = {r["title"]: r["bucket"] for r in rows}
    assert by["University Program Council (UPC) - Mulligan Stew"] == "university"
    assert by["SDSU Alumni + Foundation - Board of Trustees Dinner"] == "university"
    assert by["Dirty Lil's Disco"] == "university"
    assert by["The Weary Will Chill"] == "university"
    # outside the window, or not "Special Events", nothing changes
    assert by["Special Events before the week"] == "arts_culture"
    assert by["Special Events a day later"] == "arts_culture"
    assert by["Dylan Hartman Recital"] == "arts_culture"
    assert by["Annual SDSU Jazz Second Option"] == "arts_culture"


def test_no_committee_events_means_no_change():
    rows = [_row("Dirty Lil's Disco", 23, 19)]
    apply_hobo_week(rows)
    assert rows[0]["bucket"] == "arts_culture"


# --- year inference (owner 12 Dec 2026): a date block without a year is its next occurrence ----------------------------------------
# Real row sdsu_events 29612 (created 2026-12-06 11:01 UTC): href "/events/2026/12/garden-glow", date block "Jan" + "2", time text
# "5:00 p.m. - 9:00 p.m., McCrory Gardens Education and Visitor Center". The year was taken from the URL (the series' start month,
# December 2026), so the row was stored as 2 Jan 2026, already past. It is 2 Jan 2027. Row 21524 (same URL, "Dec" + "5", scraped
# 2026-10-23) is the in-year case that must keep 2026.
from datetime import date

from bs4 import BeautifulSoup

from scrapers.parsers.sdsu_events_v1 import _parse_event_block, resolve_year

_GG_TIME = "5:00 p.m. - 9:00 p.m., McCrory Gardens Education and Visitor Center"


def _block(href: str, mon: str, day: str, time_txt: str = _GG_TIME):
    html = (f'<div class="event-calendar-event"><div class="sds-ec__date-item--month">{mon}</div>'
            f'<div class="sds-ec__date-item--day">{day}</div>'
            f'<div class="sds-ec__date-item--title"><a href="{href}">Garden Glow</a></div>'
            f'<div class="sds-ec__date-item--time">{time_txt}</div></div>')
    return BeautifulSoup(html, "html.parser").select_one("div.event-calendar-event")


def test_garden_glow_january_scraped_in_december_is_next_year():
    row = _parse_event_block(_block("/events/2026/12/garden-glow", "Jan", "2"), today=date(2026, 12, 6))
    assert row["starts_at"] == datetime(2027, 1, 2, 17, 0, tzinfo=ZoneInfo("America/Chicago"))
    assert row["ends_at"] == datetime(2027, 1, 2, 21, 0, tzinfo=ZoneInfo("America/Chicago"))
    assert row["external_event_id"] == "/events/2026/12/garden-glow#2027-01-02T17:00:00-06:00"


def test_garden_glow_december_date_keeps_its_year():
    row = _parse_event_block(_block("/events/2026/12/garden-glow", "Dec", "5"), today=date(2026, 10, 23))
    assert row["starts_at"] == datetime(2026, 12, 5, 17, 0, tzinfo=ZoneInfo("America/Chicago"))


@pytest.mark.parametrize("month,day,today,url_ym,want", [
    (1, 2, date(2026, 12, 6), (2026, 12), 2027),     # Garden Glow, row 29612
    (12, 5, date(2026, 10, 23), (2026, 12), 2026),   # Garden Glow, row 21524
    (11, 20, date(2026, 12, 12), None, 2026),        # 22 days past: within the 30-day grace, stays
    (11, 1, date(2026, 12, 12), None, 2027),         # 41 days past: rolls to next year
    (12, 20, date(2026, 12, 12), (2027, 12), 2027),  # never long before the month the event's URL starts in
    (8, 31, date(2026, 8, 10), (2026, 9), 2026),     # row 79: URL month one day late, keeps 2026
    (11, 30, date(2026, 10, 17), (2026, 12), 2026),  # row 19945: same
])
def test_resolve_year(month, day, today, url_ym, want):
    assert resolve_year(month, day, today, not_before=url_ym) == want
