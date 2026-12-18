"""Visit Brookings ("chamber") JSON-LD fallback (owner 2026-12-01): when ?ical=1 answers 200 with an empty body (26-28 Nov), the events
come from schema.org Event JSON-LD on /events/ page 1 instead; deterministic parsing only. visitbrookingssd.com/events/ is llm_excluded
(robots.txt: GPTBot Disallow /events/) and this repo is public, so the fixture is SYNTHETIC (owner 2026-12-01): invented titles and
places in the page's structure (tests/fixtures/visitbrookings_events_synthetic.html; two ld+json blocks, the second repeating some
events, entity-escaped names, partial addresses, plain and dated urls). Expected values are still read from the fixture by the test."""
from __future__ import annotations

import copy
import json
import re
from datetime import datetime
from pathlib import Path

import pytest

from scrapers import event_sources as es
from scrapers.parsers.events import EventsParser
from scrapers.polite_fetch import Fetched
from db.db import content_hash

PAGE = (Path(__file__).resolve().parent / "fixtures" / "visitbrookings_events_synthetic.html").read_bytes()
TZ = "America/Chicago"
ICAL = "https://visitbrookingssd.com/events/?ical=1"
FALLBACK = "https://visitbrookingssd.com/events/"
SOURCE = {"name": "chamber", "kind": "ical", "url": ICAL, "jsonld_fallback_url": FALLBACK}


def page_events() -> list[dict]:
    """The page's own Event nodes, read straight from its ld+json blocks (the test's independent reading)."""
    out = []
    for block in re.findall(rb'<script[^>]+type="application/ld\+json"[^>]*>(.*?)</script>', PAGE, re.S):
        data = json.loads(block)
        items = data if isinstance(data, list) else data.get("@graph", [data])
        out += [n for n in items if isinstance(n, dict) and n.get("@type") == "Event"]
    return out


def distinct_events() -> list[dict]:
    """The page lists some events twice (same url and start, in its two ld+json blocks): the first of each."""
    seen, out = set(), []
    for n in page_events():
        if (n["url"], n["startDate"]) not in seen:
            seen.add((n["url"], n["startDate"]))
            out.append(n)
    return out


def test_every_event_on_the_page_becomes_one_row_with_the_pages_own_fields():
    nodes = distinct_events()
    recs = es.parse_events_jsonld("chamber", PAGE, TZ)
    assert len(page_events()) == 12 and len(nodes) == 9 and len(recs) == len(nodes)
    assert recs[0]["title"] == "SYNTHETIC Concert & Choir" and recs[1]["title"] == "SYNTHETIC Market – Winter"
    for n, r in zip(nodes, recs):
        assert r["source"] == "chamber" and r["url"] == n["url"] and r["url"].startswith("https://visitbrookingssd.com/event/")
        assert datetime.fromisoformat(r["starts_at"]) == datetime.fromisoformat(n["startDate"])
        assert datetime.fromisoformat(r["ends_at"]) == datetime.fromisoformat(n["endDate"])
        assert r["title"] and "&amp;" not in r["title"] and "&#" not in r["title"]
        uid = f"jsonld:{n['url']}#{n['startDate'][:10]}"
        assert r["raw_data"]["uid"] == uid and r["raw_data"]["via"] == "jsonld"
        assert r["content_hash"] == content_hash("events", "chamber", uid)
    assert len({r["content_hash"] for r in recs}) == len(recs)


def test_venue_is_the_feeds_own_form_name_street_city_region_zip_country():
    for n, r in zip(distinct_events(), es.parse_events_jsonld("chamber", PAGE, TZ)):
        loc = n["location"]
        addr = loc.get("address") if isinstance(loc.get("address"), dict) else {}
        parts = [loc.get("name"), addr.get("streetAddress"), addr.get("addressLocality"), addr.get("addressRegion"),
                 addr.get("postalCode"), addr.get("addressCountry")]
        expected = ", ".join(es.html_text(p) for p in parts if p and str(p).strip())
        assert r["venue"] == (expected or None)


def test_a_node_without_a_name_or_start_is_skipped():
    nodes = distinct_events()
    broken = copy.deepcopy(nodes[:3])
    del broken[0]["startDate"]          # changed: no start
    broken[1]["name"] = ""              # changed: no title
    assert [r["url"] for r in es.events_from_jsonld_nodes("chamber", broken, TZ)] == [nodes[2]["url"]]


class FakeFetcher:
    def __init__(self, answers):
        self.answers, self.calls = answers, []

    def get(self, url, params=None):
        self.calls.append(url)
        return Fetched(url, url, 200, self.answers[url])


def _with(monkeypatch, answers):
    f = FakeFetcher(answers)
    monkeypatch.setattr(es, "_fetcher", lambda cfg, headers: f)
    return f


def test_empty_feed_reads_page_one_and_still_counts_as_empty(monkeypatch):
    f = _with(monkeypatch, {ICAL: b"", FALLBACK: PAGE})
    with pytest.raises(es.EmptyBody) as got:
        es._fetch_ical(SOURCE, {"User-Agent": "ViewMediaBot (+https://brookingsview.com/contact)"})
    assert f.calls == [ICAL, FALLBACK]
    assert got.value.fallback is not None and got.value.fallback.startswith(es.JSONLD_MARKER)
    assert len(es._parse_ical("chamber", got.value.fallback, TZ)) == 9


def test_a_feed_with_content_never_touches_the_page(monkeypatch):
    f = _with(monkeypatch, {ICAL: b"BEGIN:VCALENDAR\r\nEND:VCALENDAR\r\n"})
    es._fetch_ical(SOURCE, {"User-Agent": "x"})
    assert f.calls == [ICAL]


@pytest.mark.parametrize("bad", ["https://visitbrookingssd.com/events/page/2/", "https://visitbrookingssd.com/events/?eventDate=2026-12-05",
                                 "https://visitbrookingssd.com/?paged=2", "https://example.org/events/"])
def test_the_fallback_never_reads_a_disallowed_or_foreign_address(monkeypatch, bad):
    f = _with(monkeypatch, {ICAL: b"", bad: PAGE})
    with pytest.raises(es.EmptyBody) as got:
        es._fetch_ical({**SOURCE, "jsonld_fallback_url": bad}, {"User-Agent": "x"})
    assert f.calls == [ICAL] and got.value.fallback is None


def test_a_source_without_a_fallback_url_is_unchanged(monkeypatch):
    f = _with(monkeypatch, {ICAL: b""})
    with pytest.raises(es.EmptyBody) as got:
        es._fetch_ical({k: v for k, v in SOURCE.items() if k != "jsonld_fallback_url"}, {"User-Agent": "x"})
    assert f.calls == [ICAL] and got.value.fallback is None


def test_events_parser_keeps_the_fallback_rows_and_reports_the_empty_feed(monkeypatch):
    _with(monkeypatch, {ICAL: b"", FALLBACK: PAGE})
    p = EventsParser({"town_id": "brookings_sd", "timezone": TZ}, {"sources": [SOURCE]})
    fetched = p.fetch()
    assert fetched.docs_last_error == f"{es.EMPTY_BODY_PREFIX}chamber"
    assert len(p.parse(fetched)) == 9


# --- one identity per event across the feed and the page (no duplicate rows when the feed comes back) ---------------------------
class Conn:
    def __init__(self, rows):
        self.rows, self.sql = rows, []

    def execute(self, sql, params=None):
        self.sql.append((sql, params))
        return self

    def fetchall(self):
        return self.rows


def test_a_page_row_takes_the_identity_of_the_feed_row_with_the_same_url_and_day():
    rec = es.parse_events_jsonld("chamber", PAGE, TZ)[0]
    day = datetime.fromisoformat(rec["starts_at"]).date()
    stored = ("feed-hash-of-that-row", "feed-uid-of-that-row")      # technical ids, not data
    conn = Conn([(rec["url"], datetime.fromisoformat(rec["starts_at"]), *stored)])
    p = EventsParser({"town_id": "brookings_sd", "timezone": TZ}, {"sources": [SOURCE]})
    out = p.before_upsert(conn, [copy.deepcopy(rec)])
    assert out[0]["content_hash"] == "feed-hash-of-that-row" and out[0]["raw_data"]["uid"] == "feed-uid-of-that-row"
    assert out[0]["raw_data"]["page_uid"] == rec["raw_data"]["uid"]
    sql, params = conn.sql[0]
    assert "source = %s" in sql and params[:2] == ("brookings_sd", "chamber")


def test_rows_of_other_sources_and_unmatched_rows_are_untouched():
    rec = es.parse_events_jsonld("chamber", PAGE, TZ)[0]
    other = {**copy.deepcopy(rec), "source": "sdsu"}
    p = EventsParser({"town_id": "brookings_sd", "timezone": TZ}, {"sources": [SOURCE]})
    out = p.before_upsert(Conn([]), [copy.deepcopy(rec), other])
    assert out[0]["content_hash"] == rec["content_hash"] and out[1] == other


def test_the_runner_calls_before_upsert_between_parse_and_upsert():
    import inspect
    from scrapers import runner
    src = inspect.getsource(runner)
    i_parse, i_hook, i_upsert = src.index("records = parser.parse(fetched)"), src.index('getattr(parser, "before_upsert", None)'), src.index("db.upsert_records(")
    assert i_parse < i_hook < i_upsert


def test_the_previous_chamber_feed_had_page_one_as_its_fallback():
    """Until 18 Dec 2026 chamber was ICAL + FALLBACK; it now reads growthalliance.org (tests/test_jsonld_pages.py) and names the old
    feed in previous_urls for the model gate."""
    cfg = json.loads((Path(__file__).resolve().parent.parent / "configs" / "brookings_sd.json").read_text(encoding="utf-8"))
    chamber = next(s for s in cfg["data_sources"]["events"]["sources"] if s.get("name") == "chamber")
    assert chamber["previous_urls"] == [ICAL] and "jsonld_fallback_url" not in chamber
    assert es._fallback_ok(FALLBACK, ICAL)


def test_the_same_occurrence_matches_with_or_without_the_urls_date_segment():
    # The feed and the page name a recurring event's occurrence either /event/<slug>/<YYYY-MM-DD>/ (sometimes + /N/) or /event/<slug>/;
    # the key already holds the day, so the url is compared without that segment. Changed field: the stored row's url gets the
    # occurrence's own date segment.
    rec = next(r for r in es.parse_events_jsonld("chamber", PAGE, TZ) if not re.search(r"/\d{4}-\d{2}-\d{2}/(\d+/)?$", r["url"]))
    day = datetime.fromisoformat(rec["starts_at"]).date()
    for dated in (f"{rec['url']}{day.isoformat()}/", f"{rec['url']}{day.isoformat()}/2/"):
        conn = Conn([(dated, datetime.fromisoformat(rec["starts_at"]), "feed-hash", "feed-uid")])
        p = EventsParser({"town_id": "brookings_sd", "timezone": TZ}, {"sources": [SOURCE]})
        assert p.before_upsert(conn, [copy.deepcopy(rec)])[0]["content_hash"] == "feed-hash", dated
    assert es.occurrence_url("https://visitbrookingssd.com/event/x/2026-12-05/2/") == "https://visitbrookingssd.com/event/x/"
