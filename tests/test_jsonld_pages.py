"""kind jsonld_page (scrapers/jsonld_pages.py, owner 2026-12-18): Brookings "chamber" and SDSU Club Hockey from growthalliance.org/events/.

Fixtures are the REAL pages read 2026-12-18 (PoliteFetcher evidence, .claude/evidence/brookings-growthalliance-2026-12-18/), trimmed to
their ld+json blocks and rel=next anchor (tests/fixtures/growthalliance/). growthalliance.org's robots.txt has no AI-bot group, so the
pages are not llm_excluded. Expected values are read from the fixtures; the one SYNTHETIC case (a July date) is a real row with only its
dates changed, marked where it is made.

Born from: the site's JSON-LD labels local wall-clock times +00:00 (WordPress set to UTC+0). Read as UTC, "Winter Farmers Market"
(9:00 am on the page) became 3:00 am, and the six SDSU Club Hockey games stored 10 Dec 2026 (sport_events 9482-9487) are six hours early.
"""
from __future__ import annotations

import copy
import json
from datetime import date, datetime
from pathlib import Path
from zoneinfo import ZoneInfo

import pytest

from scrapers import event_sources as es
from scrapers import jsonld_pages as jp

FIX = Path(__file__).parent / "fixtures" / "growthalliance"
PAGE1 = (FIX / "events_page1_2026-12-18.html").read_bytes()
PAGE2 = (FIX / "events_list_page2_2026-12-18.html").read_bytes()
ROBOTS = (Path(__file__).parent / "fixtures" / "robots" / "growthalliance.txt").read_text(encoding="utf-8")
FIRST = "https://growthalliance.org/events/"
P2 = "https://growthalliance.org/events/list/page/2/"
P3 = "https://growthalliance.org/events/list/page/3/"
TZ = "America/Chicago"
CHI = ZoneInfo(TZ)
TODAY = date(2026, 12, 18)
CFG = json.loads((Path(__file__).parent.parent / "configs" / "brookings_sd.json").read_text(encoding="utf-8"))


class Site:
    def __init__(self, pages=None):
        self.pages = {FIRST: PAGE1, P2: PAGE2} if pages is None else pages
        self.urls: list[str] = []

    def get(self, url):
        self.urls.append(url)
        got = self.pages.get(url)
        if isinstance(got, Exception):
            raise got
        return got


def node(page: bytes, name: str) -> dict:
    return next(n for n in es._jsonld_nodes(page) if n.get("@type") == "Event" and es.html_text(n.get("name")) == name)


def local(iso: str) -> str:
    return datetime.fromisoformat(iso).astimezone(CHI).strftime("%Y-%m-%d %H:%M")


# --- paging -----------------------------------------------------------------------------------------------------------------------

def test_the_fixtures_are_the_pages_as_read():
    assert jp.next_page_url(PAGE1, FIRST) == P2 and jp.next_page_url(PAGE2, FIRST) == P3
    assert node(PAGE1, "Winter Farmers Market")["startDate"] == "2026-12-19T09:00:00+00:00"


def test_reads_page_two_to_cover_thirty_days_and_stops_there():
    site = Site()
    got = jp.read_pages(FIRST, site.get, today=TODAY, log=lambda _: None)
    # page 1 ends 1 Jan (< 17 Jan); page 2 ends 30 Jan (>= 17 Jan): page 3 is never asked for
    assert site.urls == [FIRST, P2] and got.pages == 2 and not got.complete
    assert got.last_day == date(2027, 1, 30)


def test_a_short_horizon_reads_page_one_only():
    site = Site()
    got = jp.read_pages(FIRST, site.get, today=TODAY, horizon_days=10, log=lambda _: None)
    assert site.urls == [FIRST] and got.last_day == date(2027, 1, 1)


def test_max_pages_caps_the_reading():
    site = Site({FIRST: PAGE1, P2: PAGE2})
    got = jp.read_pages(FIRST, site.get, today=TODAY, horizon_days=365, max_pages=2, log=lambda _: None)
    assert site.urls == [FIRST, P2] and got.pages == 2


def test_a_later_page_failing_keeps_page_one_and_page_one_failing_raises():
    got = jp.read_pages(FIRST, Site({FIRST: PAGE1, P2: RuntimeError("503")}).get, today=TODAY, log=lambda _: None)
    assert got.pages == 1 and got.last_day == date(2027, 1, 1)
    got = jp.read_pages(FIRST, Site({FIRST: PAGE1, P2: None}).get, today=TODAY, log=lambda _: None)
    assert got.pages == 1
    with pytest.raises(RuntimeError):
        jp.read_pages(FIRST, Site({FIRST: RuntimeError("410")}).get, today=TODAY, log=lambda _: None)
    assert jp.read_pages(FIRST, Site({FIRST: None}).get, today=TODAY, log=lambda _: None).pages == 0


@pytest.mark.parametrize("href", ["https://example.org/events/list/page/2/", "http://growthalliance.org/events/list/page/2/",
                                  "https://growthalliance.org/events/list/page/2/?eventDate=2027-01-01",
                                  "https://growthalliance.org/news/page/2/", "https://growthalliance.org/events/list/"])
def test_only_a_same_host_page_path_without_query_is_followed(href):
    page = PAGE1.replace(P2.encode() + b'" class="page-next"', href.encode() + b'" class="page-next"')
    assert page != PAGE1 and jp.next_page_url(page, FIRST) is None


# --- times ------------------------------------------------------------------------------------------------------------------------

def test_real_december_row_keeps_its_wall_clock_in_cst():
    """Real row: 'Winter Farmers Market', page 1, 19 Dec 2026 9:00 am - 12:00 pm on the page, JSON-LD +00:00."""
    n = node(PAGE1, "Winter Farmers Market")
    [out] = jp.localize([n], TZ, True)
    assert out["startDate"] == "2026-12-19T09:00:00-06:00" and out["endDate"] == "2026-12-19T12:00:00-06:00"
    [as_utc] = jp.localize([n], TZ, False)   # without the flag: +00:00 is UTC, the old reading (3:00 am)
    assert local(as_utc["startDate"]) == "2026-12-19 03:00"


def test_synthetic_july_date_takes_cdt():
    n = copy.deepcopy(node(PAGE1, "Winter Farmers Market"))
    n["startDate"], n["endDate"] = "2027-07-17T09:00:00+00:00", "2027-07-17T12:00:00+00:00"   # SYNTHETIC: only the dates changed
    [out] = jp.localize([n], TZ, True)
    assert out["startDate"] == "2027-07-17T09:00:00-05:00" and out["endDate"] == "2027-07-17T12:00:00-05:00"


def test_other_offsets_are_converted_not_relabelled():
    n = copy.deepcopy(node(PAGE1, "Winter Farmers Market"))
    n["startDate"] = "2026-12-19T09:00:00-06:00"   # changed: an explicit local offset
    assert jp.localize([n], TZ, True)[0]["startDate"] == "2026-12-19T09:00:00-06:00"


def test_all_day_event_ends_at_the_next_local_midnight():
    """Real row: 'Winter Classic Jr Gold B', page 1, 1-3 Jan 2027 (the page shows dates only), JSON-LD 00:00:00 - 23:59:59."""
    n = node(PAGE1, "Winter Classic Jr Gold B")
    assert n["endDate"].startswith("2027-01-03T23:59:59")
    [out] = jp.localize([n], TZ, True)
    assert out["startDate"] == "2027-01-01T00:00:00-06:00" and out["endDate"] == "2027-01-04T00:00:00-06:00"


# --- events kind ------------------------------------------------------------------------------------------------------------------

def test_chamber_is_configured_as_jsonld_page_on_growthalliance():
    src = next(s for s in CFG["data_sources"]["events"]["sources"] if s.get("name") == "chamber")
    assert (src["kind"], src["url"], src["jsonld_offset_is_local"], src["horizon_days"]) == ("jsonld_page", FIRST, True, 30)
    assert "jsonld_fallback_url" not in src and "jsonld_page" in es.EVENT_SOURCE_KINDS


def test_events_kind_reads_both_pages_into_rows_with_local_times(monkeypatch):
    site = Site()
    monkeypatch.setattr(es, "_get", lambda fetcher, cfg, url, params=None: site.get(url))
    monkeypatch.setattr(es, "_fetcher", lambda cfg, headers: None)
    monkeypatch.setattr(jp, "datetime", type("D", (datetime,), {"now": staticmethod(lambda tz=None: datetime(2026, 12, 18, 21, tzinfo=tz))}))
    src = next(s for s in CFG["data_sources"]["events"]["sources"] if s.get("name") == "chamber")
    blob = es.EVENT_SOURCE_KINDS["jsonld_page"].fetch(src, {"User-Agent": "x"})
    assert site.urls == [FIRST, P2]
    recs = es.EVENT_SOURCE_KINDS["jsonld_page"].parse("chamber", blob, TZ)
    expected = {(n["url"], n["startDate"]) for p in (PAGE1, PAGE2) for n in es._jsonld_nodes(p) if n.get("@type") == "Event"}
    assert len(recs) == len(expected) == 24
    by_title = {r["title"]: r for r in recs}
    market = by_title["Winter Farmers Market"]
    assert market["starts_at"] == "2026-12-19T09:00:00-06:00" and market["url"].startswith("https://growthalliance.org/event/")
    assert market["raw_data"]["uid"] == f"jsonld:{market['url']}#2026-12-19" and market["source"] == "chamber"
    for r in recs:   # every stored time is the page's own clock in Brookings
        n = next(n for p in (PAGE1, PAGE2) for n in es._jsonld_nodes(p) if n.get("url") == r["url"] and es.html_text(n.get("name")) == r["title"])
        assert local(r["starts_at"]) == n["startDate"][:16].replace("T", " ")


# --- sports -----------------------------------------------------------------------------------------------------------------------

def hockey_source():
    return next(s for s in CFG["sports"]["sources"] if s["program"] == "sdsu-club-hockey")


def run_hockey():
    from sports import adapters
    from sports.adapters import visitbrookings
    from sports.http import PoliteHttp
    pages = {FIRST: PAGE1.decode("utf-8"), P2: PAGE2.decode("utf-8")}
    urls: list[str] = []

    def get(url, ua):
        urls.append(url)
        if url.endswith("/robots.txt"):
            return 200, ROBOTS
        return (200, pages[url]) if url in pages else (404, "")
    http = PoliteHttp("UA-test", get=get, sleep=lambda s: None, clock=lambda: 0.0)
    return visitbrookings.fetch_pages(adapters.merged_params(hockey_source()), http, today=TODAY), urls


def test_club_hockey_games_from_the_pages_at_their_local_times():
    rows, urls = run_hockey()
    assert urls == ["https://growthalliance.org/robots.txt", FIRST, P2]
    got = {(e.away_name, e.start_at.astimezone(CHI).strftime("%Y-%m-%d %H:%M")) for e in rows}
    # the titles on page 2, 15-30 Jan: "vs Minnesota State University Moorhead Dragons" (x2; its url still says "-vs-jamestown"),
    # "vs Augustana", "vs St. Thomas" (x2)
    expected = {(es.html_text(n["name"]).split(" vs ", 1)[1], n["startDate"][:16].replace("T", " "))
                for n in es._jsonld_nodes(PAGE2) if n.get("@type") == "Event" and es.html_text(n.get("name")).startswith("Jacks Club Hockey vs ")}
    assert got == expected and ("Minnesota State University Moorhead Dragons", "2027-01-15 19:30") in got and len(rows) == 5
    assert all(e.problems() == [] and e.home_program_id == "sdsu-club-hockey" for e in rows)
    assert rows.identity_by_url and rows.unread == []
    assert rows.read_until == datetime(2027, 1, 30, tzinfo=CHI)


def test_the_stored_six_hours_early_row_is_adopted_and_corrected():
    """Real stored row sport_events 9482: source_uid visitbrookings:1985:2027-01-15, url .../jacks-club-hockey-vs-jamestown/,
    away_name 'Jamestown', start_at 2027-01-15 19:30 UTC (= 1:30 pm CST, written 10 Dec from the UTC+0 feed). The page now says 7:30 pm
    and 'vs Minnesota State University Moorhead Dragons' under the same url: the row is adopted by url + day and takes the page's facts."""
    from sports import store

    class Cur:
        def execute(self, *a):
            pass

        def fetchall(self):
            return [("visitbrookings:1985:2027-01-15", "https://growthalliance.org/event/jacks-club-hockey-vs-jamestown/",
                     datetime.fromisoformat("2027-01-15T19:30:00+00:00"))]
    rows, _ = run_hockey()
    assert store.adopt_stored_uids(Cur(), "brookings_sd", "internal", ["sdsu-club-hockey"], rows) == 1
    [game] = [e for e in rows if e.source_uid == "visitbrookings:1985:2027-01-15"]
    assert game.start_at.astimezone(CHI).strftime("%Y-%m-%d %H:%M") == "2027-01-15 19:30"
    assert game.away_name == "Minnesota State University Moorhead Dragons"


def test_games_past_the_pages_read_are_not_judged_missing():
    """Real stored row sport_events 9487 (vs Mankato, 13 Feb 2027) lies past page 2: never missed or withdrawn on this run's account."""
    from sports import withdraw
    rows, _ = run_hockey()
    later = withdraw.Known(id=9487, source_uid="visitbrookings:2022:2027-02-13", program_id="sdsu-club-hockey", sport="hockey", gender=None,
                           start_at=datetime.fromisoformat("2027-02-13T11:00:00+00:00"), status="scheduled", withdrawn=False, missed_runs=0,
                           home_program_id="sdsu-club-hockey", home_name=None, away_program_id=None, away_name="Mankato")
    now = datetime(2026, 12, 18, 21, tzinfo=CHI)
    unjudged = withdraw.plan([later], list(rows), now)
    assert 9487 in unjudged.missed + unjudged.withdraw   # without the horizon the 13 Feb game counts as missing
    judged = withdraw.plan([later], list(rows), now, until=rows.read_until)
    assert (judged.missed, judged.withdraw, judged.warnings) == ([], [], [])


def test_template_meta_for_a_page_row_has_venue_and_no_guessed_cost():
    """Real row 'Santa Visits McCrory Gardens' (page 1, 20-23 Dec): a gated row's template meta (ai_pipeline/structured_meta.py)."""
    from ai_pipeline import structured_meta
    [rec] = [r for r in es.events_from_jsonld_nodes("chamber", jp.localize(es._jsonld_nodes(PAGE1), TZ, True), TZ)
             if r["title"] == "Santa Visits McCrory Gardens"]
    meta = structured_meta.meta_from_source(rec, "jsonld_page", CHI)
    assert meta["venue"] == rec["venue"] and meta["venue"].startswith("McCrory Gardens")
    assert "when" in meta and "cost" not in meta
