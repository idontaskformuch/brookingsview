"""robots.txt answered with a 2xx other than 200 (owner 2026-12-03 (4), C2; RFC 9309 2.3.1.1): with content it is a successful fetch
and is parsed like a 200; with no content it stays unreadable. Real case: Queen's Park (glasgow sportspress_calendar:queens-park),
sport_sources_health.last_skip_reason "robots.txt answered 202: skipped" on 2026-11-30. Body: tests/fixtures/robots/visitbrookings.txt
verbatim (a real robots.txt; only the status code is changed between the cases)."""
from pathlib import Path

import pytest

from scrapers import polite_fetch as pf
from scrapers import robots
from sports.http import PoliteHttp, SourceSkipped
from tests.test_polite_fetch import ROBOTS_URL, URL, fetcher

BODY = (Path(__file__).parent / "fixtures" / "robots" / "visitbrookings.txt").read_text(encoding="utf-8")


@pytest.mark.parametrize("status", [200, 202, 203])
def test_a_2xx_with_content_is_parsed_like_200(status):
    v = robots.verdict(status, BODY, "https://venue.example/whats-on")
    assert v.ok and v.reason.startswith("robots.txt ok")
    assert v == robots.verdict(200, BODY, "https://venue.example/whats-on")


@pytest.mark.parametrize("status,text", [(202, ""), (202, "  \n"), (204, None)])
def test_a_non_200_2xx_without_content_stays_unreadable(status, text):
    v = robots.verdict(status, text, "https://venue.example/whats-on")
    assert not v.ok and v.reason == f"robots.txt answered {status} with no content: skipped"


def test_200_with_an_empty_body_is_unchanged_an_empty_robots_txt():
    assert robots.verdict(200, "", "https://venue.example/whats-on").ok


def test_other_statuses_are_unchanged():
    assert not robots.verdict(500, BODY, URL).ok and not robots.verdict(None, "", URL).ok
    assert robots.verdict(404, "", URL).ok


def test_polite_fetcher_reads_a_202_robots_txt_and_fetches_the_page():
    f, sess = fetcher({ROBOTS_URL: (202, BODY), URL: (200, "<p>x</p>")})
    got = f.get(URL)
    assert isinstance(got, pf.Fetched) and got.status == 200
    assert [u for u, _ in sess.calls] == [ROBOTS_URL, URL]


def test_polite_fetcher_skips_on_an_empty_202():
    f, sess = fetcher({ROBOTS_URL: (202, ""), URL: (200, "<p>x</p>")})
    got = f.get(URL)
    assert isinstance(got, pf.Refused) and "202 with no content" in got.reason
    assert [u for u, _ in sess.calls] == [ROBOTS_URL]


def test_sports_http_reads_a_202_robots_txt_and_skips_an_empty_one():
    pages = {"https://venue.example/robots.txt": (202, BODY), URL: (200, "ok")}
    http = PoliteHttp("ViewMediaBot (+https://glasgowloop.co.uk/contact)", get=lambda u, ua, h=None: pages[u], sleep=lambda s: None)
    assert http.get_text(URL) == "ok"
    empty = PoliteHttp("ViewMediaBot (+https://glasgowloop.co.uk/contact)", get=lambda u, ua, h=None: {"https://venue.example/robots.txt": (202, ""), URL: (200, "ok")}[u], sleep=lambda s: None)
    with pytest.raises(SourceSkipped, match="202 with no content"):
        empty.get_text(URL)
