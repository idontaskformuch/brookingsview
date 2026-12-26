"""scrapers/chicago_calendars.py (owner 26 Dec 2026). Pages: cut from the clubs' own of that day (tests/fixtures/chicago_calendars)."""
import json
from datetime import date, datetime, timezone
from pathlib import Path

import pytest

from scrapers import chicago_calendars as cc
from scrapers.polite_fetch import POST_ALLOWLIST, Fetched, Refused
from scripts import refresh_club_calendars as refresh

DIR = Path(__file__).parent / "fixtures" / "chicago_calendars"
TODAY = date(2026, 12, 26)
VENUES = {
    "green_mill": {"venue_id": "green-mill", "name": "Green Mill", "reader": "green_mill", "url": "https://greenmilljazz.com/calendar/"},
    "legends": {"venue_id": "l", "name": "Buddy Guy's Legends", "reader": "legends", "url": "https://buddyguy.com/"},
    "rosas": {"venue_id": "r", "name": "Rosa's Lounge", "reader": "rosas", "url": "https://www.rosaslounge.com/events"},
    "lincoln_hall": {"venue_id": "s", "name": "Lincoln Hall", "reader": "lincoln_hall", "url": "https://lh-st.com/", "rooms": ["Lincoln Hall"]},
    "schubas": {"venue_id": "s2", "name": "Schubas", "reader": "lincoln_hall", "url": "https://lh-st.com/", "rooms": ["Schubas", "Schubas (Upstairs)"]},
}


class Fetcher:
    def __init__(self, answer):
        self.answer = answer

    def get(self, url):
        return self.answer if isinstance(self.answer, Refused) else Fetched(url, url, 200, self.answer.encode())


def read(name, text=None, page=None):
    return cc.read_calendar(VENUES[name], Fetcher(text or (DIR / f"{page or name}.html").read_text(encoding="utf-8")), TODAY)


def rows(cal, day):
    return [(s.title, s.times) for s in cal.shows if s.day == date.fromisoformat(day)]


def test_green_mill_a_set_after_midnight_belongs_to_the_evening_before_and_comes_last():
    cal = read("green_mill")
    assert rows(cal, "2026-12-26") == [("PAPER MACHETE", ["15:00"]), ("JOEL PATERSON ORGAN QUARTET WITH SPECIAL GUEST OSCAR WILSON", ["20:00"]),
                                       ("RIGHTEOUS ROOSTER ORGAN TRIO", ["24:30"])]
    assert rows(cal, "2027-01-01")[-1] == ("GREEN MILL JAM SESSION WITH MARQUIS HILL", ["25:00"])


def test_green_mill_a_day_with_one_show_and_a_start_without_pm():
    assert rows(read("green_mill"), "2026-12-31") == [("NEW YEAR'S EVE BASH, BATTLE OF THE SAXES", ["20:00"])]


def test_green_mill_paper_machete_is_arts_and_the_hangover_has_no_artist():
    cal = read("green_mill")
    assert {s.title for s in cal.shows if s.group == cc.ARTS} == {"PAPER MACHETE"}
    assert "2026-12-27 LATE NIGHT HOLIDAY HANGOVER: no artist" in cal.left_out


def test_legends_year_sold_out_and_tba():
    cal = read("legends")
    assert [(s.title, s.day.isoformat(), s.times, s.sold_out) for s in cal.shows] == [
        ("DEMETRIA TAYLOR", "2026-12-26", ["21:00"], False), ("NEW YEAR'S EVE PARTY WITH MIKE WHEELER", "2026-12-31", ["20:00"], False),
        ("BUDDY GUY WITH BOBBY RUSH", "2027-01-07", ["19:30"], False), ("BUDDY GUY WITH BOBBY RUSH", "2027-01-08", ["20:30"], True)]
    assert cal.left_out == ["2027-01-03 TBA: no artist"]


class Andys:
    """The front page, the feed, one press of Load More and the New Year's Eve pages, as answered on 26 Dec 2026."""
    def __init__(self, count=11, more=0):
        self.posts, self.count, self.more = [], count, more

    def get(self, url):
        name = {cc.ANDYS_FRONT: "andys_front.html", cc.ANDYS_FEED: "andys_feed.xml"}.get(url)
        if name is None and "2nd-seating" in url:
            name = "andys_nye_2nd.html"
        return Fetched(url, url, 200, (DIR / name).read_bytes()) if name else Refused(url, "not in this test")

    def post(self, url, data):
        self.posts.append((url, data))
        html = (DIR / "andys.html").read_text(encoding="utf-8")
        return Fetched(url, url, 200, json.dumps({"html": html, "end_date": "2026-12-31", "offset": 3, "count": self.count, "has_more_event": self.more}).encode())


ANDYS = {"venue_id": "a", "name": "Andy's Jazz Club", "reader": "andys", "url": "https://andysjazzclub.com/music-calendar/"}


def test_andys_sets_of_one_artist_are_one_row_and_the_late_set_of_another_is_its_own():
    f = Andys()
    cal = cc.read_calendar(ANDYS, f, TODAY)
    assert rows(cal, "2026-12-28") == [("Shout Section Big Band", ["18:00", "20:15"])]
    assert rows(cal, "2026-12-29") == [("Tenor Time", ["18:00", "20:15"])]  # from the feed
    assert rows(cal, "2026-12-30") == [("Charles Heath", ["18:00", "20:15"]), ("Markus Rutz", ["22:30"])]
    # the button is pressed from where the feed ends, with the page's own settings
    (url, form), = f.posts
    assert url == cc.ANDYS_MORE and url in POST_ALLOWLIST and POST_ALLOWLIST[url] == 30.0
    assert (form["mec_start_date"], form["mec_offset"], form["atts[skin]"]) == ("2026-12-29", "2", "list")


def test_andys_new_years_eve_the_artist_and_the_show_time_come_from_the_events_own_page():
    cal = cc.read_calendar(ANDYS, Andys(), TODAY)
    # the 2nd seating's page is in this test: tables 7:45 PM, show 8:30 PM; the two whose pages do not answer stay out
    assert rows(cal, "2026-12-31") == [("Mario Abney & The Abney Effect", ["20:30"])]
    assert len([x for x in cal.left_out if x.startswith("2026-12-31")]) == 2


def test_andys_short_of_its_days_is_a_failed_reading_not_a_short_programme():
    assert cc.read_calendar(ANDYS, Andys(more=1), TODAY).status == "skipped"


def test_a_page_that_names_nobody_gives_no_artist():
    assert cc.on_event_page("<p>Free Jazz Set: TBA</p><p>HEADLINER: TBA – 9:00- CLOSE</p>") == (None, None)  # buddyguy.com, 3 Jan 2027
    assert cc.on_event_page("<p>Industry late night with Jason Cole.</p><p>No band but the 2nd best jukebox in Chicago</p>") == (None, None)  # Green Mill, 27 Dec


def test_rosas_closed_nights_are_no_shows_and_a_seating_listed_twice_is_one():
    cal = read("rosas")
    assert rows(cal, "2026-12-26") == [("Stephen Hull Experience", ["21:30", "23:00"])]
    assert rows(cal, "2026-12-27") == rows(cal, "2027-01-01") == []
    nye = [s for s in cal.shows if s.day == date(2026, 12, 31)]
    assert [(s.times, s.url) for s in nye] == [(["21:30"], "https://www.rosaslounge.com/shows/402095")]
    assert rows(cal, "2026-12-30")[0] == ("Giulio Brouzet – Chromatic Harmonica meets Chicago blues - Acoustic Series", ["20:30"])


def test_rosas_sold_out_only_when_every_seating_is():
    text = (DIR / "rosas.html").read_text(encoding="utf-8")
    assert "sold-out-notice" in text and "/shows/394151" in text
    one = text.replace("/shows/394151", "/shows/397163")  # EDGE: the real notice moved to the 9:30 PM seating of 26 Dec
    assert [s.sold_out for s in read("rosas", one).shows if s.day == TODAY] == [False]
    late = text.replace("/shows/394151", "/shows/394248")  # EDGE: moved to a night with one seating
    assert [s.title[:14] for s in read("rosas", late).shows if s.sold_out] == ["Giulio Brouzet"]


def test_one_calendar_three_houses_every_headliner_and_not_everything_is_music():
    schubas, hall = read("schubas", page="lincoln_hall"), read("lincoln_hall")
    got = {s.title: s.group for s in schubas.shows}
    assert got["Camp Edwards"] == cc.MUSIC and got["Schubas Open Mic"] == cc.COMEDY and got["Clark Street Jams"] == cc.CLUBS
    assert "Morris and Shea, Andrew Hoyt" in got and "TNK 2027 Kick-off Party" not in got
    assert {s.venue for s in schubas.shows} == {"Schubas"}
    got = {s.title: s.group for s in hall.shows}
    assert got["Neptune's Core"] == cc.MUSIC and got["Mr. Dave Baby Rave"] == cc.FAMILY and "Stuck, Cel Ray" in got


def test_subterranean_has_its_own_address():
    v = {x["venue_id"]: x for x in refresh.venues()}
    assert len({(x["address"], x["lat"], x["lon"]) for x in v.values()}) == len(v) == 12
    assert v["subterranean"]["url"] == "https://subt.net/events/" and v["subterranean"]["address"].startswith("2011")


def test_read_on_mondays_and_thursdays_and_a_missed_run_is_made_good():
    utc = lambda *a: datetime(2026, 12, *a, tzinfo=timezone.utc)  # noqa: E731
    read_saturday = utc(26, 15, 21)
    assert not refresh.due(read_saturday, utc(28, 0, 17)) and refresh.due(read_saturday, utc(28, 12, 17))
    assert not refresh.due(utc(28, 16), utc(30, 12, 17)) and refresh.due(utc(28, 16), utc(31, 12, 17))
    assert refresh.due(utc(24, 12), utc(29, 0, 17))  # Monday's run failed: the next one reads


def test_a_bad_reading_leaves_the_stored_shows_alone():
    class Cur:
        def __init__(self): self.sql = []
        def execute(self, sql, params=None): self.sql.append(sql)
    cur = Cur()
    refresh.write(cur, VENUES["green_mill"], cc.Calendar(status="skipped", reason="page answered 503"))
    assert len(cur.sql) == 1 and "evening_register_entries" not in cur.sql[0]


def test_what_the_owner_marked_sold_out_is_never_unset():
    class Cur:
        def __init__(self): self.calls = []
        def execute(self, sql, params=None): self.calls.append((sql, params))
    by_id = {v["venue_id"]: v for v in refresh.venues()}
    assert {k for k, v in by_id.items() if v.get("sold_out_by_hand")} == {"schubas", "lincoln-hall"}
    rave = cc.Show("Mr. Dave Baby Rave", date(2026, 12, 31), ["11:00"], "Lincoln Hall", "https://lh-st.com/shows/12-31-2026-mr-dave-baby-rave/")
    for vid, hand in (("lincoln-hall", True), ("buddy-guys-legends", False)):
        cur = Cur()
        refresh.write(cur, by_id[vid], cc.Calendar(shows=[rave]))
        sql, params = cur.calls[1]
        assert "sold_out = EXCLUDED.sold_out OR (%s AND evening_register_entries.sold_out)" in sql
        assert params[-1] is hand and params[10] is hand and sql.count("%s") == len(params)


def test_no_model_reads_these_and_the_scrape_runs_it():
    from scripts.refresh_evening_register import towns_with_register
    assert not any(v.get("reader") for t in towns_with_register() for v in t["venues"])
    text = (Path(__file__).parent.parent / ".github/workflows/chicago-scrape.yml").read_text(encoding="utf-8")
    assert "run: python -m scripts.refresh_club_calendars --apply --if-due" in text


@pytest.mark.parametrize("answer,status", [
    (Refused("u", "403", link_only=True), "skipped"),
    ("<title>Green Mill</title><body>no calendar here</body>", "skipped"),
    ("<title>Best online casino</title><body></body>", "flagged"),
])
def test_a_page_that_cannot_be_read_never_looks_like_an_empty_programme(answer, status):
    assert cc.read_calendar(VENUES["green_mill"], Fetcher(answer), TODAY).status == status


def test_no_description_or_picture_is_kept():
    assert set(cc.Show.__dataclass_fields__) == {"title", "day", "times", "venue", "url", "sold_out", "group", "why_not"}


# --- round two: Hideout, Martyrs', Metro, Beat Kitchen (pages of 26 Dec 2026) ---------------------------------------------------------

CONFIG = {v["venue_id"]: v for v in refresh.venues()}


def page(name):
    return (DIR / f"{name}.html").read_text(encoding="utf-8")


def second(venue_id, text):
    return cc.read_calendar(CONFIG[venue_id], Fetcher(text), TODAY)


class Site:
    """Beat Kitchen: the list and each event's own page."""
    def __init__(self, pages): self.pages = pages

    def get(self, url):
        return Fetched(url, url, 200, self.pages[url].encode()) if url in self.pages else Fetched(url, url, 404)


def opendate(venue_id, name):
    own = json.loads((DIR / f"{name}_events.json").read_text(encoding="utf-8"))
    return cc.read_calendar(CONFIG[venue_id], Site({CONFIG[venue_id]["url"]: page(name), **own}), TODAY)


def test_hideout_the_start_not_the_doors_and_two_shows_an_evening_are_one_row():
    cal = second("hideout", page("hideout"))
    assert rows(cal, "2026-12-27") == [("Sarah Sherman Presents: Sarah Normal Activity", ["19:00", "21:30"])]
    assert rows(cal, "2026-12-29") == [("Waco Brothers", ["20:00"])]  # doors 7 PM, the time the page shows
    assert {s.title for s in cal.shows if s.group == cc.COMEDY} == {"Sarah Sherman Presents: Sarah Normal Activity", "50 First Jokes", "Jerrod Carmichael On Stage In CHICAGO"}
    assert [s.title for s in cal.shows if s.group == cc.CLUBS] == ["Heart of Chicago Soul Club - New Year's Eve!"]
    assert "2027-01-19 CANCELED!: closed" in cal.left_out and "2027-01-06 Soup & Bread: a soup supper, not a show" in cal.left_out


def test_martyrs_doors_alone_are_no_start_time():
    cal = second("martyrs", page("martyrs"))
    assert cal.left_out == ["2026-12-31 MANWOLVES PRESENTS NYE!: doors 21:00, no start time"]
    assert rows(cal, "2026-12-26") == [("Shoe Fest Holiday Jam!", ["21:00"])]
    assert rows(cal, "2026-12-27") == [("The Hoyle Brothers", ["15:00"]), ("Julia Morrison plays Joni Mitchell", ["19:00"])]
    assert rows(cal, "2027-01-03") == [("The Hoyle Brothers", ["15:00"])]  # "Jan, 3rd": no weekday
    assert rows(cal, "2027-01-06") == [("Beat The Meatles", ["19:30"])]
    assert len({s.url for s in cal.shows}) == len(cal.shows)


def test_a_weekday_that_is_not_the_dates_hides_the_row_and_says_so():
    # the page's own row "Sat, Dec 26th" with the weekday changed, the only change
    cal = second("martyrs", page("martyrs").replace("Sat, Dec 26th - Doors 8PM", "Fri, Dec 26th - Doors 8PM"))
    assert not rows(cal, "2026-12-26") and "2026-12-26 Shoe Fest Holiday Jam!: the source says Fri, Dec 26 is a Saturday" in cal.left_out


def test_metro_sold_out_club_nights_and_rooms():
    cal = second("metro", page("metro"))
    by = {(s.title, s.day.isoformat()): s for s in cal.shows}
    assert [d for (_, d), s in by.items() if s.sold_out] == ["2027-01-07", "2027-01-13", "2027-01-27"]
    assert by["lake j", "2027-01-07"].times == ["20:30"] and by["lake j", "2027-01-07"].venue == "Metro"
    assert {t for (t, _), s in by.items() if s.group == cc.CLUBS} == {"Sparkling Queen!: New Year’s Eve", "Bowie Ball", "Format x FRQNCY", "For Frankie",
                                                                      "Can’t Feel My Face: 2010s Dance Party"}
    assert not any(t.startswith("Romare") for t, _ in by) and cal.left_out == []
    assert [(s.title, s.venue) for s in second("sleeping-village", page("metro")).shows] == [("Romare (Live)", "Sleeping Village")]


def test_metro_a_room_nobody_has_placed_is_named():
    text = page("metro").replace(">Sleeping Village<", ">Riviera Theatre<")  # the row's room, the only change
    assert "2027-02-13 Romare (Live): at Riviera Theatre, a place we have no address for" in second("metro", text).left_out


def test_beat_kitchen_the_list_has_the_doors_and_the_events_page_the_start():
    cal = opendate("beat-kitchen", "beat_kitchen")
    # a page with the doors only: the start is the same time (owner 26 Dec 2026; not at Martyrs')
    assert rows(cal, "2026-12-26") == [("Bluegrass Brunch", ["11:00"]), ("Dadderall", ["20:00"])]  # the list says 7 pm
    assert rows(cal, "2027-01-02") == [("Bluegrass Brunch", ["11:30"]), ("Charity Work", ["19:30"])]
    assert {(s.title, s.group) for s in cal.shows if s.group != cc.MUSIC} == {("Chicago Underground Comedy", cc.COMEDY),
                                                                              ("Music for the Masses: Dark 80's New Wave Nite", cc.CLUBS)}
    assert rows(cal, "2026-12-31") == [("Music for the Masses: Dark 80's New Wave Nite", ["21:00"])] and cal.left_out == []


def test_subterranean_from_its_own_site():
    cal = opendate("subterranean", "subterranean")
    assert [(s.day.isoformat(), s.title, s.times, s.group, s.sold_out) for s in cal.shows] == [
        ("2026-12-26", "CLUB SLAYYY", ["21:00"], cc.CLUBS, False), ("2026-12-27", "Chronic", ["19:00"], cc.MUSIC, False),
        ("2026-12-28", "Lower Level Industry Night", ["21:00"], cc.CLUBS, False), ("2026-12-31", "Daft Disko", ["21:00"], cc.CLUBS, False),
        ("2027-01-02", "Broken Demeanor", ["19:30"], cc.MUSIC, False), ("2027-01-02", "The 1-800s", ["20:00"], cc.MUSIC, False),
        ("2027-01-07", "alan vuong", ["20:00"], cc.MUSIC, True), ("2027-01-08", "Emo Nite", ["21:00"], cc.CLUBS, False)]
