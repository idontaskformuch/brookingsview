"""Brookings County's meetings failed every run from 7 Dec 2026: "'NoneType' object has no attribute 'groups'". The page's title link lost
the date in its `name`; the row's h3 id still has it. Fixture: the search page read 2026-12-28 via PoliteFetcher, trimmed (rule 15)."""
from __future__ import annotations

import inspect
from datetime import datetime
from pathlib import Path

import pytest

from db.db import content_hash
from scrapers.parsers import civicengage_pdf_v1 as mod
from scrapers.parsers.civicengage_pdf_v1 import CivicEngageParser, parse_listing
from scrapers.polite_fetch import Fetched, Refused

PAGE = (Path(__file__).parent / "fixtures" / "brookings_county_agenda_center_2026-12-28.html").read_text(encoding="utf-8")
URL = "https://www.brookingscountysd.gov/AgendaCenter"
VIEW = URL + "/ViewFile"


class Fetcher:
    """The search page, then `doc` for every agenda."""
    def __init__(self, doc=None, page=None):
        self.asked: list[str] = []
        self.doc = doc or (lambda url: Fetched(url, url, 200, b'<div id="divItems"><div class="item">Call to order</div></div>'))
        self.page = page or Fetched(URL, URL, 200, PAGE.encode())

    def get(self, url, params=None, **kw):
        self.asked.append(url)
        return self.page if params else self.doc(url)


def run(fetcher, monkeypatch):
    parser = CivicEngageParser.__new__(CivicEngageParser)
    parser.town_id, parser.source_cfg = "brookings_sd", {"url": URL}
    monkeypatch.setattr(parser, "_fetcher", lambda: fetcher)
    got = parser.fetch()
    return got, parser.parse(got)


def test_the_three_meetings_of_the_page(monkeypatch):
    fetcher = Fetcher()
    _, rows = run(fetcher, monkeypatch)
    assert [(r["body"], r["meeting_date"], r["agenda_url"], r["minutes_url"]) for r in rows] == [
        ("Commission", datetime(2026, 12, 29), f"{VIEW}/Agenda/_12292026-1312?html=true", None),
        ("Commission", datetime(2026, 12, 15), f"{VIEW}/Agenda/_12152026-1310?html=true", f"{VIEW}/Minutes/_12152026-1310"),
        ("Planning & Zoning Commission", datetime(2027, 1, 5), f"{VIEW}/Agenda/_01052027-1311?html=true", None)]
    assert all(r["raw_data"]["agenda_text"] == "Call to order" for r in rows)
    assert len(fetcher.asked) == 4  # the list, then one agenda a meeting


def test_a_meeting_keeps_the_hash_it_was_stored_with_before_the_change(monkeypatch):
    """meetings 15256: Commission, 1 Dec 2026, civicplus_www_12012026-1308; the hash in the live database, read 2026-12-28."""
    assert content_hash("civicengage", "Commission", datetime(2026, 12, 1), "civicplus_www_12012026-1308") == "19859db83044be825ff0b1bd462dc2ad1e9653becdefa84738bb48d558b21b6a"
    _, rows = run(Fetcher(), monkeypatch)
    assert rows[0]["content_hash"] == content_hash("civicengage", "Commission", datetime(2026, 12, 29), "civicplus_www_12292026-1312")


def test_a_row_without_a_date_is_an_error_that_names_it():
    changed = PAGE.replace('id="_12292026-1312"', 'id="1312"', 1)  # the real row, its h3 id cut as the link's name was
    with pytest.raises(ValueError, match="1312"):
        parse_listing(changed, URL)


def test_a_403_on_the_list_fails_the_run_and_on_an_agenda_ends_the_requests(monkeypatch):
    no = lambda url: Refused(url, "answered 403: link only, not retried (rule 13)", True)
    with pytest.raises(Exception, match="403"):
        run(Fetcher(page=no(URL)), monkeypatch)
    fetcher = Fetcher(doc=no)
    got, rows = run(fetcher, monkeypatch)
    assert len(rows) == 3 and len(fetcher.asked) == 2 and got.docs_failed == 1


def test_only_our_own_client():
    src = inspect.getsource(mod)
    assert "import requests" not in src and "from civic_scraper" not in src
