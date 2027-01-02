"""scrapers/openactive_sessions.py (owner 1 Jan 2027). Items: tests/fixtures/openactive_2027-01-01/items.json, as the feeds gave them that day."""
import json
from pathlib import Path

import pytest

from scrapers import openactive_sessions as oa
from scrapers.polite_fetch import Fetched, Refused

ITEMS = json.loads((Path(__file__).parent / "fixtures/openactive_2027-01-01/items.json").read_text(encoding="utf-8"))
START = oa.FEEDS["trafford"]


class Feed:
    """Pages by address; an address without a page is the empty end of the feed."""
    def __init__(self, pages):
        self.pages, self.asked = pages, []

    def get(self, url, **_):
        self.asked.append(url)
        page = self.pages.get(url, {"items": [], "next": url})
        return page if isinstance(page, (Fetched, Refused)) else Fetched(url, url, 200, json.dumps(page).encode())


def test_a_first_page_of_deleted_items_is_not_the_end():
    """Salford's first page on 28 Dec 2026 held deleted items only."""
    deleted = {"state": "deleted", "id": "1311770", "kind": "ScheduledSession.SessionSeries", "modified": 1006740}
    feed = Feed({START: {"items": [deleted], "next": "p2"}, "p2": {"items": ITEMS["trafford"]["items"], "next": "p3"}})
    end, rows = oa.read_feed("trafford", feed, START, [])
    assert end == "p3" and feed.asked == [START, "p2", "p3"]
    assert [r["name"] for r in rows] == ["Stay Active Badminton"]  # the other item is at "Head Office"


def test_the_next_day_goes_on_from_the_end_and_a_deleted_session_goes():
    _, rows = oa.read_feed("trafford", Feed({START: {"items": ITEMS["trafford"]["items"], "next": "p2"}}), START, [])
    assert oa.read_feed("trafford", Feed({}), "p2", rows) == ("p2", rows)
    gone = {"state": "deleted", "id": "E2CL1300STA0223"}
    assert oa.read_feed("trafford", Feed({"p2": {"items": [gone], "next": "p3"}}), "p2", rows) == ("p3", [])


def test_what_is_kept_of_a_session():
    _, rows = oa.read_feed("trafford", Feed({START: {"items": ITEMS["trafford"]["items"], "next": "p2"}}), START, [])
    row = rows[0]
    assert row["times"] == [{"days": [2], "from": "13:00", "to": "15:00", "start": "2023-02-28"}]
    assert row["prices"] == [["Adult", 4.15], ["Concession Adult Member", 4.15]] and row["venue"] == "Sale Leisure Centre"


def test_oldhams_single_dates_and_betters_one_manchester_venue():
    _, dates = oa.read_feed("oldham-dates", Feed({"a": {"items": ITEMS["oldham-dates"]["items"], "next": "b"}}), "a", [])
    assert dates[0]["series"] == "PO2TWP9QZQ7ZR2X" and len(dates[0]["start"]) == 16
    _, rows = oa.read_feed("better", Feed({"a": {"items": ITEMS["better"]["items"], "next": "b"}}), "a", [])
    assert [r["venue"] for r in rows] == ["Debdale Outdoor Centre"]


@pytest.mark.parametrize("answer", [Refused("p2", "answered 403", True), Fetched("p2", "p2", 500, b"{}"), Fetched("p2", "p2", 200, b'{"items": [', cut=True),
                                    Fetched("p2", "p2", 200, b"<html>"), Fetched("p2", "p2", None, error="ReadTimeout")])
def test_a_reading_that_breaks_off_is_a_bad_read(answer):
    """Tameside answered 403 after 51 pages on 1 Jan 2027: half a feed is never stored."""
    with pytest.raises(oa.BadRead):
        oa.read_feed("trafford", Feed({START: {"items": ITEMS["trafford"]["items"], "next": "p2"}, "p2": answer}), START, [])


def test_less_than_half_of_the_sessions_is_a_bad_read():
    oa.check("wigan", [{}] * 5, [{}] * 10)
    with pytest.raises(oa.BadRead):
        oa.check("wigan", [{}] * 4, [{}] * 10)
    with pytest.raises(oa.BadRead):
        oa.check("trafford", [], [])
    oa.check("oldham-dates", [{}], [{}] * 10)


def test_slots_and_the_feeds_that_said_no_are_not_read():
    text = " ".join(oa.FEEDS.values()).lower()
    assert not [w for w in ("slot", "bolton", "bury", "rochdale", "tameside", "salford") if w in text]


def test_netball_a_row_per_date_with_a_postcode_of_the_region():
    """Two real dates: the National Cycling Centre, 8 Jan, and Woodhouse Park, 31 Mar 2027 (in summer time; the clock stays 20:00); a camp without a series is left out."""
    end, rows = oa.read_feed("netball", Feed({"a": {"items": ITEMS["netball"]["items"], "next": "b"}}), "a", [])
    assert [(r["name"], r["venue"], r["postcode"], r["start"], r["to"]) for r in rows] == [
        ("Walking Netball", "National Cycling Centre", "M11 4DQ", "2027-01-08T10:00", "11:00"),
        ("Back to Netball", "Woodhouse Park Lifestyle Centre", "M22 1QW", "2027-03-31T20:00", "21:00")]
    assert end == "b" and set(rows[0]) == {"id", "name", "venue", "postcode", "start", "to", "url"}  # nobody's name or address
    far = json.loads(json.dumps(ITEMS["netball"]["items"][0]))
    far["data"]["superEvent"]["location"]["address"]["postalCode"] = "G31 4HA"  # changed: another region
    assert oa.read_feed("netball", Feed({"a": {"items": [far], "next": "b"}}), "a", []) == ("b", [])
    oa.check("netball", [], [{}] * 10)  # the season is over
