"""scrapers/polite_fetch.py (owner 2026-11-13, proposal 4): strict robots, one fetch per URL per UTC day for evidence/dryrun/register
(a second request gets that day's saved copy), 403/challenge = link only, another domain = refused. No network anywhere."""
from datetime import datetime, timezone
from pathlib import Path

import pytest

from scrapers import polite_fetch as pf

ROBOTS = Path(__file__).parent / "fixtures" / "robots"
URL = "https://venue.example/whats-on"
ROBOTS_URL = "https://venue.example/robots.txt"
NOON = datetime(2026, 11, 13, 12, 0, tzinfo=timezone.utc)


class FakeSession:
    """{url: (status, body[, final_url[, headers]])}; anything else is 'no answer'."""
    def __init__(self, routes):
        self.routes, self.calls = routes, []

    def get(self, url, headers, timeout, allow_redirects, stream):
        self.calls.append((url, headers["User-Agent"]))
        if url not in self.routes:
            raise ConnectionError("no route")
        status, body, final, hdrs = (list(self.routes[url]) + [None, None])[:4]

        class R:
            status_code = status
            encoding, content, raw = "utf-8", body.encode(), None
            headers = hdrs or {}
        R.url = final or url
        return R()

    def post(self, url, headers, timeout, allow_redirects, stream, data=None, json=None):
        self.posts = getattr(self, "posts", []) + [(url, dict(data))] if data is not None else getattr(self, "posts", [])
        self.json_posts = getattr(self, "json_posts", []) + [(url, json)] if json is not None else getattr(self, "json_posts", [])
        return self.get(url, headers, timeout, allow_redirects, stream)


def fetcher(routes, purpose="register", ledger=None, tmp=None, clock=NOON):
    sess = FakeSession(routes)
    f = pf.PoliteFetcher(purpose, "broomfield_co", session=sess, ledger=ledger if ledger is not None else pf.MemoryLedger(),
                         cache_dir=tmp, clock=lambda: clock, sleep=lambda s: None)
    return f, sess


def urls(sess):
    return [u for u, _ in sess.calls]


def test_a_real_robots_txt_naming_gptbot_lets_us_in_and_marks_only_the_disallowed_path():
    # tests/fixtures/robots/visitbrookings.txt verbatim: GPTBot is only kept off /events/; our group is `*` (owner 2026-11-18)
    body = (ROBOTS / "visitbrookings.txt").read_text(encoding="utf-8")
    events = "https://venue.example/events/?ical=1"
    f, sess = fetcher({ROBOTS_URL: (200, body), URL: (200, "<p>x</p>"), events: (200, "BEGIN:VCALENDAR")})
    got = f.get(URL)  # /whats-on: GPTBot is named but not kept off it
    assert isinstance(got, pf.Fetched) and not got.llm_excluded
    ev = f.get(events)
    assert isinstance(ev, pf.Fetched) and ev.llm_excluded
    assert urls(sess) == [ROBOTS_URL, URL, events]


def test_an_anthropic_ai_group_marks_llm_excluded_and_a_disallow_for_us_still_stops():
    # tests/fixtures/robots/sdhsaa.txt verbatim + ONE changed field: an anthropic-ai group (the token 4 Noses' robots.txt named, 13 Nov)
    body = (ROBOTS / "sdhsaa.txt").read_text(encoding="utf-8") + "\nUser-agent: anthropic-ai\nDisallow: /\n"
    f, _ = fetcher({ROBOTS_URL: (200, body), URL: (200, "<p>x</p>")})
    got = f.get(URL)
    assert isinstance(got, pf.Fetched) and got.llm_excluded
    ok, _ = fetcher({ROBOTS_URL: (200, (ROBOTS / "sdhsaa.txt").read_text(encoding="utf-8")), URL: (200, "<p>x</p>")})
    plain = ok.get(URL)
    assert isinstance(plain, pf.Fetched) and not plain.llm_excluded
    no, sess = fetcher({ROBOTS_URL: (200, "User-agent: anthropic-ai\nDisallow:\n\nUser-agent: *\nDisallow: /\n"), URL: (200, "<p>x</p>")})
    assert isinstance(no.get(URL), pf.Refused) and urls(sess) == [ROBOTS_URL]


def test_robots_is_read_once_per_origin_and_every_request_uses_the_one_ua():
    f, sess = fetcher({ROBOTS_URL: (404, ""), URL: (200, "a"), URL + "/2": (200, "b")}, purpose="source")
    f.get(URL)
    f.get(URL + "/2")
    assert urls(sess) == [ROBOTS_URL, URL, URL + "/2"]
    assert {ua for _, ua in sess.calls} == {"ViewMediaBot (+https://broomfieldview.com/contact)"}


@pytest.mark.parametrize("purpose", ["register", "dryrun", "evidence"])
def test_second_fetch_the_same_day_gets_the_saved_copy_not_a_request(purpose, tmp_path):
    ledger = pf.MemoryLedger()
    f, _ = fetcher({ROBOTS_URL: (404, ""), URL: (200, "first")}, purpose, ledger, tmp_path)
    assert f.get(URL).text == "first"
    g, sess2 = fetcher({ROBOTS_URL: (404, ""), URL: (200, "second")}, "register", ledger, tmp_path)
    again = g.get(URL)
    assert again.from_cache and again.text == "first" and URL not in urls(sess2)


def test_second_fetch_the_same_day_without_a_saved_copy_is_refused(tmp_path):
    ledger = pf.MemoryLedger()
    fetcher({ROBOTS_URL: (404, ""), URL: (200, "first")}, "dryrun", ledger, tmp_path)[0].get(URL)
    g, sess = fetcher({ROBOTS_URL: (404, ""), URL: (200, "x")}, "register", ledger, tmp_path / "elsewhere")
    got = g.get(URL)
    assert isinstance(got, pf.Refused) and "already fetched today at 12:00" in got.reason
    assert URL not in urls(sess)


def test_the_next_day_fetches_again_and_source_has_no_day_limit(tmp_path):
    ledger = pf.MemoryLedger()
    fetcher({ROBOTS_URL: (404, ""), URL: (200, "a")}, "register", ledger, tmp_path)[0].get(URL)
    nxt = datetime(2026, 11, 14, 0, 5, tzinfo=timezone.utc)
    assert not fetcher({ROBOTS_URL: (404, ""), URL: (200, "b")}, "register", ledger, tmp_path, nxt)[0].get(URL).from_cache
    s, sess = fetcher({ROBOTS_URL: (404, ""), URL: (200, "c")}, "source", ledger, tmp_path)
    assert s.get(URL).text == "c" and URL in urls(sess)


# "where" is read from the environment (GITHUB_ACTIONS=true AND GITHUB_RUN_ID set = "ci"), so each case sets it itself:
# without that the test said "local" on a laptop and failed in GitHub Actions (owner 2026-11-14).
@pytest.mark.parametrize("env, where", [({}, "local"), ({"GITHUB_ACTIONS": "true", "GITHUB_RUN_ID": "123456789"}, "ci")])
def test_every_request_is_logged_with_purpose_status_and_hash(monkeypatch, env, where):
    for var in ("GITHUB_ACTIONS", "GITHUB_RUN_ID"):
        monkeypatch.delenv(var, raising=False)
    for var, value in env.items():
        monkeypatch.setenv(var, value)
    ledger = pf.MemoryLedger()
    fetcher({ROBOTS_URL: (404, ""), URL: (200, "page")}, "register", ledger)[0].get(URL)
    rows = ledger.entries()
    assert [(r["url"], r["purpose"], r["status"]) for r in rows] == [(ROBOTS_URL, "robots", 404), (URL, "register", 200)]
    assert rows[1]["domain"] == "venue.example" and rows[1]["town_id"] == "broomfield_co" and rows[1]["where"] == where
    assert rows[1]["sha256"] == pf._sha(b"page") and rows[1]["utc"] == "2026-11-13T12:00:00+00:00"


def test_a_403_is_link_only_and_a_second_one_closes_the_domain():
    ledger = pf.MemoryLedger()
    f, _ = fetcher({ROBOTS_URL: (404, ""), URL: (403, "Forbidden")}, "source", ledger)
    got = f.get(URL)
    assert isinstance(got, pf.Refused) and got.link_only
    # the same day: no new request at all
    g, sess = fetcher({ROBOTS_URL: (404, ""), URL: (200, "ok")}, "source", ledger)
    assert isinstance(g.get(URL), pf.Refused) and sess.calls == []
    # one new attempt on a later day, then the domain is closed
    day2 = datetime(2026, 11, 14, 12, tzinfo=timezone.utc)
    h, _ = fetcher({ROBOTS_URL: (404, ""), URL: (403, "Forbidden")}, "source", ledger, clock=day2)
    assert isinstance(h.get(URL), pf.Refused)
    day9 = datetime(2026, 11, 21, 12, tzinfo=timezone.utc)
    k, sess = fetcher({ROBOTS_URL: (404, ""), URL: (200, "ok")}, "source", ledger, clock=day9)
    got = k.get(URL + "/other")
    assert isinstance(got, pf.Refused) and "twice" in got.reason and got.link_only and sess.calls == []


def test_a_403_closes_the_host_not_a_shared_platform():
    # 2026-11-13 survey: services5.arcgis.com and services2.arcgis.com both answered 403 to robots.txt; other arcgis.com hosts did not
    ledger = pf.MemoryLedger()
    for host in ("services5", "services2"):
        f, _ = fetcher({f"https://{host}.arcgis.com/robots.txt": (403, "")}, "source", ledger)
        assert isinstance(f.get(f"https://{host}.arcgis.com/arcgis/rest/services"), pf.Refused)
    g, sess = fetcher({"https://geocode.arcgis.com/robots.txt": (404, ""), "https://geocode.arcgis.com/x": (200, "ok")}, "source", ledger)
    assert isinstance(g.get("https://geocode.arcgis.com/x"), pf.Fetched)


def test_a_cloudflare_challenge_is_a_no_and_robots_403_is_a_no():
    page = "<title>Just a moment...</title>challenge-platform"
    f, _ = fetcher({ROBOTS_URL: (404, ""), URL: (503, page, None, {"cf-mitigated": "challenge"})})
    got = f.get(URL)
    assert isinstance(got, pf.Refused) and "challenge" in got.reason and got.link_only
    g, sess = fetcher({ROBOTS_URL: (403, "no"), URL: (200, "ok")})
    assert isinstance(g.get(URL), pf.Refused) and urls(sess) == [ROBOTS_URL]


def test_a_redirect_to_another_domain_is_refused_www_is_fine():
    f, _ = fetcher({ROBOTS_URL: (404, ""), URL: (200, "x", "https://www.hugedomains.com/x")})
    got = f.get(URL)
    assert isinstance(got, pf.Refused) and "another domain" in got.reason
    g, _ = fetcher({ROBOTS_URL: (404, ""), URL: (200, "x", "https://www.venue.example/whats-on")})
    assert isinstance(g.get(URL), pf.Fetched)


def test_no_answer_is_a_fetched_without_status_and_unknown_purpose_raises():
    f, _ = fetcher({ROBOTS_URL: (404, "")})
    assert f.get(URL).status is None
    with pytest.raises(ValueError):
        pf.PoliteFetcher("scrape", session=FakeSession({}), ledger=pf.MemoryLedger())


def test_params_are_part_of_the_logged_url():
    ledger = pf.MemoryLedger()
    full = "https://venue.example/wp-json/tribe/events/v1/events?per_page=50&start_date=2026-11-12"
    f, _ = fetcher({ROBOTS_URL: (404, ""), full: (200, "{}")}, "source", ledger)
    got = f.get("https://venue.example/wp-json/tribe/events/v1/events", params={"per_page": 50, "start_date": "2026-11-12"})
    assert got.status == 200 and ledger.entries()[-1]["url"] == full


def test_file_ledger_writes_one_file_per_utc_day(tmp_path):
    led = pf.FileLedger(tmp_path)
    fetcher({ROBOTS_URL: (404, ""), URL: (200, "x")}, "register", led)[0].get(URL)
    assert [p.name for p in tmp_path.iterdir()] == ["2026-11-13.jsonl"] and len(led.entries()) == 2


# --- event_sources goes through polite_fetch in STANDARD mode (owner 2026-11-13: structured feeds the code parses) ----------------
# chippers_100_nickel from configs/broomfield_co.json (tribe_rest), library + chamber from configs/brookings_sd.json (ical)

CHIPPERS = {"name": "chippers_100_nickel", "kind": "tribe_rest", "url": "https://chipperslanes.com/wp-json/tribe/events/v1/events",
            "venue_city": "Broomfield"}
CHIPPERS_ROBOTS = "https://chipperslanes.com/robots.txt"
CHAMBER = {"name": "chamber", "kind": "ical", "url": "https://visitbrookingssd.com/events/?ical=1"}
LIBRARY = {"name": "library", "kind": "ical", "url": "https://brookingslibrary.libcal.com/ical_subscribe.php?src=p&cid=19943"}
UA_BROOMFIELD = {"User-Agent": "ViewMediaBot (+https://broomfieldview.com/contact)"}
UA_BROOKINGS = {"User-Agent": "ViewMediaBot (+https://brookingsview.com/contact)"}


def _patch(monkeypatch, routes, ledger):
    """event_sources' own _fetcher, with a fake session, an in-memory log and no waiting."""
    from scrapers import event_sources as es
    sess = FakeSession(routes)
    real = pf.PoliteFetcher
    monkeypatch.setattr(es, "PoliteFetcher", lambda *a, **kw: real(*a, session=sess, ledger=ledger, cache_dir=None,
                                                                    sleep=lambda s: None, **kw))
    return es, sess


def test_one_robots_mode_for_every_caller(monkeypatch):
    es, _ = _patch(monkeypatch, {}, pf.MemoryLedger())
    assert es._fetcher(CHAMBER, UA_BROOKINGS).town_id == "brookings_sd"
    assert not hasattr(es._fetcher(CHAMBER, UA_BROOKINGS), "robots_mode")
    assert not hasattr(pf.PoliteFetcher("register", "glasgow", session=FakeSession({}), ledger=pf.MemoryLedger()), "robots_mode")


def test_a_feed_whose_robots_names_an_ai_crawler_is_still_read_in_standard_mode(monkeypatch):
    # visitbrookings.txt verbatim (GPTBot kept off /events/): the chamber iCal stays (owner 2026-11-13)
    body = (ROBOTS / "visitbrookings.txt").read_text(encoding="utf-8")
    es, sess = _patch(monkeypatch, {"https://visitbrookingssd.com/robots.txt": (200, body), CHAMBER["url"]: (200, "BEGIN:VCALENDAR")}, pf.MemoryLedger())
    assert es._fetch_ical(CHAMBER, UA_BROOKINGS) == b"BEGIN:VCALENDAR"
    assert CHAMBER["url"] in urls(sess)


@pytest.mark.parametrize("body", ["", "\r\n"])
def test_an_empty_ical_body_is_transient_no_blob_and_a_warning(monkeypatch, capsys, body):
    # 2026-11-26 the chamber feed answered 200 with an empty body (Thanksgiving). Skipped like a failed fetch, so the source's rows stay
    # as they are, with a warning instead of "kunde inte tolka ICS: Found no components ...". EmptyBody (not None) so the events parser can
    # record it in scrape_runs, where ops.ical-empty (scripts/check_freshness.py) sees an empty body that lasts more than 3 days.
    robots = (ROBOTS / "visitbrookings.txt").read_text(encoding="utf-8")
    es, _ = _patch(monkeypatch, {"https://visitbrookingssd.com/robots.txt": (200, robots), CHAMBER["url"]: (200, body)}, pf.MemoryLedger())
    with pytest.raises(es.EmptyBody):
        es._fetch_ical(CHAMBER, UA_BROOKINGS)
    out = capsys.readouterr().out
    assert "[events:chamber] warning:" in out and "empty" in out


def test_llm_excluded_is_carried_on_the_fetch_and_in_the_log_with_bot_and_rule():
    """visitbrookings.txt verbatim: /events/?ical=1 is llm_excluded (GPTBot, "Disallow: /events/"), on the Fetched and in the fetch log.
    downtownbrookings.txt verbatim: the AI crawlers share the `*` rules, so /festival-of-lights is fetched and NOT marked."""
    vb = (ROBOTS / "visitbrookings.txt").read_text(encoding="utf-8")
    dtb = (ROBOTS / "downtownbrookings.txt").read_text(encoding="utf-8")
    ical = "https://visitbrookingssd.com/events/?ical=1"
    page = "https://www.downtownbrookings.com/festival-of-lights"
    ledger = pf.MemoryLedger()
    sess = FakeSession({"https://visitbrookingssd.com/robots.txt": (200, vb), ical: (200, "BEGIN:VCALENDAR"),
                        "https://www.downtownbrookings.com/robots.txt": (200, dtb), page: (200, "<h1>Festival of Lights</h1>")})
    f = pf.PoliteFetcher("evidence", "brookings_sd", session=sess, ledger=ledger, cache_dir=None, sleep=lambda s: None)
    got = f.get(ical)
    assert isinstance(got, pf.Fetched) and got.status == 200 and got.llm_excluded
    assert [e.get("llm_excluded") for e in ledger.entries() if e["url"] == ical] == [{"bot": "gptbot", "rule": "Disallow: /events/"}]
    other = f.get(page)
    assert isinstance(other, pf.Fetched) and other.status == 200 and not other.llm_excluded
    assert all("llm_excluded" not in e for e in ledger.entries() if "downtownbrookings" in e["url"])


def test_a_disallow_in_standard_mode_always_stops_a_feed(monkeypatch):
    # sdhsaa.txt verbatim ("User-agent: *" ... "Disallow: /*?") served for libcal: the feed URL has a query, so it is disallowed for us
    # (the way tockify.com disallows /api/feeds/ics/ for Moreno Valley's two feeds, survey 2026-11-13)
    body = (ROBOTS / "sdhsaa.txt").read_text(encoding="utf-8")
    es, sess = _patch(monkeypatch, {"https://brookingslibrary.libcal.com/robots.txt": (200, body), LIBRARY["url"]: (200, "x")}, pf.MemoryLedger())
    assert es._fetch_ical(LIBRARY, UA_BROOKINGS) is None
    assert urls(sess) == ["https://brookingslibrary.libcal.com/robots.txt"]


def test_event_source_fetch_is_logged_and_an_error_status_raises(monkeypatch):
    ledger = pf.MemoryLedger()
    es, sess = _patch(monkeypatch, {CHIPPERS_ROBOTS: (404, "")}, ledger)
    import json as _json
    from datetime import timedelta
    since = (datetime.now(timezone.utc).date() - timedelta(days=1)).isoformat()
    full = f"{CHIPPERS['url']}?per_page=50&start_date={since}"
    sess.routes[full] = (200, _json.dumps({"events": []}))
    raw = es._fetch_tribe_rest(CHIPPERS, UA_BROOMFIELD)
    assert _json.loads(raw)["response"] == {"events": []}
    assert [(e["url"], e["purpose"]) for e in ledger.entries()] == [(CHIPPERS_ROBOTS, "robots"), (full, "source")]
    sess.routes[full] = (500, "oops")
    with pytest.raises(RuntimeError, match="answered 500"):
        es._fetch_tribe_rest(CHIPPERS, UA_BROOMFIELD)


# --- public APIs: their API terms, not robots.txt (owner 2026-11-13) ----------------------------------------------------------------

@pytest.mark.parametrize("url,terms", [
    ("https://overpass-api.de/api/interpreter", "https://wiki.openstreetmap.org/wiki/Overpass_API#Public_Overpass_API_instances"),
    ("https://nominatim.openstreetmap.org/search?q=x", "https://operations.osmfoundation.org/policies/nominatim/"),
    ("https://commons.wikimedia.org/w/api.php?action=query", "https://www.mediawiki.org/wiki/API:Etiquette"),
    ("https://api.weather.gov/alerts/active?zone=ILZ104", "https://www.weather.gov/documentation/services-web-api"),
    ("https://api.weather.gov/points/41.8372,-87.686", "https://www.weather.gov/documentation/services-web-api"),
])
def test_api_terms_replace_robots_for_the_listed_apis(url, terms):
    # robots.txt is never asked: the route table has none, so a robots request would show up as "no answer"
    ledger, slept = pf.MemoryLedger(), []
    sess = FakeSession({url: (200, "{}")})
    f = pf.PoliteFetcher("source", "glasgow", session=sess, ledger=ledger, cache_dir=None, sleep=slept.append)
    assert f.get(url).status == 200 and f.get(url).status == 200
    assert urls(sess) == [url, url]
    assert ledger.entries()[-1]["note"] == f"API terms, not robots.txt: {terms}"
    assert slept and min(slept) > 0  # the second request waited for the host's gap
    assert {ua for _, ua in sess.calls} == {"ViewMediaBot (+https://glasgowloop.co.uk/contact)"}


def test_api_terms_cover_only_their_path_and_the_gaps_match_the_terms():
    assert pf.api_terms("https://commons.wikimedia.org/wiki/File:X.jpg") is None
    assert pf.api_terms("https://nominatim.openstreetmap.org/search").min_gap_s >= 1.0  # "maximum of 1 request per second"
    assert pf.api_terms("https://api.weather.gov/alerts/active").min_gap_s >= 30.0  # NWS: "no more than every 30 seconds"
    assert pf.api_terms("https://www.weather.gov/lot/") is None  # the website keeps its robots.txt
    assert all(t.attribution and t.terms_url.startswith("https://") for t in pf.API_TERMS)


# --- Crawl-delay above the cap (owner 2026-11-14, QA logic.crawl-delay-over-cap) ---------------------------------------------------

def _business_center(slept):
    # tests/fixtures/robots/morenovalleybusiness.txt verbatim (fetched 2026-11-14): "Crawl-delay: 600" in its `*` group. The probe of
    # 14 Nov sent robots + 3 requests about a minute apart because the 600 s were cut to MAX_CRAWL_DELAY_S.
    robots = "https://morenovalleybusiness.com/robots.txt"
    pages = ["https://morenovalleybusiness.com/events/", "https://morenovalleybusiness.com/events/?ical=1"]
    sess = FakeSession({robots: (200, (ROBOTS / "morenovalleybusiness.txt").read_text(encoding="utf-8")),
                        pages[0]: (200, "a"), pages[1]: (200, "b")})
    f = pf.PoliteFetcher("source", "moreno_valley_ca", session=sess, ledger=pf.MemoryLedger(), cache_dir=None, sleep=slept.append)
    return f, sess, robots, pages


def test_a_crawl_delay_above_the_cap_is_never_shortened_one_request_per_host_and_run():
    slept = []
    f, sess, robots, pages = _business_center(slept)
    assert f.get(pages[0]).status == 200
    second = f.get(pages[1])
    assert isinstance(second, pf.Refused) and "600" in second.reason and "one request per host" in second.reason
    assert urls(sess) == [robots, pages[0]]  # the second page is never requested
    assert all(s < pf.MAX_CRAWL_DELAY_S for s in slept)  # nothing waited a shortened delay instead
    again, sess2, _, _ = _business_center([])  # a new run (a new fetcher) gets its one request
    assert again.get(pages[1]).status == 200 and len(sess2.calls) == 2


def test_a_crawl_delay_under_the_cap_is_still_waited_between_requests():
    body = (ROBOTS / "morenovalleybusiness.txt").read_text(encoding="utf-8").replace("Crawl-delay: 600", "Crawl-delay: 10")  # the one changed field
    slept = []
    sess = FakeSession({ROBOTS_URL: (200, body), URL: (200, "a"), URL + "/2": (200, "b")})
    f = pf.PoliteFetcher("source", "broomfield_co", session=sess, ledger=pf.MemoryLedger(), cache_dir=None, sleep=slept.append)
    assert f.get(URL).status == 200 and f.get(URL + "/2").status == 200
    assert max(slept) > 9


def _curling_club(slept, purpose="source", host="chicagocurlingclub.org"):
    # the first group of chicagocurlingclub.org/robots.txt as fetched 28 Dec 2026
    pages = [f"https://{host}/calendarMonth.php/2027/0{m}" for m in range(1, 7)]
    sess = FakeSession({f"https://{host}/robots.txt": (200, "# Rules for all user agents to slow down\nUser-agent: *\nCrawl-delay: 120\n"), **{p: (200, "x") for p in pages}})
    return pf.PoliteFetcher(purpose, "chicago_il", session=sess, ledger=pf.MemoryLedger(), cache_dir=None, sleep=slept.append), sess, pages


def test_the_curling_club_alone_waits_its_full_delay_and_gets_five_requests_a_run():
    """Owner 28 Dec 2026: robots.txt and four pages, 120 s before each page; every other host above the cap keeps its one request."""
    slept = []
    f, sess, pages = _curling_club(slept)
    got = [f.get(p) for p in pages]
    assert [isinstance(g, pf.Refused) for g in got] == [False] * 4 + [True] * 2 and len(sess.calls) == 5
    assert len(slept) == 4 and all(s > 119 for s in slept)
    for purpose, host in (("evidence", "chicagocurlingclub.org"), ("source", "windycitycurling.example")):  # another purpose, another host
        f, sess, pages = _curling_club([], purpose, host)
        assert [isinstance(f.get(p), pf.Refused) for p in pages[:2]] == [False, True] and len(sess.calls) == 2
    assert pf.LONG_DELAY_SOURCES == {"chicagocurlingclub.org": 5}


# --- a higher size cap for one call (owner's one-off yes 2026-11-14: main.withapps.io's _app bundle was cut at MAX_BYTES) -------------

def test_max_bytes_raises_the_cap_for_one_call_and_the_default_cap_is_unchanged(tmp_path):
    big = "x" * (pf.MAX_BYTES + 500_000)  # only the size matters here: the real bundle was cut at exactly MAX_BYTES on 14 Nov
    f, sess = fetcher({ROBOTS_URL: (404, ""), URL: (200, big)}, purpose="evidence", tmp=tmp_path)
    assert len(f.get(URL).body) == pf.MAX_BYTES  # the default call is still cut
    assert len(f.get(URL).body) == pf.MAX_BYTES and urls(sess) == [ROBOTS_URL, URL]  # same day, default cap: the saved copy
    full = f.get(URL, max_bytes=5_000_000)  # the saved copy was cut at the cap, so a higher cap fetches once more
    assert len(full.body) == len(big) and urls(sess) == [ROBOTS_URL, URL, URL]
    assert f.get(URL, max_bytes=5_000_000).from_cache and len(sess.calls) == 3  # now the full copy is the day's copy


def test_max_bytes_never_lowers_the_cap_and_an_uncut_copy_is_reused():
    f, sess = fetcher({ROBOTS_URL: (404, ""), URL: (200, "small")}, purpose="source")
    assert f.get(URL, max_bytes=2).body == b"small"
    g, sess2 = fetcher({ROBOTS_URL: (404, ""), URL: (200, "small")}, purpose="evidence", tmp=None)
    g.cache_dir = None
    assert g.get(URL).status == 200
    assert isinstance(g.get(URL, max_bytes=5_000_000), pf.Refused)  # already fetched today, no cut copy: the day limit holds


def test_robots_mode_argument_is_gone():
    with pytest.raises(TypeError):
        pf.PoliteFetcher("source", session=FakeSession({}), ledger=pf.MemoryLedger(), robots_mode="strict")  # type: ignore[call-arg]


# --- POST (owner 2026-11-25, order D 4): one allowlisted address, the Brookings facility catalog's list search --------------------
CATALOG_SEARCH = "https://www.cityofbrookings-sd.gov/Facilities/Facility/Search"
CITY_ROBOTS = "https://www.cityofbrookings-sd.gov/robots.txt"
FORM = {"categoryIDs": "8,9,10,2,11,4,5,12,3,7,6", "pageSize": "100", "pageNumber": "1", "sortBy": "3", "isReservableOnly": "false"}


def test_post_to_any_other_address_is_refused_without_a_request():
    f, sess = fetcher({ROBOTS_URL: (404, ""), URL: (200, "x")})
    got = f.post(URL, {"a": "1"})
    assert isinstance(got, pf.Refused) and "POST_ALLOWLIST" in got.reason
    assert sess.calls == []


def test_post_reads_robots_first_and_a_disallow_stops_it():
    f, sess = fetcher({CITY_ROBOTS: (200, "User-agent: *\nDisallow: /Facilities/Facility/Search\n"), CATALOG_SEARCH: (200, "x")})
    got = f.post(CATALOG_SEARCH, FORM)
    assert isinstance(got, pf.Refused)
    assert urls(sess) == [CITY_ROBOTS] and not getattr(sess, "posts", [])


def test_post_sends_the_form_once_a_day_and_logs_it_under_its_own_key(tmp_path):
    ledger = pf.MemoryLedger()
    f, sess = fetcher({CITY_ROBOTS: (404, ""), CATALOG_SEARCH: (200, "<p>list</p>")}, "register", ledger, tmp_path)
    assert f.post(CATALOG_SEARCH, FORM).text == "<p>list</p>"
    assert f.post(CATALOG_SEARCH, FORM).text == "<p>list</p>"  # the day's saved copy
    assert sess.posts == [(CATALOG_SEARCH, FORM)]
    logged = [e["url"] for e in ledger.entries() if e["url"].startswith(CATALOG_SEARCH)]
    assert len(logged) == 1 and logged[0].startswith(CATALOG_SEARCH + "#POST?") and "pageNumber=1" in logged[0]


def test_post_waits_at_least_ten_seconds_between_requests_to_the_city():
    slept: list[float] = []
    sess = FakeSession({CITY_ROBOTS: (404, ""), CATALOG_SEARCH: (200, "x")})
    f = pf.PoliteFetcher("source", "brookings_sd", session=sess, ledger=pf.MemoryLedger(), cache_dir=None, sleep=slept.append)
    f.post(CATALOG_SEARCH, FORM)
    f.post(CATALOG_SEARCH, {**FORM, "pageNumber": "2"})
    assert slept and max(slept) > 9.0


PC_BULK = "https://api.postcodes.io/postcodes"
PC_ROBOTS = "https://api.postcodes.io/robots.txt"


def test_postcodes_io_bulk_is_sent_as_json_and_the_form_address_stays_form(tmp_path):
    """owner 2026-12-12 (A4): the bulk lookup takes {"postcodes": [...]} as JSON; the Brookings catalog search stays a form."""
    f, sess = fetcher({PC_ROBOTS: (404, ""), PC_BULK: (200, '{"status":200,"result":[]}'), CITY_ROBOTS: (404, ""),
                       CATALOG_SEARCH: (200, "x")}, "register", pf.MemoryLedger(), tmp_path)
    payload = {"postcodes": ["G1 3AH", "G40 1HB"]}
    assert f.post(PC_BULK, payload).status == 200
    f.post(CATALOG_SEARCH, FORM)
    assert sess.json_posts == [(PC_BULK, payload)]
    assert sess.posts == [(CATALOG_SEARCH, FORM)]


# ---- written permission instead of an unreadable robots.txt (owner 2026-12-08, sources/glasgow-city-council-2026-12-07.json) ----
GCC_TERMS = "https://www.glasgow.gov.uk/article/4276/School-Term-Dates"
GCC_CLOSURES = "https://www.glasgow.gov.uk/article/3263/School-Closures"
GCC_ROBOTS = "https://www.glasgow.gov.uk/robots.txt"
CHALLENGE = "<html><title>Just a moment...</title>challenge-platform</html>"


def gcc_fetcher(routes, ledger=None):
    sess = FakeSession(routes)
    f = pf.PoliteFetcher("source", "glasgow", session=sess, ledger=ledger if ledger is not None else pf.MemoryLedger(),
                         cache_dir=None, clock=lambda: NOON, sleep=lambda s: None)
    return f, sess


def test_the_permission_record_is_the_owners_email():
    rec = pf.robots_permission(GCC_TERMS)
    assert rec["granted_on"] == "2026-12-07" and rec["from"] == {"name": "Gary Hurr", "organisation": "Glasgow City Council"}
    assert rec["quote"] == "Yes, no issues with that" and rec["max_reads_per_day"] == 1
    assert rec["scope"] == [GCC_TERMS, GCC_CLOSURES]


def test_a_permitted_page_is_read_without_robots_txt_and_logged_as_permission():
    ledger = pf.MemoryLedger()
    f, sess = gcc_fetcher({GCC_ROBOTS: (503, CHALLENGE), GCC_TERMS: (200, "<h1>School Term Dates</h1>")}, ledger)
    got = f.get(GCC_TERMS)
    assert isinstance(got, pf.Fetched) and got.status == 200
    assert urls(sess) == [GCC_TERMS]  # robots.txt is not requested for a permitted URL
    assert ledger.entries()[-1]["note"] == "permission, not robots.txt: sources/glasgow-city-council-2026-12-07.json"


def test_every_other_glasgow_gov_uk_address_still_needs_robots_txt():
    for other in ("https://www.glasgow.gov.uk/article/1524/Bin-Collection-Days", "https://www.glasgow.gov.uk/article/4276/School-Term-Dates?x=1",
                  "https://www.glasgow.gov.uk/article/4276/School-Term-Dates/", "https://glasgow.gov.uk/article/4276/School-Term-Dates"):
        f, sess = gcc_fetcher({GCC_ROBOTS: (503, CHALLENGE), "https://glasgow.gov.uk/robots.txt": (503, CHALLENGE), other: (200, "x")})
        got = f.get(other)
        assert isinstance(got, pf.Refused), other
        assert other not in urls(sess), other


def test_at_most_one_read_a_day():
    ledger = pf.MemoryLedger()
    f, _ = gcc_fetcher({GCC_CLOSURES: (200, "<h1>School Closures</h1>")}, ledger)
    assert isinstance(f.get(GCC_CLOSURES), pf.Fetched)
    again = f.get(GCC_CLOSURES)
    assert isinstance(again, pf.Refused) and "once today under permission" in again.reason


def test_the_permission_is_no_exception_to_the_403_challenge_rule():
    # a challenge on the page itself: refused, link only
    f, _ = gcc_fetcher({GCC_TERMS: (403, CHALLENGE)})
    got = f.get(GCC_TERMS)
    assert isinstance(got, pf.Refused) and got.link_only
    # the host's real history (fetch ledger 2026-11-19, 2026-11-27: challenge on robots.txt): two hits = link only, the page is not asked
    ledger = pf.MemoryLedger()
    for day in ("2026-11-19T05:59:00+00:00", "2026-11-27T08:29:00+00:00"):
        ledger.append({"utc": day, "url": GCC_ROBOTS, "domain": "glasgow.gov.uk", "purpose": "robots", "status": "challenge"})
    f, sess = gcc_fetcher({GCC_TERMS: (200, "ok")}, ledger)
    got = f.get(GCC_TERMS)
    assert isinstance(got, pf.Refused) and got.link_only and urls(sess) == []


def test_a_post_may_add_only_the_page_header_and_each_page_is_its_own_entry():
    """owner 2026-12-31: the Chicago Park District's activity search has its page number in a header."""
    search = "https://anc.apm.activecommunities.com/chicagoparkdistrict/rest/activities/list?locale=en-US"
    ledger = pf.MemoryLedger()
    f, sess = fetcher({"https://anc.apm.activecommunities.com/robots.txt": (404, ""), search: (200, "{}")}, "evidence", ledger)
    assert isinstance(f.post(search, {"a": "1"}, headers={"User-Agent": "x"}), pf.Refused)
    for page in ("1", "2"):
        assert f.post(search, {"a": "1"}, headers={"page_info": page}).status == 200
    assert [e["url"].rpartition("&")[2] for e in ledger.entries() if e["url"].startswith(search)] == ["page_info=1", "page_info=2"]
