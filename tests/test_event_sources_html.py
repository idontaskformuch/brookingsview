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
    # The real Lifewave Social is at Zoe's Coffee House in Westminster: public, but not in Broomfield -> left out (owner 2026-12-02).
    life = next(i for i in json.loads(raw)["items"] if i["title"] == "Lifewave Social")
    assert life["keep"] is False and life["why"].startswith("venue outside Broomfield (Zoe's Coffee House 11225 N Decatur St")
    assert h.parse_growthzone("broomfield_chamber", raw, TZ) == []


def test_growthzone_keeps_a_public_event_in_broomfield(monkeypatch):
    """Lifewave Social with ONE changed field: the town in its LOCATION, Westminster -> Broomfield."""
    urls: list[str] = []
    _fake_site(monkeypatch, urls)
    real = h._fetch

    def fetch(cfg, headers):
        get = real(cfg, headers)
        return lambda url: (get(url) or b"").replace(b"Westminster", b"Broomfield") or None
    monkeypatch.setattr(h, "_fetch", fetch)
    raw = h.fetch_growthzone({"calendar_url": CAL}, {}, today=date(2026, 12, 2), sleep=lambda s: None)
    rows = h.parse_growthzone("broomfield_chamber", raw, TZ)
    assert [(r["title"], r["url"]) for r in rows] == [
        ("Lifewave Social", "https://members.broomfieldchamber.com/events/details/lifewave-social-12-17-2026-28695")]
    assert rows[0]["raw_data"]["categories"] == ["Recreation & Sports", "Member Event"] and rows[0]["raw_data"]["fees"] == "FREE"


@pytest.mark.parametrize("ics, why", [
    (ICS, "venue outside Broomfield (Zoe's Coffee House 11225 N Decatur St Unit 200 Westminster, CO 80234)"),
    (ICS.replace("Westminster", "Broomfield"), ""),
    (ICS.replace("LOCATION:Zoe's Coffee House 11225 N Decatur St Unit 200 Westminster\\, CO 80234\r\n", ""), "no venue address"),
    (None, "no venue address"),
])
def test_venue_in_broomfield(ics, why):
    """The Lifewave Social .ics as is (Westminster), with the town changed, and with no LOCATION line."""
    assert h.venue_in_broomfield(ics) == (why == "", why)


def test_a_search_calendar_url_is_never_fetched(monkeypatch):
    urls: list[str] = []
    _fake_site(monkeypatch, urls)
    assert h.fetch_growthzone({"calendar_url": "https://members.broomfieldchamber.com/events/Search"}, {}, sleep=lambda s: None) is None
    assert urls == []


def test_chamber_registered_and_paused_until_the_owner_says_yes():
    assert "growthzone_public" in EVENT_SOURCE_KINDS
    assert SOURCES["broomfield_chamber"]["paused"]["since"] == "2026-12-02"
    assert "search" not in SOURCES["broomfield_chamber"]["calendar_url"].lower()


# --- squarespace_events -----------------------------------------------------------------------------------------------------

def _article(state, path, title, dates):
    return (f'<article class="eventlist-event eventlist-event--{state} eventlist-event--hasimg eventlist-hasimg">'
            f'<h1 class="eventlist-title"><a href="{path}" class="eventlist-title-link">{title}</a></h1>'
            f'<li class="eventlist-meta-item eventlist-meta-address event-meta-item">4 Noses Brewing Company '
            f'<a href="http://maps.google.com?q=8855 West 116th Circle Broomfield, CO, 80021 United States" class="eventlist-meta-address-maplink" target="_blank">(map)</a></li>'
            f'<a href="http://www.google.com/calendar/event?action=TEMPLATE&text=x&dates={dates}&location=y" class="eventlist-meta-export-google">Google Calendar</a>'
            f'<a href="{path}?format=ical" class="eventlist-meta-export-ical">ICS</a></article>')


PAGE_4N = "".join([
    _article("past", "/broomfield-events/2026/9/14/broncos-touchdown-club-pxc3t-ge3sj-by7fb-cb7rk-lzw2m-yc7kx", "Broncos Touchdown Club",
             "20261127T200000Z/20261127T230000Z"),
    _article("upcoming", "/broomfield-events/2025/9/7/book-swap-ke4gl-xdbs8-bwmys-s43k4-54d6b-yrs3f", "Book Swap", "20261206T190000Z/20261206T210000Z"),
    _article("upcoming", "/broomfield-events/2026/11/26/closed-for-thanksgiving-t4pf2", "Closed For Christmas", "20261225T180000Z/20261226T050000Z"),
])
URL_4N = "https://www.4nosesbrewing.com/broomfield-events"


def _sq(page=PAGE_4N):
    return json.dumps({"page_url": URL_4N, "venue_label": "4 Noses Brewing Company", "html": page}).encode()


def test_squarespace_upcoming_event_with_local_times_and_own_link():
    rows = h.parse_squarespace("four_noses_broomfield", _sq(), TZ)
    assert [(r["title"], r["starts_at"], r["ends_at"]) for r in rows] == [("Book Swap", "2026-12-06T12:00:00-07:00", "2026-12-06T14:00:00-07:00")]
    assert rows[0]["url"] == "https://www.4nosesbrewing.com/broomfield-events/2025/9/7/book-swap-ke4gl-xdbs8-bwmys-s43k4-54d6b-yrs3f"
    assert rows[0]["venue"] == "4 Noses Brewing Company, 8855 West 116th Circle Broomfield, CO, 80021"


def test_squarespace_drops_past_and_opening_hours_notices():
    titles = [r["title"] for r in h.parse_squarespace("x", _sq(), TZ)]
    assert "Broncos Touchdown Club" not in titles and "Closed For Christmas" not in titles


@pytest.mark.parametrize("title", ["Christmas Eve Hours", "Black Friday Hours", "Closed For Staff Holiday Party"])
def test_squarespace_hours_notices_seen_on_2_dec(title):
    """The Book Swap row with ONE changed field: the title, each one a notice seen on the page 2 Dec."""
    assert h.parse_squarespace("x", _sq(PAGE_4N.replace(">Book Swap<", f">{title}<")), TZ) == []


def test_squarespace_never_requests_a_format_url(monkeypatch):
    monkeypatch.setattr(h, "_fetch", lambda cfg, headers: pytest.fail("fetched"))
    assert h.fetch_squarespace({"url": URL_4N + "?format=ical"}, {}) is None


def test_four_noses_registered_live_and_in_the_evening_register():
    assert "squarespace_events" in EVENT_SOURCE_KINDS
    assert "paused" not in SOURCES["four_noses_broomfield"]  # owner yes 2026-12-02
    assert SOURCES["four_noses_broomfield"]["url"] == URL_4N
    v = next(v for v in ROOT_CFG["evening_register"]["venues"] if v["venue_id"] == "four-noses")
    assert v["url"] == URL_4N and "format=" not in v["url"]


# --- bso_concerts -----------------------------------------------------------------------------------------------------------

BSO_PAGE = """
<p>SOLD OUT</p><p>Saturday, December 12 @ 7:30 PM – SOLD OUT</p><p>or</p><p>Sunday, December 13 @ 3:00 PM – MATINEE – SOLD OUT</p>
<p>“Music of Hope and Joy”</p><p>featuring holiday favorites from around the world, including selections from classic Christmas movies.</p>
<a class="et_pb_button" href="https://www.simpletix.com/e/holiday-movie-music-with-the-broomfield-sy-tickets-281479">TICKETS</a>
<p>Saturday, February 20, 2027 @ 7:30 PM</p><p>“Music from England”</p><p>Haydn –</p><p>London Symphony</p>
<a class="et_pb_button" href="https://www.simpletix.com/e/the-bso-presents-music-from-england-tickets-281481">TICKETS</a>
<p>MATINEE</p><p>Sunday, April 4, 2027 @ 3:00 PM</p><p>Beethoven</p><p>–</p><p>Piano Concerto No. 3</p><p>featuring Piano Soloist</p><p>Brenna Berman</p>
<a class="et_pb_button" href="https://www.simpletix.com/e/the-bso-presents-beethoven-s-piano-concert-tickets-281484">TICKETS</a>
<p>Saturday, May 22, 2027 @ 7:30 PM</p><p>“Future Stars”</p>
<a class="et_pb_button" href="https://www.simpletix.com/e/the-bso-presents-future-stars-tickets-281485">TICKETS</a>
"""
VENUE = "Broomfield Auditorium, 3 Community Park Road, Broomfield, Colorado 80020"


def _bso(today="2026-12-02"):
    raw = json.dumps({"page_url": "https://broomfieldsymphony.org/", "venue_label": VENUE, "html": BSO_PAGE, "today": today}).encode()
    return h.parse_bso("broomfield_symphony", raw, TZ)


def test_bso_every_performance_with_ticket_link_and_venue():
    rows = _bso()
    assert [(r["starts_at"], r["title"]) for r in rows] == [
        ("2026-12-12T19:30:00-07:00", "Broomfield Symphony Orchestra: Music of Hope and Joy"),
        ("2026-12-13T15:00:00-07:00", "Broomfield Symphony Orchestra: Music of Hope and Joy"),
        ("2027-02-20T19:30:00-07:00", "Broomfield Symphony Orchestra: Music from England"),
        ("2027-04-04T15:00:00-06:00", "Broomfield Symphony Orchestra: Beethoven – Piano Concerto No. 3"),
        ("2027-05-22T19:30:00-06:00", "Broomfield Symphony Orchestra: Future Stars"),
    ]
    assert all(r["venue"] == VENUE and r["url"] == "https://broomfieldsymphony.org/" for r in rows)
    assert rows[0]["raw_data"]["ticket_url"] == "https://www.simpletix.com/e/holiday-movie-music-with-the-broomfield-sy-tickets-281479"
    assert rows[0]["raw_data"].get("sold_out") and rows[1]["raw_data"].get("sold_out") and rows[1]["raw_data"].get("matinee")
    assert not rows[2]["raw_data"].get("sold_out")
    assert [bool(r["raw_data"].get("matinee")) for r in rows] == [False, True, False, True, False]  # April: MATINEE on the line before
    assert len({r["content_hash"] for r in rows}) == 5


def test_bso_a_date_without_a_year_takes_the_next_one():
    """Same page read on a later day: 'December 12' (no year) read on 2027-11-01 is December 2027."""
    assert _bso("2027-11-01")[0]["starts_at"].startswith("2027-12-12")



def test_bso_registered_and_live_after_the_owner_said_yes():
    assert "bso_concerts" in EVENT_SOURCE_KINDS
    assert "paused" not in SOURCES["broomfield_symphony"]  # owner yes 2026-12-02
    assert SOURCES["broomfield_symphony"]["venue_label"] == VENUE
