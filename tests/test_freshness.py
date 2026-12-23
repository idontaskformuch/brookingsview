"""scripts/check_freshness.py: limits, the token date, which jobs are active, and (qa/report.py) that the watchdogs never close each other's issues."""
import json
import re
from datetime import date, datetime, timedelta, timezone
from pathlib import Path

import pytest

from qa.report import CLEAN_MARK, REGISTRY, fingerprint, group, plan_actions, render_issue
from scripts import check_freshness as cf

ROOT = Path(__file__).resolve().parent.parent
NOW = datetime(2026, 11, 8, 12, 0, tzinfo=timezone.utc)


# ---------------------------------------------------------------- limits

@pytest.mark.parametrize("kind,hours", [("sport", 26), ("weather", 3), ("alerts", 2), ("safety", 3)])
def test_limits_are_the_agreed_ones(kind, hours):
    assert cf.LIMIT_HOURS[kind] == hours


@pytest.mark.parametrize("kind", ["sport", "weather", "alerts", "safety"])
def test_exactly_at_limit_is_fresh_just_over_is_stale(kind):
    h = cf.LIMIT_HOURS[kind]
    assert not cf.is_stale(NOW - timedelta(hours=h), NOW, h)
    assert cf.is_stale(NOW - timedelta(hours=h, minutes=1), NOW, h)


def test_never_succeeded_is_stale():
    assert cf.is_stale(None, NOW, 36)
    f = cf.stale_finding("alerts", "glasgow", "alerts", None, NOW)
    assert f["check"] == "ops.alerts-freshness" and "never" in f["message"] and "2 h" in f["message"]


def test_weather_timestamp_parses_the_workers_z_suffix():
    assert cf._parse_ts("2026-11-08T13:00:51Z") == datetime(2026, 11, 8, 13, 0, 51, tzinfo=timezone.utc)
    assert cf._parse_ts(None) is None and cf._parse_ts("") is None


# ---------------------------------------------------------------- token

def test_token_issue_opens_from_2027_09_21_and_not_a_day_earlier():
    assert cf.TOKEN_EXPIRES == date(2027, 10, 21)
    assert cf.token_findings(date(2027, 9, 20)) == []
    first = cf.token_findings(date(2027, 9, 21))
    assert len(first) == 1 and first[0]["check"] == "ops.token-expiry" and "expires in 30 days" in first[0]["message"]
    assert "expires today" in cf.token_findings(date(2027, 10, 21))[0]["message"]
    assert "has expired" in cf.token_findings(date(2027, 11, 1))[0]["message"]
    assert cf.token_findings(date(2026, 11, 8)) == []


# ---------------------------------------------------------------- active jobs mirror the Worker and the configs

def towns_in(ts_path: str) -> list[str]:
    return re.findall(r"townId: '([a-z_]+)'", (ROOT / ts_path).read_text(encoding="utf-8"))


def test_town_lists_mirror_the_worker():
    assert cf.ALERT_TOWNS == towns_in("cron-dispatcher/src/alerts/towns.ts")
    assert cf.WEATHER_TOWNS == towns_in("cron-dispatcher/src/weather/towns.ts")
    assert cf.SAFETY_TOWNS == towns_in("cron-dispatcher/src/safety/towns.ts")


def test_sport_sources_are_exactly_the_enabled_ones_in_the_configs():
    got = cf.sport_sources()
    assert ("brookings_sd", "internal:sdsu") in got
    for town in cf.ALL_TOWNS:
        block = json.loads((ROOT / "configs" / f"{town}.json").read_text(encoding="utf-8")).get("sports") or {}
        mine = [s for t, s in got if t == town]
        assert bool(mine) == (block.get("enabled") is True or block.get("collect") is True)


def test_sport_sources_skip_a_disabled_town(tmp_path):
    for town in cf.ALL_TOWNS:
        (tmp_path / f"{town}.json").write_text(json.dumps({"sports": {"enabled": False, "sources": [{"adapter": "internal", "program": "x"}]}}), encoding="utf-8")
    assert cf.sport_sources(tmp_path) == []


def test_sport_sources_include_a_collect_only_town(tmp_path):
    for town in cf.ALL_TOWNS:
        (tmp_path / f"{town}.json").write_text(json.dumps({"sports": {"enabled": False, "collect": True, "sources": [{"adapter": "sportmonks", "program": "p"}]}}), encoding="utf-8")
    assert {s for _, s in cf.sport_sources(tmp_path)} == {"sportmonks:p"}


def test_every_check_id_is_in_the_qa_registry_as_hard():
    for cid in cf.FRESHNESS_CHECKS:
        assert REGISTRY[cid]["severity"] == "hard" and REGISTRY[cid]["born_from"] and REGISTRY[cid]["what"]


# ---------------------------------------------------------------- issues do not close each other

def issue_for(finding: dict, comments=None) -> dict:
    fp = fingerprint(finding)
    _, body = render_issue(fp, group([finding])[fp])
    return {"number": 1, "body": body, "comments": comments if comments is not None else [CLEAN_MARK] * 5}


ALL_TOWNS_SCOPE = set(cf.ALL_TOWNS) | {cf.TOKEN_TOWN}


def test_each_freshness_check_has_its_own_fingerprint_for_the_same_town():
    fps = {fingerprint(cf.stale_finding(k, "moreno_valley_ca", k, None, NOW)) for k in ("weather", "alerts", "safety")}
    assert len(fps) == 3
    assert fingerprint(cf.stale_finding("alerts", "moreno_valley_ca", "alerts", None, NOW)) != fingerprint(
        {"check": "ops.scrape-liveness", "town": "moreno_valley_ca", "pattern": "moreno_valley_ca"})


def test_freshness_run_never_closes_scrape_liveness_or_web_qa_issues():
    scrape = issue_for({"check": "ops.scrape-liveness", "town": "brookings_sd", "pattern": "brookings_sd"})
    web = issue_for({"check": "web.noindex-sitemap", "town": "brookings_sd", "pattern": "/s/*", "path": "/s/a/"})
    in_scope = lambda c: c in cf.FRESHNESS_CHECKS  # noqa: E731
    assert plan_actions([], [scrape, web], clean_to_close=2, scope_towns=ALL_TOWNS_SCOPE, scope_checks=in_scope) == []


def test_scrape_and_qa_runs_never_close_a_freshness_issue():
    stale = issue_for(cf.stale_finding("weather", "brookings_sd", "weather", None, NOW))
    assert plan_actions([], [stale], clean_to_close=2, scope_towns={"brookings_sd"}, scope_checks=lambda c: c == "ops.scrape-liveness") == []
    assert plan_actions([], [stale], clean_to_close=3, scope_towns={"brookings_sd"}, scope_checks=lambda c: not c.startswith("ops.")) == []


def test_a_freshness_issue_does_close_after_two_clean_runs_in_its_own_scope():
    stale = issue_for(cf.stale_finding("weather", "brookings_sd", "weather", None, NOW), comments=[CLEAN_MARK])
    acts = plan_actions([], [stale], clean_to_close=2, scope_towns=ALL_TOWNS_SCOPE, scope_checks=lambda c: c in cf.FRESHNESS_CHECKS)
    assert [a["op"] for a in acts] == ["close"]


def test_a_run_with_only_some_checks_leaves_the_others_issues_alone():
    # --only sport weather: the open alerts issue must not be commented clean just because alerts were not checked
    alerts = issue_for(cf.stale_finding("alerts", "glasgow", "alerts", None, NOW), comments=[])
    only = {cf.CHECK_ID[k] for k in ("sport", "weather")}
    assert plan_actions([], [alerts], clean_to_close=2, scope_towns=ALL_TOWNS_SCOPE, scope_checks=lambda c: c in only) == []


def test_the_token_issue_is_in_scope_for_its_own_run_and_closes_itself():
    tok = issue_for(cf.token_findings(date(2027, 9, 25))[0], comments=[CLEAN_MARK])
    acts = plan_actions([], [tok], clean_to_close=2, scope_towns=ALL_TOWNS_SCOPE, scope_checks=lambda c: c in cf.FRESHNESS_CHECKS)
    assert [a["op"] for a in acts] == ["close"]


def test_existing_callers_keep_their_old_behaviour_without_scope_checks():
    stale = issue_for(cf.stale_finding("weather", "brookings_sd", "weather", None, NOW), comments=[CLEAN_MARK])
    assert [a["op"] for a in plan_actions([], [stale], clean_to_close=2, scope_towns={"brookings_sd"})] == ["close"]


def test_workflow_runs_every_third_hour_on_an_odd_minute_and_only_the_freshness_script():
    yml = (ROOT / ".github" / "workflows" / "freshness-check.yml").read_text(encoding="utf-8")
    m = re.search(r'cron: "(\d+) \*/3 \* \* \*"', yml)
    assert m and int(m.group(1)) % 2 == 1
    assert "python -m scripts.check_freshness" in yml and "issues: write" in yml


def test_heartbeat_job_names_match_the_worker():
    ts = (ROOT / "cron-dispatcher" / "src" / "heartbeat.ts").read_text(encoding="utf-8")
    jobs = re.search(r"HEARTBEAT_JOBS = \[([^\]]*)\]", ts).group(1)
    assert re.findall(r"'([a-z]+)'", jobs) == ["alerts", "safety"]
    sql = (ROOT / "scripts" / "check_freshness.py").read_text(encoding="utf-8")
    assert '(("alerts", ALERT_TOWNS), ("safety", SAFETY_TOWNS))' in sql


def test_migration_069_has_the_columns_the_worker_and_the_check_use():
    sql = (ROOT / "db" / "migrations" / "069_dispatcher_heartbeat.sql").read_text(encoding="utf-8")
    for col in ("town_id", "job", "last_ok", "last_error", "last_error_at", "PRIMARY KEY (town_id, job)"):
        assert col in sql


# ---------------------------------------------------------------- evening register (owner 2026-11-08)

def conf(days: float) -> datetime:
    return NOW - timedelta(days=days)


def test_register_minimums_margins_and_towns_are_the_agreed_ones():
    assert cf.REGISTER_MIN_VENUES == {"glasgow": 4, "broomfield_co": 1}
    assert (cf.REGISTER_DATED_DAYS, cf.REGISTER_RECURRING_DAYS, cf.REGISTER_CHECK_MAX_DAYS) == (8, 36, 9)
    assert cf.CHECK_ID["register"] == "ops.evening-register-freshness"


def test_register_towns_are_exactly_the_configs_with_venues_and_all_have_a_minimum():
    assert set(cf.register_towns()) == set(cf.REGISTER_MIN_VENUES)


def test_dated_rule_counts_eight_days_recurring_thirty_six():
    assert cf.valid_register_venues([("a", "dated", conf(8))], NOW) == {"a"}
    assert cf.valid_register_venues([("a", "dated", conf(8.01))], NOW) == set()
    assert cf.valid_register_venues([("b", "recurring", conf(36))], NOW) == {"b"}
    assert cf.valid_register_venues([("b", "recurring", conf(36.01))], NOW) == set()
    # the state of 2026-11-08: dated rules confirmed 10-29 (10 days) are out, the recurring one (10 days) is in
    assert cf.valid_register_venues([("citizens", "dated", conf(10)), ("nns", "recurring", conf(10))], NOW) == {"nns"}


def test_a_venue_counts_once_however_many_rules_it_has_and_unknown_kinds_never_count():
    rows = [("a", "dated", conf(1)), ("a", "dated", conf(2)), ("a", "recurring", conf(3)), ("z", "other", conf(1)), ("n", "dated", None)]
    assert cf.valid_register_venues(rows, NOW) == {"a"}


def test_glasgow_alarms_below_four_not_at_four():
    assert cf.register_findings("glasgow", 4, conf(1), NOW) == []
    f = cf.register_findings("glasgow", 3, conf(1), NOW)
    assert len(f) == 1 and f[0]["check"] == "ops.evening-register-freshness" and "only 3" in f[0]["message"] and "minimum 4" in f[0]["message"]


def test_broomfield_alarms_only_at_zero():
    assert cf.register_findings("broomfield_co", 1, conf(1), NOW) == []
    assert len(cf.register_findings("broomfield_co", 0, conf(1), NOW)) == 1


def test_last_check_alarm_at_more_than_nine_days_or_never():
    assert cf.register_findings("glasgow", 7, conf(9), NOW) == []
    old = cf.register_findings("glasgow", 7, conf(9.01), NOW)
    assert len(old) == 1 and "last venue check" in old[0]["message"]
    assert "never" in cf.register_findings("glasgow", 7, None, NOW)[0]["message"]


def test_both_register_alarms_of_a_town_land_in_one_issue_a_different_town_in_another():
    both = cf.register_findings("glasgow", 0, None, NOW)
    assert len(both) == 2 and len({fingerprint(x) for x in both}) == 1
    assert len(group(both)) == 1
    assert fingerprint(both[0]) != fingerprint(cf.register_findings("broomfield_co", 0, None, NOW)[0])


def test_register_issue_is_in_the_freshness_scope_and_never_closed_by_other_runs():
    f = cf.register_findings("glasgow", 0, None, NOW)[0]
    stale = issue_for(f, comments=[CLEAN_MARK])
    assert [a["op"] for a in plan_actions([], [stale], clean_to_close=2, scope_towns=ALL_TOWNS_SCOPE, scope_checks=lambda c: c in cf.FRESHNESS_CHECKS)] == ["close"]
    assert plan_actions([], [stale], clean_to_close=2, scope_towns=ALL_TOWNS_SCOPE, scope_checks=lambda c: c == "ops.scrape-liveness") == []


# ---------------------------------------------------------------- ops.sport-warning: the same `warning:` for more than 3 days

WARN = "warning: mens-basketball: not read (RuntimeError: /sports/mens-basketball/schedule/text answered None (after one retry)); its rows were left as they were"


def test_a_warning_older_than_three_days_opens_a_finding_that_names_the_source_and_the_warning():
    f = cf.sport_warning_finding("brookings_sd", "internal:sdsu", WARN, NOW - timedelta(days=3, minutes=1), NOW)
    assert f["check"] == "ops.sport-warning" == cf.CHECK_ID["sportwarn"] and f["town"] == "brookings_sd" and f["pattern"] == "internal:sdsu"
    assert "mens-basketball" in f["message"] and "3.0 days" in f["message"]


def test_three_days_exactly_and_younger_warnings_are_quiet():
    assert cf.sport_warning_finding("t", "s", WARN, NOW - timedelta(days=3), NOW) is None
    assert cf.sport_warning_finding("t", "s", WARN, NOW - timedelta(hours=5), NOW) is None


def test_errors_clean_runs_and_missing_data_are_not_warnings():
    old = NOW - timedelta(days=9)
    for text in (None, "", "RuntimeError: x answered None", "skipped: robots.txt disallows"):
        assert cf.sport_warning_finding("t", "s", text, old, NOW) is None
    assert cf.sport_warning_finding("t", "s", WARN, None, NOW) is None


def test_collect_checks_every_active_source_and_the_issue_closes_when_the_warning_is_gone(monkeypatch):
    monkeypatch.setattr(cf, "sport_sources", lambda: [("brookings_sd", "internal:sdsu"), ("brookings_sd", "internal:sdsu-club-hockey")])
    rows = {"internal:sdsu": (WARN, NOW - timedelta(days=4)), "internal:sdsu-club-hockey": (None, None)}

    class Conn:
        def execute(self, sql, params):
            self.row = rows.get(params[1])
            return self

        def fetchone(self):
            return self.row

    findings, lines = cf.collect(Conn(), NOW, {"sportwarn"}, NOW.date())
    assert [(f["check"], f["pattern"]) for f in findings] == [("ops.sport-warning", "internal:sdsu")] and len(lines) == 2
    # once the warning is gone the next run reports nothing for it: the existing close rule (two clean runs) then closes the issue
    rows["internal:sdsu"] = (None, None)
    assert cf.collect(Conn(), NOW, {"sportwarn"}, NOW.date())[0] == []
    open_issue = issue_for(findings[0], comments=[CLEAN_MARK])  # the earlier clean run plus this one = two clean runs
    acts = plan_actions([], [open_issue], clean_to_close=2, scope_towns=ALL_TOWNS_SCOPE, scope_checks=lambda c: c in cf.FRESHNESS_CHECKS)
    assert [a["op"] for a in acts] == ["close"]
    # and a run that checks only the sport freshness leaves the warning issue alone
    assert plan_actions([], [open_issue], clean_to_close=2, scope_towns=ALL_TOWNS_SCOPE, scope_checks=lambda c: c == cf.CHECK_ID["sport"]) == []


# ---------------------------------------------------------------- ops.ical-empty: one events feed answering an empty body for > 3 days
# 2026-11-26 Brookings' "chamber" feed (configs/brookings_sd.json) answered 200 with an empty body. The events run stays 'ok' (the other
# feeds are read) and ops.scrape-liveness / the per-town events staleness (MAX(created_at) over every feed) cannot see one silent feed.

EMPTY = "warning: empty response body: chamber"


def runs_every_12h(days: float, text: str | None, until: datetime = NOW) -> list[tuple]:
    n = int(days * 2)
    return [(until - timedelta(hours=12 * (n - i)), text) for i in range(n + 1)]


def test_an_empty_body_in_every_run_for_more_than_three_days_opens_a_finding_per_feed():
    runs = runs_every_12h(3.5, EMPTY)
    [f] = cf.ical_empty_findings("brookings_sd", runs, NOW)
    assert f["check"] == "ops.ical-empty" == cf.CHECK_ID["icalempty"] and f["town"] == "brookings_sd" and f["pattern"] == "events/chamber"
    assert "chamber" in f["message"] and "3.5 days" in f["message"]


def test_three_days_or_less_is_quiet():
    assert cf.ical_empty_findings("brookings_sd", runs_every_12h(3, EMPTY), NOW) == []
    assert cf.ical_empty_findings("brookings_sd", runs_every_12h(0.5, EMPTY), NOW) == []


def test_one_good_run_in_between_restarts_the_count_and_a_good_latest_run_is_quiet():
    runs = runs_every_12h(5, EMPTY)
    i = len(runs) - 4  # 1.5 days ago the feed answered with a body
    runs[i] = (runs[i][0], None)
    assert cf.ical_empty_findings("brookings_sd", runs, NOW) == []
    assert cf.ical_empty_findings("brookings_sd", runs_every_12h(5, EMPTY)[:-1] + [(NOW, None)], NOW) == []
    assert cf.ical_empty_findings("brookings_sd", [], NOW) == []


def test_two_empty_feeds_are_two_findings_and_other_texts_are_ignored():
    runs = runs_every_12h(4, "warning: empty response body: library, chamber")
    assert sorted(f["pattern"] for f in cf.ical_empty_findings("brookings_sd", runs, NOW)) == ["events/chamber", "events/library"]
    assert cf.ical_empty_findings("brookings_sd", runs_every_12h(4, "agenda HTTP 403 (möte 12)"), NOW) == []


def test_collect_reads_the_events_runs_of_every_town():
    seen = []

    class Conn:
        def execute(self, sql, params):
            seen.append(params[0])
            self.rows = runs_every_12h(4, EMPTY) if params[0] == "brookings_sd" else []
            return self

        def fetchall(self):
            return self.rows

    findings, lines = cf.collect(Conn(), NOW, {"icalempty"}, NOW.date())
    assert seen == cf.ALL_TOWNS and len(lines) == len(cf.ALL_TOWNS)
    assert [(f["check"], f["town"], f["pattern"]) for f in findings] == [("ops.ical-empty", "brookings_sd", "events/chamber")]


def test_the_store_keeps_the_time_of_the_first_identical_warning():
    import inspect
    from sports import store
    sql = inspect.getsource(store.record_health)
    assert "IS NOT DISTINCT FROM EXCLUDED.last_error" in sql and "COALESCE(sport_sources_health.last_error_at, EXCLUDED.last_error_at)" in sql


# ---------------------------------------------------------------- opening hours verified (owner 2026-11-25)
# Real rows: brookings_sd/city-hall (verified_date 2026-10-15, verification_method NULL) and glasgow/the-mitchell-library
# (verified 2026-11-25 by the facility-hours re-verification, glasgow_life_page).
CITY_HALL = ("brookings_sd", "city-hall", date(2026, 10, 15), None)
MITCHELL = ("glasgow", "the-mitchell-library", date(2026, 11, 25), "glasgow_life_page")


def test_hours_warn_ten_days_before_the_site_hides_them():
    assert (cf.HOURS_WARN_DAYS, cf.HOURS_HIDDEN_DAYS) == (35, 45)


def test_hours_older_than_35_days_is_a_finding_fresh_is_not():
    found = cf.hours_findings([CITY_HALL, MITCHELL], date(2026, 11, 25))
    assert [(f["town"], f["path"]) for f in found] == [("brookings_sd", "/brookings_sd/hours-verified/city-hall")]
    assert found[0]["check"] == "ops.hours-verified" == cf.CHECK_ID["hours"]
    assert "last verified 2026-10-15 (41 days ago)" in found[0]["message"]


def test_hours_exactly_35_days_is_fresh_36_is_a_finding():
    # The Mitchell's row with the one changed field marked: the day of the check.
    assert cf.hours_findings([MITCHELL], date(2026, 12, 30)) == []
    assert len(cf.hours_findings([MITCHELL], date(2026, 12, 31))) == 1


def test_hours_never_verified_is_a_finding():
    # City hall's row with the one changed field marked: verified_date NULL.
    found = cf.hours_findings([(*CITY_HALL[:2], None, None)], date(2026, 11, 25))
    assert len(found) == 1 and "never verified" in found[0]["message"]


def test_unconfirmed_hours_are_read_from_the_site_config():
    # site/src/config/hours-scope.ts UNCONFIRMED_HOURS, the one list the site hides (owner 2026-11-25).
    assert cf.unconfirmed_hours() == {("broomfield_co", "broomfield-auditorium")}


def test_hours_hidden_as_unconfirmed_are_not_a_finding():
    # broomfield_co/broomfield-auditorium as on file 2026-11-25: verified 2026-09-13, rows entered by hand, hidden on the site.
    auditorium = ("broomfield_co", "broomfield-auditorium", date(2026, 9, 13), "manual")
    assert len(cf.hours_findings([auditorium], date(2026, 11, 25))) == 1
    assert cf.hours_findings([auditorium], date(2026, 11, 25), cf.unconfirmed_hours()) == []


# ---------------------------------------------------------------- ops.evening-register-cutoff: one issue per cut-off venue, linked from the alert
# Real status_reason rows: glasgow/swg3 after run 45701360375 (2026-11-25), glasgow/oran-mor's ordinary reason (21 rules kept ...).
SWG3_CUT = ("swg3", "cut-off reply (the model stopped at max_tokens); 0 rules kept, 1 rejected, 0 detail pages read")
ORAN_OK = ("oran-mor", "21 rules kept, 22 rejected, 10 detail pages read")


def test_a_cut_off_venue_opens_its_own_issue_and_an_ordinary_one_does_not():
    found = cf.register_cut_findings("glasgow", [ORAN_OK, SWG3_CUT, ("gft", None)])
    assert len(found) == 1 and found[0]["check"] == "ops.evening-register-cutoff" == cf.CHECK_ID["registercut"]
    assert found[0]["pattern"] == "evening-register-cutoff/swg3" and "swg3" in found[0]["message"]
    assert "ops.evening-register-cutoff" in REGISTRY
    two = cf.register_cut_findings("glasgow", [SWG3_CUT, ("oran-mor", SWG3_CUT[1])])
    assert len(group(two)) == 2  # one issue per venue


def test_the_alerts_link_finds_the_issue_the_check_opens():
    """2026-11-25: the annotation pointed to '.github#28', which is no issue. The link's title search must match the issue's real title."""
    from urllib.parse import parse_qs, urlparse
    from scripts.refresh_evening_register import cut_off_issue_link
    f = cf.register_cut_findings("glasgow", [SWG3_CUT])[0]
    title, _ = render_issue(fingerprint(f), group([f])[fingerprint(f)])
    q = parse_qs(urlparse(cut_off_issue_link("glasgow", "swg3")).query)["q"][0]
    assert ".github" not in q
    for phrase in re.findall(r'"([^"]+)"', q):
        assert phrase in title, (phrase, title)


def test_the_cut_off_check_only_opens_issues_and_sends_no_second_alert(monkeypatch):
    sent = []
    monkeypatch.setattr(cf, "reconcile", lambda *a, **k: sent.append(a) or [])
    monkeypatch.setattr(cf, "_alert", lambda *a, **k: sent.append(a))
    cf.notify(None, cf.register_cut_findings("glasgow", [SWG3_CUT]), {cf.CHECK_ID["registercut"]})
    assert sent == []


def test_the_cut_off_issue_closes_when_the_next_check_is_clean():
    f = cf.register_cut_findings("glasgow", [SWG3_CUT])[0]
    stale = issue_for(f, comments=[CLEAN_MARK])
    assert [a["op"] for a in plan_actions([], [stale], clean_to_close=2, scope_towns=ALL_TOWNS_SCOPE,
                                          scope_checks=lambda c: c == cf.CHECK_ID["registercut"])] == ["close"]


def test_the_register_workflow_runs_the_cut_off_check_and_has_the_alert_webhook():
    wf = (Path(__file__).resolve().parent.parent / ".github" / "workflows" / "evening-register.yml").read_text(encoding="utf-8")
    assert "python -m scripts.check_freshness --only registercut" in wf
    assert "ALERT_WEBHOOK: ${{ secrets.ALERT_WEBHOOK }}" in wf and "issues: write" in wf


# ---------------------------------------------------------------- manual hours about to be hidden (owner 2026-12-01, issue #21)
# Real row: brookings_sd/public-library, verification_method 'manual', verified 2026-10-23 (no job re-reads a manual row; the site hides
# hours from day 46, 2026-12-08). One issue per town, from 14 days before the site hides them.
LIBRARY = ("brookings_sd", "public-library", date(2026, 10, 23), "manual")


def test_manual_hours_hidden_within_14_days_is_a_finding():
    assert cf.MANUAL_EXPIRY_DAYS == 14
    assert cf.manual_expiry_findings([LIBRARY], date(2026, 11, 23)) == []            # hidden 2026-12-08: 15 days away
    found = cf.manual_expiry_findings([LIBRARY], date(2026, 11, 24))                  # 14 days away
    assert [(f["check"], f["town"], f["pattern"], f["path"]) for f in found] == [
        ("ops.hours-manual-expiring", "brookings_sd", "hours-manual", "/brookings_sd/hours-manual/public-library")]
    assert "hidden on the site from 2026-12-08 (in 14 days)" in found[0]["message"] and "re-verify by hand" in found[0]["message"]
    assert cf.CHECK_ID["manualexpiry"] == "ops.hours-manual-expiring"


def test_only_manual_rows_and_already_hidden_rows_say_so():
    # The same row with the one changed field marked: verification_method facility_catalog (a job re-reads it): no finding here.
    assert cf.manual_expiry_findings([(*LIBRARY[:3], "facility_catalog")], date(2026, 12, 1)) == []
    # past day 45 the hours are already hidden: still a finding, worded as hidden
    found = cf.manual_expiry_findings([LIBRARY], date(2026, 12, 9))
    assert len(found) == 1 and "hidden on the site since 2026-12-08" in found[0]["message"]


def test_manual_rows_hidden_as_unconfirmed_are_skipped():
    auditorium = ("broomfield_co", "broomfield-auditorium", date(2026, 9, 13), "manual")
    assert cf.manual_expiry_findings([auditorium], date(2026, 11, 25), cf.unconfirmed_hours()) == []


def test_link_only_places_are_skipped_by_both_hours_checks():
    # Owner 2026-12-01 (issue #21): the SDSU museums show only a link to their own page (site/src/lib/hours-link-only.ts), so neither
    # hours check reports them. Real rows: brookings_sd places 219 and 220, manual, verified 2026-10-23 (the site would hide them 2026-12-08).
    museums = [("brookings_sd", "south-dakota-art-museum", date(2026, 10, 23), "manual"),
               ("brookings_sd", "south-dakota-agricultural-heritage-museum", date(2026, 10, 23), "manual")]
    link_only = cf.hours_link_only()
    assert {("brookings_sd", "mccrory-gardens"), ("brookings_sd", "childrens-museum-of-south-dakota"),
            *[(t, s) for t, s, _, _ in museums],
            # owner 2026-12-17: the two Broomfield post offices link to their USPS location pages (places 163, 164)
            ("broomfield_co", "usps-broomfield"), ("broomfield_co", "usps-broomfield-eagle-view")} == link_only
    assert len(cf.manual_expiry_findings(museums, date(2026, 12, 1))) == 2                 # without the skip: two findings
    assert cf.manual_expiry_findings(museums, date(2026, 12, 1), cf.hours_skip()) == []
    assert cf.hours_findings(museums, date(2026, 12, 1), cf.hours_skip()) == []
    assert cf.manual_expiry_findings([LIBRARY], date(2026, 12, 1), cf.hours_skip()) != []  # the library is not link-only
    src = Path(cf.__file__).read_text(encoding="utf-8")
    assert "hours_findings(rows, today, hours_skip())" in src and "manual_expiry_findings(hour_rows, today, hours_skip())" in src


# ---------------------------------------------------------------- school calendars (owner 2026-12-05)
# The real snapshots in the repo: Brookings' latest "No School" event is 39356549 "No School - April Spring Break" (2027-04-15 ..
# 2027-04-16) and its last event 39356561 "Staff Development" ends 2027-05-21; BVSD's latest break is spring break 2027-03-15 ..
# 2027-03-19, last day of school 2027-05-20; St. Vrain's spring break 2027-03-15 .. 2027-03-19, last day 2027-05-27.

def _by(cals):
    return {(c["town"], c["slug"]): c for c in cals}


def test_school_calendar_snapshots_are_read():
    cals = _by(cf.school_calendars())
    assert cals[("brookings_sd", "district")]["last_break"] == "2027-04-16" and cals[("brookings_sd", "district")]["year_end"] == "2027-05-21"
    assert cals[("broomfield_co", "bvsd")]["last_break"] == "2027-03-19" and cals[("broomfield_co", "bvsd")]["year_end"] == "2027-05-20"
    assert cals[("broomfield_co", "svvsd")]["last_break"] == "2027-03-19" and cals[("broomfield_co", "svvsd")]["year_end"] == "2027-05-27"


def test_school_calendar_quiet_until_30_days_before_the_last_break():
    cals = cf.school_calendars()
    assert cf.school_calendar_findings(cals, date(2026, 12, 5)) == []
    # 2027-02-17: BVSD/St. Vrain spring break ends 2027-03-19, 30 days away -> still quiet; one day later both warn
    assert cf.school_calendar_findings(cals, date(2027, 2, 17)) == []
    f = cf.school_calendar_findings(cals, date(2027, 2, 18))
    assert sorted(x["pattern"] for x in f) == ["school-calendar/bvsd", "school-calendar/svvsd"]
    assert all(x["check"] == "ops.school-calendar-freshness" == cf.CHECK_ID["schoolcal"] for x in f)
    assert "latest known no-school day 2027-03-19 is in 29 days" in f[0]["message"]
    assert all("kör scripts/refresh_school_calendar.py" in x["message"] for x in f)


def test_school_calendar_brookings_warns_and_names_the_script_command():
    f = [x for x in cf.school_calendar_findings(cf.school_calendars(), date(2027, 3, 18)) if x["town"] == "brookings_sd"]
    assert len(f) == 1 and f[0]["path"] == "/brookings_sd/school-calendar/district"
    assert "Brookings School District 05-1: latest known no-school day 2027-04-16 is in 29 days" in f[0]["message"]
    assert f[0]["message"].endswith("kör scripts/refresh_school_calendar.py --town brookings_sd.")


def test_school_calendar_year_ended_and_past_break_are_both_named():
    f = [x for x in cf.school_calendar_findings(cf.school_calendars(), date(2027, 5, 22)) if x["town"] == "brookings_sd"][0]
    assert "has passed" in f["message"] and "the school year in the data ended 2027-05-21" in f["message"]
    synthetic = [{"town": "brookings_sd", "slug": "district", "name": "X", "last_break": None, "year_end": None, "refresh": "r"}]
    assert "no no-school day in the data" in cf.school_calendar_findings(synthetic, date(2026, 12, 5))[0]["message"]


def test_school_calendar_check_is_wired_into_collect_and_qa():
    src = Path(cf.__file__).read_text(encoding="utf-8")
    assert 'if "schoolcal" in only:' in src and "school_calendar_findings(cals, today)" in src
    checks = json.loads((ROOT / "qa" / "checks.json").read_text(encoding="utf-8"))["checks"]
    assert "ops.school-calendar-freshness" in checks


def test_glasgow_term_dates_warn_from_1_may_2028_when_2028_29_is_missing():
    # The real file (owner 2026-12-08): 2026/27 and 2027/28 pasted from glasgow.gov.uk/article/4276.
    g = [c for c in cf.school_calendars() if c["town"] == "glasgow"]
    assert len(g) == 1 and g[0]["latest_year"] == "2027/28" and g[0]["next_year"] == "2028/29" and g[0]["next_year_due"] == "2028-05-01"
    assert [f for f in cf.school_calendar_findings(g, date(2028, 4, 30))] == []
    assert cf.school_calendar_findings(g, date(2026, 12, 8)) == []
    f = cf.school_calendar_findings(g, date(2028, 5, 1))
    assert len(f) == 1 and f[0]["check"] == "ops.school-calendar-freshness" and f[0]["path"] == "/glasgow/school-calendar/council"
    assert f[0]["message"] == ("Glasgow City Council: läsåret 2028/29 saknas i datan (senaste 2027/28); "
                               "be ägaren klistra in nästa läsår från glasgow.gov.uk/article/4276.")


def test_collect_schoolcal_summary_survives_a_council_entry_without_last_break():
    # Regression 2026-12-09: the real Glasgow file (83e198ba) gives an entry with latest_year/next_year_due and no last_break/year_end;
    # the summary line in collect() read c['last_break'] for every entry and the whole run crashed (KeyError) before any alert was sent.
    findings, lines = cf.collect(None, datetime(2026, 12, 10, 12, tzinfo=timezone.utc), {"schoolcal"}, date(2026, 12, 10))
    assert findings == []
    text = "\n".join(lines)
    assert "schoolcal: 0 of 5 district snapshot(s) need a refresh" in text
    assert "glasgow/council: latest school year 2027/28, next (2028/29) due by 2028-05-01" in text
    assert "brookings_sd/district: latest no-school day 2027-04-16, year ends 2027-05-21" in text


def test_collect_schoolcal_summary_survives_an_inline_entry_without_last_break(monkeypatch):
    # The same regression without the data file: if Glasgow's file changes, this still tests an entry with no last_break/year_end.
    # Values as school_calendars() gave them for site/src/config/school-holidays/glasgow.json on 2026-12-10 (83e198ba).
    council = {"town": "glasgow", "slug": "council", "name": "Glasgow City Council", "latest_year": "2027/28", "next_year": "2028/29",
               "next_year_due": "2028-05-01", "refresh": "be ägaren klistra in nästa läsår från glasgow.gov.uk/article/4276"}
    monkeypatch.setattr(cf, "school_calendars", lambda: [council])
    findings, lines = cf.collect(None, datetime(2026, 12, 10, 12, tzinfo=timezone.utc), {"schoolcal"}, date(2026, 12, 10))
    assert findings == []
    assert "\n".join(lines) == ("  [freshness] schoolcal: 0 of 1 district snapshot(s) need a refresh\n"
                                "    glasgow/council: latest school year 2027/28, next (2028/29) due by 2028-05-01")


def test_a_us_district_file_counts_only_once_the_owner_approved_it(tmp_path):
    real = json.loads((ROOT / "site" / "src" / "config" / "school-holidays" / "chicago_il.json").read_text(encoding="utf-8"))
    empty = tmp_path / "none"
    empty.mkdir()
    for approved in (None, "2026-12-23"):  # the one changed field
        (tmp_path / "chicago_il.json").write_text(json.dumps({**real, "approvedOn": approved}), encoding="utf-8")
        got = cf.school_calendars(cal_dir=empty, districts_dir=empty, holidays_dir=tmp_path)
        assert [(c["town"], c["next_year"], c["next_year_due"]) for c in got] == ([("chicago_il", "2028-29", "2028-05-01")] if approved else [])
    assert "https://www.cps.edu/calendar/" in got[0]["refresh"]


def test_a_school_holidays_file_without_dates_is_skipped(tmp_path):
    real = json.loads((ROOT / "site" / "src" / "config" / "school-holidays" / "glasgow.json").read_text(encoding="utf-8"))
    real.update(checkedOn=None, years=[])  # changed fields: the state before the owner pasted the dates
    (tmp_path / "glasgow.json").write_text(json.dumps(real), encoding="utf-8")
    empty = tmp_path / "none"
    empty.mkdir()
    assert cf.school_calendars(cal_dir=empty, districts_dir=empty, holidays_dir=tmp_path) == []


# ---------------------------------------------------------------- ops.contact-mail-failed (owner 23 Dec 2026)
# The real failed rows, all the owner's tests: 1-3 (30 Aug) and 13-14 (23 Dec). 99 is row 14 with only its id changed.

CONTACT_ROWS_AUGUST = [("moreno_valley_ca", 1, datetime(2026, 8, 30, 14, 49, 1)), ("broomfield_co", 2, datetime(2026, 8, 30, 14, 49, 34)),
                       ("brookings_sd", 3, datetime(2026, 8, 30, 15, 29, 53))]
CONTACT_ROWS = [("greater_manchester", 13, datetime(2026, 12, 23, 5, 56, 9)), ("greater_manchester", 14, datetime(2026, 12, 23, 8, 5, 56))]


def test_the_owners_test_rows_are_ignored_and_any_other_failed_row_is_reported():
    assert cf.contact_mail_findings([*CONTACT_ROWS_AUGUST, *CONTACT_ROWS]) == []
    (f,) = cf.contact_mail_findings([*CONTACT_ROWS, ("greater_manchester", 99, CONTACT_ROWS[1][2])])
    assert f["check"] == "ops.contact-mail-failed" and f["town"] == "greater_manchester"
    assert "row 99, 2026-12-23 08:05 UTC" in f["message"]


def test_the_contact_check_reads_no_visitor_data():
    """The repository is public, and so are the issues: the query must name only town, id and time."""
    src = Path(cf.__file__).read_text(encoding="utf-8")
    queries = re.findall(r'"(SELECT [^"]*FROM contact_messages[^"]*)"', src)
    assert queries == ["SELECT town_id, id, created_at AT TIME ZONE 'UTC' FROM contact_messages WHERE email_status = 'failed' ORDER BY id"]


def test_the_contact_check_is_part_of_every_scheduled_run():
    class Conn:
        def execute(self, sql, params=None):
            assert "contact_messages" in sql
            return self
        def fetchall(self):
            return [("glasgow", 99, CONTACT_ROWS[0][2])]
    findings, lines = cf.collect(Conn(), datetime(2026, 12, 24, tzinfo=timezone.utc), {"contactmail"}, date(2026, 12, 24))
    assert [f["town"] for f in findings] == ["glasgow"] and "row 99" in lines[0]
    assert "contactmail" in cf.CHECK_ID


def test_a_clean_run_can_close_every_towns_issue():
    """Before 23 Dec 2026 the scope was ALL_TOWNS, without chicago_il and greater_manchester."""
    assert {*cf.ALL_TOWNS, *cf.ALERT_TOWNS, "chicago_il", "greater_manchester", cf.TOKEN_TOWN} <= cf.REPORT_TOWNS
    assert "scope_towns=REPORT_TOWNS" in Path(cf.__file__).read_text(encoding="utf-8")
    issue = issue_for(cf.contact_mail_findings([("greater_manchester", 99, CONTACT_ROWS[0][2])])[0])
    assert [a["op"] for a in plan_actions([], [issue], clean_to_close=2, scope_towns=cf.REPORT_TOWNS)] == ["close"]
