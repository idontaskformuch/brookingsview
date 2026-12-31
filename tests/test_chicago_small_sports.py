"""scrapers/chicago_small_sports.py (owner 28 Dec 2026). Pages: tests/fixtures/small_sports_2026-12-28 (as fetched that day; text, tags and the
links the parsers read). Rows: site/src/lib/fixtures/small-sports-2026-12-28.json, which the site's tests read too."""
import json
from datetime import date, datetime, timezone
from pathlib import Path

import pytest

from scrapers import chicago_small_sports as ss

ROOT = Path(__file__).resolve().parent.parent
PAGES = ROOT / "tests" / "fixtures" / "small_sports_2026-12-28"
ROWS = {s["source_id"]: s["rows"] for s in json.loads((ROOT / "site/src/lib/fixtures/small-sports-2026-12-28.json").read_text(encoding="utf-8"))}
TODAY = date(2026, 12, 28)
S3 = "https://s3leagues.com/winter-leagues/"
FILES = {ss.HABETLER: "habetler-home", ss.S3: "s3-bowling", ss.BETTEROFF: "bob-chicago", ss.ROLLERS: "wcr-events", ss.CCC: "ccc-learn",
         S3 + "sunday-waveland-bowl-bowling/": "s3-sun", S3 + "tuesday-whirlyball-bowling/": "s3-tue", S3 + "wednesday-whirlyball-bowling/": "s3-wed",
         "https://betteroffbowling.com/seasons/2487-Chicago": "bob-sun", "https://betteroffbowling.com/seasons/2486-Chicago": "bob-wed",
         **{ss.CCC_MONTH.format(date(2027, m, 1)): f"ccc-cal-0{m}" for m in (1, 2, 3)}}


def page(url: str) -> str:
    return (PAGES / f"{FILES[url]}.html").read_text(encoding="utf-8")


def parse(source: str, get=page, today: date = TODAY) -> list[dict]:
    return ss.SOURCES[source][1](get, today)


@pytest.mark.parametrize("source, count", [("habetler", 22), ("s3", 3), ("betteroff", 2), ("windy-rollers", 3), ("ccc", 5)])
def test_every_row_of_the_pages(source, count):
    rows = parse(source)
    assert len(rows) == count and rows == ROWS[source]


def test_only_the_winter_rows_of_s3():
    """The page has two rows LATE FALL/EARLY WINTER that say "Returns November 2027!"."""
    assert [(r["start"], r["end"]) for r in parse("s3")] == [("2027-02-07", "2027-03-21"), ("2027-02-02", "2027-03-09"), ("2027-02-03", "2027-03-10")]


def test_no_row_says_that_there_is_room():
    """S3's pages say "SOLD OUT" and "There's still space", Better Off Bowling's "Limited Availability!"."""
    text = json.dumps(ROWS).lower()
    assert not [w for w in ("sold", "space", "spot", "availab", "open") if w in text]


def test_a_date_that_is_not_the_leagues_weekday_is_a_bad_read():
    def get(url):
        return page(url).replace("Sunday, February 7th", "Sunday, February 8th")  # changed: the day, now a Monday
    with pytest.raises(ss.BadRead):
        parse("s3", get)


@pytest.mark.parametrize("source", list(ss.SOURCES))
def test_another_page_is_a_bad_read(source):
    class Fetcher:
        def get(self, url):
            return type("Got", (), {"status": 200, "body": b"<html><p>We are moving to a new site.</p></html>"})()
    with pytest.raises(ss.BadRead):
        ss.read(source, Fetcher(), TODAY)


def test_a_night_and_a_class_that_are_over_are_not_stored():
    assert [r["date"] for r in parse("windy-rollers", today=date(2027, 1, 17))] == ["2027-02-13", "2027-03-13"]
    assert [r["date"] for r in parse("ccc", today=date(2027, 2, 7))] == ["2027-02-13", "2027-03-13"]


def test_less_than_half_of_the_stored_rows_is_a_bad_read():
    """Owner 28 Dec 2026, as for the park sports; what is over does not count."""
    rows = ROWS["habetler"]
    ss.check_against_stored(rows[:11], rows, "2026-12-28")
    with pytest.raises(ss.BadRead):
        ss.check_against_stored(rows[:10], rows, "2026-12-28")
    ss.check_against_stored([], ROWS["windy-rollers"], "2027-03-14")
    with pytest.raises(ss.BadRead):
        ss.check_against_stored([], ROWS["windy-rollers"], "2027-01-01")


def test_a_price_or_an_hour_that_is_not_there_is_left_out():
    rows = parse("s3", lambda url: page(url).replace("PER BOWLER", "").replace("$675", ""))  # changed: no price on the pages
    assert len(rows) == 3 and not any("fee" in r for r in rows) and not any("team_fee" in r for r in rows)
    first, *rest = parse("ccc", lambda url: page(url).replace("06:00 PM-08:00 PM", "", ) if url.endswith("2027/01") else page(url))  # changed: no hours on 9 Jan
    assert first["date"] == "2027-01-09" and "times" not in first and all("times" in r for r in rest)


def test_a_calendar_that_is_not_read_keeps_the_stored_classes():
    def get(url):
        if "calendarMonth" in url:
            raise ss.BadRead("refused")
        return page(url)
    with pytest.raises(ss.BadRead):
        parse("ccc", get)


def test_five_requests_a_run_to_the_curling_club_at_most(monkeypatch):
    monkeypatch.setattr(ss, "CCC_MONTHS", 2)  # changed: two months, so that the fixture's March is one too many
    asked = []
    rows = parse("ccc", lambda url: asked.append(url) or page(url))
    assert len(asked) == 3 and [("times" in r) for r in rows] == [True, True, True, True, False]


def test_weekly():
    now = datetime(2026, 12, 29, 0, 17, tzinfo=timezone.utc)  # Tuesday
    assert ss.due("s3", None, now) and ss.due("s3", datetime(2026, 12, 28, 10, 0, tzinfo=timezone.utc), now)
    assert not ss.due("s3", datetime(2026, 12, 28, 12, 17, tzinfo=timezone.utc), now)


def test_the_curling_club_is_read_once_a_week_on_tuesday_also_after_a_failure():
    read = datetime(2026, 12, 28, 10, 26, tzinfo=timezone.utc)  # its first reading, a Monday
    at = lambda d, h: datetime(2026 if d > 20 else 2027, 12 if d > 20 else 1, d, h, 30, tzinfo=timezone.utc)
    assert [ss.due("ccc", read, t) for t in (at(28, 12), at(28, 18), at(29, 6), at(29, 12), at(29, 18), at(30, 0), at(30, 6), at(4, 18), at(5, 12))] == [
        False, False, False, True, True, False, False, False, True]
    assert not ss.due("ccc", at(29, 12), at(29, 18))


def test_the_price_of_a_full_team_is_not_there_when_those_places_are_gone():
    """S3's Sunday page: "$595 / FULL TEAM SPOTS ARE SOLD OUT FOR THIS LEAGUE."; Tuesday and Wednesday have the price alone."""
    assert [r.get("team_fee") for r in parse("s3")] == [None, 675, 675]


DRBOWL_PAGE = (PAGES / "drbowl-leagues-2026-12-31.html").read_text(encoding="utf-8")
DRBOWL_ROWS = [
    {"sport": "bowling", "name": "Thursday Trios", "weekday": 4, "times": ["22:00"], "start": "2027-01-07", "over": "2027-04-29", "team_size": 3, "week_fee": 30,
     "venue": "Diversey River Bowl", "address": "2211 W. Diversey Pkwy", "zip": "60647", "url": ss.DRBOWL},
    {"sport": "bowling", "name": "Sunday Mixed", "weekday": 0, "times": ["18:30"], "start": "2027-01-10", "over": "2027-05-02", "team_size": 4, "week_fee": 30,
     "venue": "Diversey River Bowl", "address": "2211 W. Diversey Pkwy", "zip": "60647", "url": ss.DRBOWL}]


def test_diversey_river_bowl_only_what_it_said_yes_to():
    """Written yes 28 Dec 2026: name, day, time, start date, team size and price. `over` is ours and never shown."""
    assert ss.drbowl(lambda url: DRBOWL_PAGE, date(2026, 12, 31)) == DRBOWL_ROWS


def test_diversey_river_bowl_a_season_that_is_over_is_gone_though_the_page_still_has_it():
    assert [r["name"] for r in ss.drbowl(lambda url: DRBOWL_PAGE, date(2027, 4, 30))] == ["Sunday Mixed"]


def test_diversey_river_bowl_is_asked_on_mondays_and_never_twice_a_day():
    at = lambda d, h: datetime(2027, 1, d, h, 17, tzinfo=timezone.utc)  # 4 Jan 2027 is a Monday; the runs are 00:17 and 12:17
    assert [ss.due("drbowl", None, t) for t in (at(4, 0), at(4, 12), at(5, 0), at(5, 12), at(11, 12))] == [False, True, False, False, True]


def test_sources_that_may_not_be_read():
    code = " ".join(url for url, _ in ss.SOURCES.values())
    assert not [h for h in ("leaguesecretary", "timberlanesbowl", "wavelandbowl", "windycitycurling") if h in code]
