"""scrapers/chicago_calendars.py (owner 26 Dec 2026). Pages: cut from the clubs' own of that day (tests/fixtures/chicago_calendars)."""
from datetime import date
from pathlib import Path

import pytest

from scrapers import chicago_calendars as cc
from scrapers.polite_fetch import Fetched, Refused

DIR = Path(__file__).parent / "fixtures" / "chicago_calendars"
TODAY = date(2026, 12, 26)
VENUES = {
    "green_mill": {"venue_id": "green-mill", "name": "Green Mill", "reader": "green_mill", "url": "https://greenmilljazz.com/calendar/"},
    "legends": {"venue_id": "l", "name": "Buddy Guy's Legends", "reader": "legends", "url": "https://buddyguy.com/"},
    "andys": {"venue_id": "a", "name": "Andy's Jazz Club", "reader": "andys", "url": "https://andysjazzclub.com/music-calendar/"},
    "rosas": {"venue_id": "r", "name": "Rosa's Lounge", "reader": "rosas", "url": "https://www.rosaslounge.com/events"},
    "lincoln_hall": {"venue_id": "s", "name": "Lincoln Hall", "reader": "lincoln_hall", "url": "https://lh-st.com/"},
}


class Fetcher:
    def __init__(self, answer):
        self.answer = answer

    def get(self, url):
        return self.answer if isinstance(self.answer, Refused) else Fetched(url, url, 200, self.answer.encode())


def read(name, text=None):
    return cc.read_calendar(VENUES[name], Fetcher(text or (DIR / f"{name}.html").read_text(encoding="utf-8")), TODAY)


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


def test_andys_sets_of_one_artist_are_one_row_and_the_late_set_of_another_is_its_own():
    cal = read("andys")
    assert rows(cal, "2026-12-28") == [("Shout Section Big Band", ["18:00", "20:15"])]
    assert rows(cal, "2026-12-30") == [("Charles Heath", ["18:00", "20:15"]), ("Markus Rutz", ["22:30"])]
    assert rows(cal, "2026-12-31") == [] and len(cal.left_out) == 3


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


def test_lincoln_hall_the_card_names_the_room_and_not_everything_is_music():
    cal = read("lincoln_hall")
    got = {s.title: (s.venue, s.group) for s in cal.shows}
    assert got["Neptune's Core"] == ("Lincoln Hall", cc.MUSIC) and got["Camp Edwards"] == ("Schubas", cc.MUSIC)
    assert got["Schubas Open Mic"] == ("Schubas (Upstairs)", cc.COMEDY) and got["Clark Street Jams"][1] == cc.CLUBS
    assert got["Mr. Dave Baby Rave"][1] == cc.FAMILY
    assert "TNK 2027 Kick-off Party" not in got


@pytest.mark.parametrize("answer,status", [
    (Refused("u", "403", link_only=True), "skipped"),
    ("<title>Green Mill</title><body>no calendar here</body>", "skipped"),
    ("<title>Best online casino</title><body></body>", "flagged"),
])
def test_a_page_that_cannot_be_read_never_looks_like_an_empty_programme(answer, status):
    assert cc.read_calendar(VENUES["green_mill"], Fetcher(answer), TODAY).status == status


def test_no_description_or_picture_is_kept():
    assert set(cc.Show.__dataclass_fields__) == {"title", "day", "times", "venue", "url", "sold_out", "group"}
