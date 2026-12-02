"""scrapers/event_sources_html.py: Broomfield's chamber (GrowthZone, public events only), 4 Noses Brewing (Squarespace HTML) and the
Broomfield Symphony Orchestra (owner 2026-12-02).

Fixture values are verbatim from named rows of the pages as read 2 Dec 2026 (rule 15); only the markup around them is cut down:
* GrowthZone: business-after-hours-30003 (categories 6/11/12/13, "$10 Member ... $20 Non-Member"), lifewave-social-12-17-2026-28695
  (categories 10/16, fees FREE).
* 4 Noses: "Book Swap" (/broomfield-events/2025/9/7/book-swap-..., 2026-12-06 19:00-21:00Z), "Closed For Christmas"
  (/broomfield-events/2026/11/26/closed-for-thanksgiving-t4pf2), past "Broncos Touchdown Club" (2026-11-27).
* Symphony: the four concerts of the 2026-27 season on broomfieldsymphony.org with their SimpleTix links.
"""
import json
from datetime import date

import pytest

from scrapers import event_sources_html as h
from scrapers.event_sources import EVENT_SOURCE_KINDS

TZ = "America/Denver"
ROOT_CFG = json.loads(open("configs/broomfield_co.json", encoding="utf-8").read())
SOURCES = {s["name"]: s for s in ROOT_CFG["data_sources"]["events"]["sources"]}


# --- growthzone_public ------------------------------------------------------------------------------------------------------

def test_public_verdict_business_after_hours_is_left_out():
    keep, why = h.public_verdict([6, 11, 12, 13], "Business After Hours", "$10 Member $15 Member Registration $20 Non-Member")
    assert not keep and why.startswith("business category")


def test_public_verdict_keeps_a_public_category():
    assert h.public_verdict([10, 16], "Lifewave Social", "FREE") == (True, "public category: Recreation & Sports")


def test_public_verdict_members_only_beats_everything():
    """Lifewave Social with ONE changed field: its text says members only."""
    assert h.public_verdict([10, 16], "Lifewave Social", "FREE. Members only.") == (False, "members only")


def test_public_verdict_ribbon_cutting_needs_a_public_part():
    """Lifewave Social with ONE changed field each time: category 18 (Ribbon Cuttings) instead of 10, then the same plus public text."""
    assert h.public_verdict([18, 16], "Lifewave Social", "FREE") == (False, "ribbon cutting without a public part")
    assert h.public_verdict([18, 16], "Lifewave Social", "FREE. Open to the public.")[0] is True


def test_public_verdict_default_is_no():
    assert h.public_verdict([16], "Weekly Tastings at The PARK Wine & Spirits", "")[1] == "no public category and no 'open to the public'"


def test_networking_title_without_business_category_is_left_out():
    assert h.public_verdict([], "Power Partners Networking - Home Services", "")[0] is False


DETAILS = ('<div class="container-fluid gz-event-details gz-no-logo category-6 category-11 category-12 category-13">'
           '<h1 class="gz-pagetitle" itemprop="name">Business After Hours</h1>'
           '<div class="row gz-event-description" itemprop="about"><div class="col"><p>Food, Cocktails, Networking, and Fun!</p></div></div>'
           '<div class="row gz-event-facts"><div class="col-sm-12 gz-event-fees"><h5 class="gz-subtitle">Fees/Admission</h5>'
           '<p><span class="gz-event-fees">$10 Member (&quot;Early Bird&quot; register 7 days prior to the Event)<br />$15 Member Registration'
           '<br />$20 Non-Member</span></p></div></div></div>').encode()


def test_parse_gz_details_reads_categories_title_fees():
    d = h.parse_gz_details(DETAILS)
    assert d["categories"] == [6, 11, 12, 13] and d["title"] == "Business After Hours"
    assert d["fees"].startswith('$10 Member ("Early Bird"') and d["fees"].endswith("$20 Non-Member")
    assert "Networking" in d["description"]


ICS = ("BEGIN:VCALENDAR\r\nVERSION:2.0\r\nPRODID:-//ChamberMaster//Event Calendar 2.0//EN\r\nX-PUBLISHED-TTL:P3D\r\nREFRESH-INTERVAL:P3D\r\n"
       "BEGIN:VEVENT\r\nDTSTART:20261218T001500Z\r\nDTEND:20261218T013000Z\r\nSUMMARY:Lifewave Social\r\nUID:lifewave-28695\r\n"
       "LOCATION:Zoe's Coffee House 11225 N Decatur St Unit 200 Westminster\\, CO 80234\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n")
LIFEWAVE = DETAILS.replace(b"category-6 category-11 category-12 category-13", b"category-10 category-16") \
                  .replace(b">Business After Hours<", b">Lifewave Social<").replace(b"$10 Member (&quot;Early Bird&quot; register 7 days prior to the Event)<br />$15 Member Registration<br />$20 Non-Member", b"FREE")
CAL = "https://members.broomfieldchamber.com/events/calendar/"


def _fake_site(monkeypatch, urls):
    pages = {
        CAL: b'<a href="https://members.broomfieldchamber.com/events/details/business-after-hours-30003?calendarMonth=2026-12-01">x</a>'
             b'<a href="https://members.broomfieldchamber.com/events/details/lifewave-social-12-17-2026-28695?calendarMonth=2026-12-01">y</a>'
             b'<a href="https://members.broomfieldchamber.com/events/details/3c-coffee-conversations-with-the-chamber-11-24-2026-28110?calendarMonth=2026-11-01">z</a>',
        CAL + "2027-01-01": b"",
        "https://members.broomfieldchamber.com/events/details/business-after-hours-30003": DETAILS,
        "https://members.broomfieldchamber.com/events/details/lifewave-social-12-17-2026-28695": LIFEWAVE,
        "https://members.broomfieldchamber.com/events/ICal/lifewave-social-12-17-2026-28695.ics": ICS.encode(),
    }

    def fetch(cfg, headers):
        def get(url):
            urls.append(url)
            return pages.get(url)
        return get
    monkeypatch.setattr(h, "_fetch", fetch)


def test_fetch_growthzone_month_pages_details_and_ics_only_for_kept(monkeypatch):
    urls: list[str] = []
    _fake_site(monkeypatch, urls)
    raw = h.fetch_growthzone({"calendar_url": CAL}, {}, today=date(2026, 12, 2), sleep=lambda s: None)
    assert urls == [CAL, CAL + "2027-01-01",
                    "https://members.broomfieldchamber.com/events/details/business-after-hours-30003",
                    "https://members.broomfieldchamber.com/events/details/lifewave-social-12-17-2026-28695",
                    "https://members.broomfieldchamber.com/events/ICal/lifewave-social-12-17-2026-28695.ics"]
    assert not any("/events/search" in u.lower() for u in urls)          # robots.txt disallows it
    assert not any("28110" in u for u in urls)                            # the slug's own date (24 Nov) is past: no request
    rows = h.parse_growthzone("broomfield_chamber", raw, TZ)
    assert [(r["title"], r["url"]) for r in rows] == [
        ("Lifewave Social", "https://members.broomfieldchamber.com/events/details/lifewave-social-12-17-2026-28695")]
    assert rows[0]["raw_data"]["categories"] == ["Recreation & Sports", "Member Event"] and rows[0]["raw_data"]["fees"] == "FREE"


def test_a_search_calendar_url_is_never_fetched(monkeypatch):
    urls: list[str] = []
    _fake_site(monkeypatch, urls)
    assert h.fetch_growthzone({"calendar_url": "https://members.broomfieldchamber.com/events/Search"}, {}, sleep=lambda s: None) is None
    assert urls == []


def test_chamber_registered_and_paused_until_the_owner_says_yes():
    assert "growthzone_public" in EVENT_SOURCE_KINDS
    assert SOURCES["broomfield_chamber"]["paused"]["since"] == "2026-12-02"
    assert "search" not in SOURCES["broomfield_chamber"]["calendar_url"].lower()
