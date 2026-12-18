"""Document-fetch visibility for legistar_v1.py's eventitems sub-fetch --
same bug/fix as escribe_v1.py's agenda/minutes/action-summary (see
tests/test_escribe_v1.py's own doc-fetch section and db.finish_run()'s
docstring): a failed eventitems request used to only reach a print(),
never scrape_runs.
"""
import json
import re
from datetime import datetime, timedelta
from pathlib import Path
from urllib.parse import parse_qs, urlparse

import pytest

from scrapers import polite_fetch as pf

from scrapers.base_parser import FetchResult
from scrapers.parsers.legistar_v1 import LegistarParser, _clean_item


ROBOTS = "https://webapi.legistar.com/robots.txt"  # 404 when read via PoliteFetcher 13 and 18 Nov 2026 (fetch-ledger)


class _FakeSession:
    """PoliteFetcher's session: route(url) -> (status, json body). Records every URL requested; robots.txt answers 404."""
    def __init__(self, route):
        self.route, self.calls = route, []

    def get(self, url, headers, timeout, allow_redirects, stream):
        self.calls.append(url)
        status, body = (404, None) if url == ROBOTS else self.route(url)

        class R:
            status_code = status
            encoding, raw = "utf-8", None
            content = json.dumps(body).encode() if body is not None else b""
            headers = {}
        R.url = url
        return R()


def _wire(monkeypatch, route, ledger=None):
    """LegistarParser._fetcher -> a real PoliteFetcher on a fake session, an in-memory log, no cache, no sleeping."""
    session = _FakeSession(route)
    ledger = ledger if ledger is not None else pf.MemoryLedger()
    monkeypatch.setattr(LegistarParser, "_fetcher", lambda self: pf.PoliteFetcher(
        "source", self.town_id, session=session, ledger=ledger, cache_dir=None, sleep=lambda s: None))
    return session


def _path(url):
    return urlparse(url).path


def _parser():
    return LegistarParser({"town_id": "brookings_sd"}, {"client_id": "fake"})


def test_fetch_counts_eventitems_failures(monkeypatch):
    events = [{"EventId": 1, "EventBodyName": "City Council", "EventDate": "2026-09-24T18:00:00"},
              {"EventId": 2, "EventBodyName": "Planning Commission", "EventDate": "2026-09-25T18:00:00"}]

    session = _wire(monkeypatch, lambda url: (200, events) if _path(url).endswith("/events") else (403, None))

    result = _parser().fetch()

    assert isinstance(result, FetchResult)
    # The first eventitems 403 is a no (CLAUDE.md 13): Refused, and no further request to the host in this run.
    assert result.docs_attempted == 1
    assert result.docs_failed == 1
    assert "refused" in result.docs_last_error
    assert [u for u in session.calls if "/eventitems" in u] == ["https://webapi.legistar.com/v1/fake/events/1/eventitems?AgendaNote=1"]


def test_fetch_counts_zero_when_no_events(monkeypatch):
    _wire(monkeypatch, lambda url: (200, []))

    result = _parser().fetch()

    assert result.docs_attempted == 0
    assert result.docs_failed == 0
    assert result.docs_last_error is None


def test_fetch_gets_votes_only_for_items_with_matter_and_flag(monkeypatch):
    """Phase 7 ('Decisions'): a vote fetch only fires for an item that has
    BOTH a real Matter attached and a set Pass/Fail flag -- procedural rows
    (no matter, no flag) never trigger one. Verified live against
    cityofbrookings 2026-10-14 that this is exactly the subset Legistar
    actually records a roll call for."""
    events = [{"EventId": 1, "EventBodyName": "City Council", "EventDate": "2026-09-24T18:00:00"}]
    items = [
        {"EventItemId": 10, "EventItemTitle": "Call to Order"},  # no matter, no flag
        {"EventItemId": 11, "EventItemTitle": "Presented", "EventItemMatterId": 500,
         "EventItemActionName": "presented"},  # matter, but no flag
        {"EventItemId": 12, "EventItemTitle": "Approved thing", "EventItemMatterId": 501,
         "EventItemPassedFlagName": "Pass"},  # matter + flag -> fetch votes
    ]
    vote_calls = []

    def route(url):
        if _path(url).endswith("/events"):
            return 200, events
        if _path(url).endswith("/eventitems"):
            return 200, items
        if "/votes" in url:
            vote_calls.append(url)
            return 200, [{"VotePersonName": "A Person", "VoteValueName": "Yes", "VoteEventItemId": 12}]
        raise AssertionError(f"unexpected url {url}")

    _wire(monkeypatch, route)

    result = _parser().fetch()

    assert vote_calls == ["https://webapi.legistar.com/v1/fake/eventitems/12/votes"]
    assert result.docs_attempted == 2  # 1 eventitems + 1 votes
    assert result.docs_failed == 0


def test_clean_item_keeps_falsy_consent_flag():
    """EventItemConsent=0 is a real, meaningful value ('not a consent item'),
    not a missing field -- must survive, unlike the `keep` tuple's fields
    (which intentionally drop falsy/empty values)."""
    item = {"EventItemId": 42, "EventItemTitle": "A thing", "EventItemConsent": 0,
            "EventItemPassedFlagName": None, "EventItemMatterId": None}
    cleaned = _clean_item(item)
    assert cleaned["EventItemId"] == 42
    assert cleaned["EventItemConsent"] is False
    assert cleaned["EventItemPassedFlagName"] is None


def test_parser_sets_update_columns_so_rescrapes_refresh_raw_data():
    """Phase 7: without this, db.upsert_records()'s default ON CONFLICT DO
    NOTHING would freeze raw_data at whatever it looked like on first
    scrape -- a real, verified bug (a one-off live rescrape produced "0
    new rows" and left raw_data unchanged before this was set)."""
    assert LegistarParser.update_columns == ["raw_data", "agenda_url", "minutes_url"]


def test_fetch_window_is_60_days(monkeypatch):
    """Widened from 30 to 60 days (Pt2 of the 2026-10-14 follow-up): p95
    outcome lag measured at ~25 days from source_snapshots history, and 45%
    of items were right-censored at the old 30-day edge. This only changes
    which events/votes get (re-)fetched and enriched into raw_data -- it
    does not touch story generation (ai_pipeline/publish.py decides from
    raw_data already present, independent of how it got there)."""
    captured = {}

    def route(url):
        if _path(url).endswith("/events"):
            captured["params"] = {k: v[0] for k, v in parse_qs(urlparse(url).query).items()}
            return 200, []
        raise AssertionError(f"unexpected url {url}")

    _wire(monkeypatch, route)

    _parser().fetch()

    assert LegistarParser.FETCH_WINDOW_DAYS == 60
    expected_since = (datetime.utcnow() - timedelta(days=60)).strftime("%Y-%m-%d")
    assert expected_since in captured["params"]["$filter"]
    # sanity: make sure this is actually wider than the old 30-day window
    old_since = (datetime.utcnow() - timedelta(days=30)).strftime("%Y-%m-%d")
    assert old_since not in captured["params"]["$filter"]


def test_clean_item_includes_votes_when_present():
    item = {
        "EventItemId": 100738, "EventItemTitle": "Consent sub-item",
        "EventItemConsent": 1, "EventItemPassedFlagName": "Pass", "EventItemMatterId": 8951,
        "_votes": [{"VotePersonName": "Holly Tilton Byrne", "VoteValueName": "Yes", "VoteEventItemId": 101100}],
    }
    cleaned = _clean_item(item)
    assert cleaned["EventItemConsent"] is True
    assert cleaned["votes"] == [
        {"person": "Holly Tilton Byrne", "value": "Yes", "vote_event_item_id": 101100},
    ]


# ---- Through PoliteFetcher (owner 2026-12-18; QA ops.legistar-polite-fetch) ----------------------------------------------------
# Born from Brookings city_meetings: webapi.legistar.com answered 403 on every daily run 8-18 Dec 2026 (scrape_runs), and the parser
# asked again each day because it called requests itself. The events row is the real stored one: meetings 15164 (EventId 3688,
# "Utility Board", 2026-12-28T00:00:00). These tests fail on 00bbcde8 (no _fetcher, requests.get).
ROOT = Path(__file__).resolve().parent.parent
REAL_EVENT = {"EventId": 3688, "EventBodyName": "Utility Board", "EventDate": "2026-12-28T00:00:00"}


def _brookings():
    return LegistarParser({"town_id": "brookings_sd"}, {"client_id": "cityofbrookings"})


def test_no_own_http_client_in_the_legistar_readers():
    for rel in ("scrapers/parsers/legistar_v1.py", "ai_pipeline/project_updates_legistar.py"):
        src = (ROOT / rel).read_text(encoding="utf-8")
        assert not re.search(r"\b(requests|httpx)\.(get|post|request)\s*\(", src), rel
        assert not re.search(r"^\s*(import|from)\s+(httpx|urllib3|aiohttp)\b", src, re.M), rel
        assert "PoliteFetcher(" in src and "source_body(" in src, rel


def test_an_events_403_fails_the_run_and_is_not_asked_again_the_same_day(monkeypatch):
    ledger = pf.MemoryLedger()
    session = _wire(monkeypatch, lambda url: (403, None), ledger)
    with pytest.raises(RuntimeError, match="refused.*403"):
        _brookings().fetch()
    asked = [u for u in session.calls if u != ROBOTS]
    assert len(asked) == 1 and _path(asked[0]) == "/v1/cityofbrookings/events"
    session2 = _wire(monkeypatch, lambda url: (200, [REAL_EVENT]), ledger)  # next run, same day, same log
    with pytest.raises(RuntimeError, match="refused"):
        _brookings().fetch()
    assert session2.calls == []  # no request at all: the 403 rule, not the server, says no


def test_a_good_run_reads_events_and_items_through_the_fetch_log(monkeypatch):
    ledger = pf.MemoryLedger()
    _wire(monkeypatch, lambda url: (200, [REAL_EVENT]) if _path(url).endswith("/events") else (200, []), ledger)
    got = _brookings().fetch()
    assert got.http_code == 200 and got.docs_attempted == 1 and got.docs_failed == 0
    logged = [e["url"] for e in ledger.entries() if e["purpose"] == "source"]
    assert [_path(u) for u in logged] == ["/v1/cityofbrookings/events", "/v1/cityofbrookings/events/3688/eventitems"]
