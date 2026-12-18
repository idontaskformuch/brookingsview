"""sports/adapters/visitbrookings.py (internal provider `visitbrookings`) against a SYNTHETIC feed in the Visit Brookings iCal structure
(owner 2026-12-01: /events/ is llm_excluded and the repo is public, so no recorded slice; opponents, places and slugs are invented)."""
import json
from pathlib import Path
from zoneinfo import ZoneInfo

import pytest

from sports import adapters, runner
from sports.config import validate_sports_config
from sports.adapters import visitbrookings
from sports.http import PoliteHttp, SourceSkipped

ROOT = Path(__file__).parent.parent
FEED = (Path(__file__).parent / "fixtures" / "sports" / "visitbrookings_events_synthetic.ics").read_text(encoding="utf-8")
ROBOTS = (Path(__file__).parent / "fixtures" / "robots" / "visitbrookings.txt").read_text(encoding="utf-8")
CFG = json.loads((ROOT / "configs" / "brookings_sd.json").read_text(encoding="utf-8"))
# The feed source as configured until 18 Dec 2026 (visitbrookingssd.com ?ical=1, now 410): the feed path and its JSON-LD fallback stay in
# sports/adapters/visitbrookings.py for any The Events Calendar feed. The live config reads growthalliance.org pages (tests/test_jsonld_pages.py).
SOURCE = {"adapter": "internal", "program": "sdsu-club-hockey", "level": "amateur", "url": "https://visitbrookingssd.com/events/?ical=1",
          "params": {"provider": "visitbrookings", "category": "Sports", "jsonld_fallback_url": "https://visitbrookingssd.com/events/",
                     "teams": [{"name": "Jacks Club Hockey", "sport": "hockey", "gender": None}]}}
LIVE_SOURCE = next(s for s in CFG["sports"]["sources"] if s["program"] == "sdsu-club-hockey")


class Net:
    def __init__(self, feed=FEED, status=200):
        self.feed, self.status, self.urls, self.sleeps, self.now = feed, status, [], [], 0.0

    def get(self, url, ua):
        self.urls.append(url)
        return (200, ROBOTS) if url.endswith("/robots.txt") else (self.status, self.feed if self.status == 200 else "")

    def sleep(self, s):
        self.sleeps.append(s)
        self.now += s

    def http(self):
        return PoliteHttp("UA-test", get=self.get, sleep=self.sleep, clock=lambda: self.now)


def run(feed=FEED):
    params = adapters.merged_params(SOURCE)
    params["_http"] = Net(feed).http()
    return adapters.get("internal")(params)


def test_only_the_configured_club_team_comes_through():
    events = run()
    assert [e.away_name for e in events] == ["SYNTHETIC Opponent A", "SYNTHETIC Opponent B"]
    for e in events:
        assert e.problems() == []
        assert (e.source, e.sport, e.level, e.program_id, e.home_program_id, e.status) == ("internal", "hockey", "amateur", "sdsu-club-hockey", "sdsu-club-hockey", "scheduled")
        assert e.venue == "SYNTHETIC Ice Rink" and e.gender is None and not e.time_tba and e.score_home is None


def test_dedup_against_internal_sdsu_sdsu_football_is_in_the_feed_and_is_not_read():
    """'SDSU Football vs SYNTHETIC Opponent C' carries the Sports category too; internal:sdsu (gojacks.com) is its one source."""
    assert "SDSU Football vs SYNTHETIC Opponent C" in FEED and "CATEGORIES:Sports,University" in FEED
    assert not [e for e in run() if "opponent c" in (e.away_name or "").lower()]


def test_category_decides_not_the_title():
    no_category = FEED.replace("CATEGORIES:Sports,University", "CATEGORIES:University")
    assert run(no_category) == []
    other_title = FEED.replace("SUMMARY:Jacks Club Hockey vs SYNTHETIC Opponent A", "SUMMARY:Jacks Club Hockey Fan Night")
    assert [e.away_name for e in run(other_title)] == ["SYNTHETIC Opponent B"]


def test_times_are_local_central_and_uid_is_the_posts_id_plus_date():
    e = run()[0]
    assert e.start_at.astimezone(ZoneInfo("America/Chicago")).strftime("%Y-%m-%d %H:%M") == "2026-11-08 11:00"
    assert e.source_uid == "visitbrookings:90000001:2026-11-08"
    assert len({x.source_uid for x in run()}) == 2


def test_link_back_to_the_visit_brookings_event_page():
    assert [e.url for e in run()] == ["https://visitbrookingssd.com/event/synthetic-hockey-a/2026-11-08/",
                                      "https://visitbrookingssd.com/event/synthetic-hockey-b/"]


def test_an_away_listing_puts_the_club_on_the_away_side():
    feed = FEED.replace("SUMMARY:Jacks Club Hockey vs SYNTHETIC Opponent B", "SUMMARY:Jacks Club Hockey at SYNTHETIC Opponent B")
    e = run(feed)[1]
    assert (e.away_program_id, e.home_name, e.home_program_id) == ("sdsu-club-hockey", "SYNTHETIC Opponent B", None) and e.problems() == []


def test_crawl_delay_two_seconds_is_waited_in_full_and_robots_allows_the_feed():
    net = Net()
    params = adapters.merged_params(SOURCE)
    params["_http"] = net.http()
    adapters.get("internal")(params)
    assert net.urls == ["https://visitbrookingssd.com/robots.txt", "https://visitbrookingssd.com/events/?ical=1"]
    assert net.sleeps and abs(sum(net.sleeps) - 2.0) < 1e-6


def test_a_403_is_a_no_and_is_not_retried():
    net = Net(status=403)
    params = adapters.merged_params(SOURCE)
    params["_http"] = net.http()
    with pytest.raises(SourceSkipped):
        adapters.get("internal")(params)
    assert net.urls.count("https://visitbrookingssd.com/events/?ical=1") == 1


# 2026-11-26 (Thanksgiving) the feed answered 200 with an EMPTY body; Calendar.from_ical('') raised "Found no components where exactly one is
# required: " and internal:sdsu-club-hockey went to error in sport_sources_health. An empty body is transient: rows kept, a warning, no error.
@pytest.mark.parametrize("body", ["", "\r\n", "   \n"])
def test_an_empty_body_is_transient_every_team_counts_as_not_read(body):
    rows = run(body)
    assert list(rows) == []
    assert [(u["program"], u["sport"], u["gender"]) for u in rows.unread] == [("sdsu-club-hockey", "hockey", None)]
    assert "empty" in rows.unread[0]["reason"]


def test_a_body_that_is_not_empty_but_not_ical_is_still_an_error():
    with pytest.raises(Exception):
        run("<html>maintenance</html>")


class Db:
    """sport_events + sport_sources_health in memory (same shape as tests/test_sports_isolation.py)."""

    def __init__(self, rows):
        self.rows, self.health, self.calls, self._result = rows, [], [], []

    def execute(self, sql, params=()):
        self.calls.append((sql, params))
        if sql.lstrip().startswith("SELECT"):
            self._result = [dict(r) for r in self.rows]
        elif "sport_sources_health" in sql:
            self.health.append(params)

    def fetchall(self):
        return self._result


def test_runner_empty_body_keeps_the_rows_and_is_ok_with_a_warning_not_an_error(capsys):
    from datetime import datetime, timedelta, timezone
    # The two games in the synthetic fixture (UIDs 90000001, 90000003); the only changed field is start_at, moved into the future
    # so both are upcoming rows the withdraw step would judge.
    future = datetime.now(timezone.utc) + timedelta(days=30)
    db_rows = [dict(id=i, source_uid=e.source_uid, program_id=e.program_id, sport=e.sport, gender=e.gender, start_at=future + timedelta(days=i),
                    status="scheduled", withdrawn_at=None, missed_runs=1, home_program_id=e.home_program_id, home_name=e.home_name,
                    away_program_id=e.away_program_id, away_name=e.away_name)
               for i, e in enumerate(run(), start=1)]
    db = Db(db_rows)
    assert runner.run_source(db, "brookings_sd", SOURCE, http=Net(feed="").http()) == "ok"
    assert not any(sql.startswith("UPDATE sport_events") or "INSERT INTO sport_events" in sql for sql, _ in db.calls)
    assert [(r["missed_runs"], r["withdrawn_at"]) for r in db.rows] == [(1, None), (1, None)]
    town, sid, last_success, count, warning, _ = db.health[-1]  # the success shape of store.record_health: last_success is set
    assert (town, sid, count) == ("brookings_sd", "internal:sdsu-club-hockey", 0) and last_success is not None
    assert warning.startswith("warning: ") and "empty" in warning and "Found no components" not in warning
    assert "[sports:internal:sdsu-club-hockey] warning:" in capsys.readouterr().out


# --- JSON-LD fallback (owner 2026-12-02): /events/ page 1, only when ?ical=1 answers 200 with an empty body. ------------------------------
# The page is the SYNTHETIC events-parser fixture; each test names the one field it changes. Node "SYNTHETIC Film Six" (url
# /event/synthetic-film-six/2026-12-05/, 2026-12-05 19:00 CT, SYNTHETIC Cinema) gets a home-game title; "SYNTHETIC Concert &amp; Choir"
# (listed in BOTH ld+json blocks, /event/synthetic-concert-one/, 2026-12-01 19:00 CT) gets an away title.
PAGE = (Path(__file__).parent / "fixtures" / "visitbrookings_events_synthetic.html").read_text(encoding="utf-8")
HOCKEY_PAGE = (PAGE.replace('"SYNTHETIC Film Six"', '"Jacks Club Hockey vs SYNTHETIC Opponent A"')
               .replace('"SYNTHETIC Concert &amp; Choir"', '"Jacks Club Hockey at SYNTHETIC Opponent B"'))
EVENTS_URL = "https://visitbrookingssd.com/events/"
ICAL_URL = "https://visitbrookingssd.com/events/?ical=1"


class SiteNet(Net):
    """The feed and /events/ page 1 (status per url)."""

    def __init__(self, feed="", page=HOCKEY_PAGE, page_status=200):
        super().__init__(feed)
        self.page, self.page_status = page, page_status

    def get(self, url, ua):
        if url == EVENTS_URL:
            self.urls.append(url)
            return self.page_status, self.page if self.page_status == 200 else ""
        return super().get(url, ua)


def run_site(net, **param_changes):
    params = {**adapters.merged_params(SOURCE), **param_changes}
    params["_http"] = net.http()
    return adapters.get("internal")(params)


def test_fallback_is_configured_on_the_club_hockey_source():
    assert adapters.merged_params(SOURCE)["jsonld_fallback_url"] == EVENTS_URL


def test_empty_feed_reads_page_one_json_ld_once_with_the_crawl_delay():
    net = SiteNet()
    rows = run_site(net)
    assert net.urls == ["https://visitbrookingssd.com/robots.txt", ICAL_URL, EVENTS_URL]
    assert abs(sum(net.sleeps) - 4.0) < 1e-6   # Crawl-delay 2 s before the feed and before the page
    by_name = {(e.home_name, e.away_name): e for e in rows}
    assert set(by_name) == {(None, "SYNTHETIC Opponent A"), ("SYNTHETIC Opponent B", None)}  # Concert node is in both blocks: one game
    home = by_name[(None, "SYNTHETIC Opponent A")]
    assert home.start_at.astimezone(ZoneInfo("America/Chicago")).strftime("%Y-%m-%d %H:%M") == "2026-12-05 19:00"
    assert (home.home_program_id, home.venue, home.url) == ("sdsu-club-hockey", "SYNTHETIC Cinema",
                                                            "https://visitbrookingssd.com/event/synthetic-film-six/2026-12-05/")
    assert home.source_uid == "visitbrookings:jsonld:https://visitbrookingssd.com/event/synthetic-film-six/#2026-12-05"
    away = by_name[("SYNTHETIC Opponent B", None)]
    assert (away.away_program_id, away.home_program_id) == ("sdsu-club-hockey", None)
    for e in rows:
        assert e.problems() == []
    # page 1 covers only the next days: the team still counts as not read, so nothing is missed or withdrawn on its account
    assert [u["program"] for u in rows.unread] == ["sdsu-club-hockey"]
    assert "empty" in rows.unread[0]["reason"] and "2 game(s)" in rows.unread[0]["reason"] and len(rows.unread[0]["reason"]) <= 120
    assert rows.identity_by_url


def test_the_page_without_a_team_title_gives_no_games():
    """Unchanged synthetic page: no node is titled for a configured team (the page has no CATEGORIES; the title alone selects)."""
    rows = run_site(SiteNet(page=PAGE))
    assert list(rows) == [] and len(rows.unread) == 1


def test_a_feed_with_a_body_never_reads_the_page():
    net = SiteNet(feed=FEED)
    assert len(run_site(net)) == 2 and EVENTS_URL not in net.urls


@pytest.mark.parametrize("alt", ["https://visitbrookingssd.com/events/page/2/", "https://visitbrookingssd.com/events/?eventDate=2026-12-05",
                                 "https://visitbrookingssd.com/events/?paged=2", "https://example.org/events/", "http://visitbrookingssd.com/events/"])
def test_refused_fallback_addresses_are_never_fetched(alt):
    net = SiteNet()
    rows = run_site(net, jsonld_fallback_url=alt)
    assert list(rows) == [] and net.urls == ["https://visitbrookingssd.com/robots.txt", ICAL_URL]


def test_a_403_on_the_page_is_a_no_not_retried_and_the_feed_stays_a_transient_warning():
    net = SiteNet(page_status=403)
    rows = run_site(net)
    assert list(rows) == [] and net.urls.count(EVENTS_URL) == 1
    assert "empty" in rows.unread[0]["reason"] and "not read" in rows.unread[0]["reason"]


def _stored(uid, url, local):
    from datetime import datetime
    start = datetime.fromisoformat(local).replace(tzinfo=ZoneInfo("America/Chicago"))
    return dict(id=1, source_uid=uid, url=url, program_id="sdsu-club-hockey", sport="hockey", gender=None, start_at=start, status="scheduled",
                withdrawn_at=None, missed_runs=0, home_program_id="sdsu-club-hockey", home_name=None, away_program_id=None, away_name="x")


def _upserted_uids(db):
    return [params[2] for sql, params in db.calls if "INSERT INTO sport_events" in sql]


def test_runner_page_game_takes_the_stored_feed_uid_no_second_row():
    """Stored row: the feed's uid for the Film Six node's game (only changed fields: uid/url/start set to that node's)."""
    db = Db([_stored("visitbrookings:90000006:2026-12-05", "https://visitbrookingssd.com/event/synthetic-film-six/2026-12-05/", "2026-12-05T19:00")])
    assert runner.run_source(db, "brookings_sd", SOURCE, http=SiteNet().http()) == "ok"
    assert sorted(_upserted_uids(db)) == sorted(["visitbrookings:90000006:2026-12-05",
                                                 "visitbrookings:jsonld:https://visitbrookingssd.com/event/synthetic-concert-one/#2026-12-01"])
    assert not any(sql.startswith("UPDATE sport_events") for sql, _ in db.calls)   # nothing missed or withdrawn


def test_runner_feed_back_updates_the_page_row_instead_of_adding_one():
    """Stored row: a page row for the fixture feed's game 90000001 (synthetic-hockey-a, 2026-11-08 11:00 CT)."""
    page_uid = "visitbrookings:jsonld:https://visitbrookingssd.com/event/synthetic-hockey-a/#2026-11-08"
    db = Db([_stored(page_uid, "https://visitbrookingssd.com/event/synthetic-hockey-a/2026-11-08/", "2026-11-08T11:00")])
    assert runner.run_source(db, "brookings_sd", SOURCE, http=Net().http()) == "ok"
    assert _upserted_uids(db) == [page_uid, "visitbrookings:90000003:2026-11-14"]


def test_runner_other_day_same_url_is_not_merged():
    db = Db([_stored("visitbrookings:90000006:2026-12-04", "https://visitbrookingssd.com/event/synthetic-film-six/", "2026-12-04T19:00")])
    runner.run_source(db, "brookings_sd", SOURCE, http=SiteNet().http())
    assert "visitbrookings:90000006:2026-12-04" not in _upserted_uids(db)


def test_config_is_valid_and_the_two_sources_have_their_own_ids():
    assert validate_sports_config(CFG) == []
    ids = [runner.source_id(s) for s in CFG["sports"]["sources"]]
    assert ids == ["internal:sdsu", "internal:sdsu-club-hockey"]
    club = next(p for p in CFG["sports"]["programs"] if p["id"] == "sdsu-club-hockey")
    assert club["kind"] == "club" and club["level_default"] == "amateur"
