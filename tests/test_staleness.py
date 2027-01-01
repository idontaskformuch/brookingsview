"""Regression tests for scrapers/staleness.py's pure logic. The DB-touching
parts (check_source_staleness's query, check_all_sources, report_and_alert)
follow this codebase's established convention of no dedicated test file for
DB-dependent code (see e.g. lib/db.ts's own equivalent note) -- verified
instead against real data (see the commit this module was added in: Moreno
Valley's actual eSCRIBE meetings gap, confirmed live).
"""
from datetime import datetime, timedelta, timezone

from scrapers.staleness import (
    DEFAULT_STALENESS_DAYS, SOURCE_TABLES, StalenessResult, check_source_staleness,
)


def test_unknown_source_key_returns_none_without_touching_the_db():
    # spec lookup fails before conn is ever used -- conn=None must be safe.
    assert check_source_staleness(None, "brookings_sd", "weather", {}) is None


def test_age_days_none_when_no_rows_exist():
    result = StalenessResult("brookings_sd", "city_meetings", "meetings", None, 7, is_stale=True)
    assert result.age_days is None


def test_age_days_computed_from_aware_datetime():
    newest = datetime.now(timezone.utc) - timedelta(days=3)
    result = StalenessResult("brookings_sd", "city_meetings", "meetings", newest, 7, is_stale=False)
    assert 2.9 < result.age_days < 3.1


def test_age_days_handles_naive_datetime_as_utc():
    # Postgres can return a naive datetime for some column types -- must not crash.
    newest = datetime.now(timezone.utc).replace(tzinfo=None) - timedelta(days=5)
    result = StalenessResult("brookings_sd", "city_meetings", "meetings", newest, 7, is_stale=False)
    assert 4.9 < result.age_days < 5.1


def test_default_thresholds_are_the_owner_chosen_values():
    # Owner decision 2026-10-28 (was 7 / 2 from the Broomfield handoff): a quiet source is not a broken one.
    assert DEFAULT_STALENESS_DAYS["city_meetings"] == 21
    assert DEFAULT_STALENESS_DAYS["events"] == 7


def test_source_tables_only_covers_verified_mappings():
    # Deliberately not exhaustive -- every entry must have both a default
    # threshold and a real (table, column) pair, nothing silently guessed.
    for source_key, (table, column) in SOURCE_TABLES.items():
        assert source_key in DEFAULT_STALENESS_DAYS, f"{source_key} has a table mapping but no default threshold"
        assert table and column


# --- paused sources (owner 2026-11-24) -----------------------------------------------------------------------------------------------
# Real names from configs/moreno_valley_ca.json data_sources.events: city_events and library (Tockify, paused since 2026-11-13) and
# farm_house_collective (active).
import json
from pathlib import Path

from scrapers.staleness import (
    active_event_sources, all_sources_paused, check_all_sources, check_event_sources, event_source_threshold, paused_names,
)

PAUSED = {"since": "2026-11-13", "reason": "waiting for permission"}


class _Cur:
    def __init__(self, log, newest):
        self.log, self.newest = log, newest

    def __enter__(self):
        return self

    def __exit__(self, *a):
        return False

    def execute(self, sql, params):
        self.log.append((sql, params))

    def fetchone(self):
        return (self.newest,)


class _Conn:
    def __init__(self, newest):
        self.log, self.newest = [], newest

    def cursor(self):
        return _Cur(self.log, self.newest)


def _moreno_events_cfg():
    cfg = json.loads((Path(__file__).resolve().parent.parent / "configs" / "moreno_valley_ca.json").read_text(encoding="utf-8"))
    return cfg["data_sources"]["events"]


def test_moreno_tockify_sources_are_paused_in_config_and_the_others_are_not():
    assert paused_names(_moreno_events_cfg()) == ["city_events", "library"]
    assert not all_sources_paused(_moreno_events_cfg())


class _TableCur:
    """Answers both the town-wide query (old check, meetings) and the per-source one from an in-memory events table."""
    def __init__(self, conn):
        self.conn = conn

    def __enter__(self):
        return self

    def __exit__(self, *a):
        return False

    def execute(self, sql, params):
        self.conn.log.append((sql, params))
        rows = [(src, ts) for src, ts in self.conn.rows if params[0] == self.conn.town]
        if "source = ANY" in sql:
            rows = [r for r in rows if r[0] in params[1]]
        elif "source <> ALL" in sql:
            rows = [r for r in rows if r[0] not in params[1]]
        self.rows = rows

    def fetchone(self):
        return (max((ts for _, ts in self.rows), default=None),)

    def fetchall(self):
        out = {}
        for src, ts in self.rows:
            out[src] = max(ts, out.get(src, ts))
        return list(out.items())


class _TableConn:
    def __init__(self, town, rows):
        self.town, self.rows, self.log = town, rows, []

    def cursor(self):
        return _TableCur(self)


def _cfg(town):
    return json.loads((Path(__file__).resolve().parent.parent / "configs" / f"{town}.json").read_text(encoding="utf-8"))


# Broomfield as it stood at 2026-12-06 10:30Z, when the NWS alert row arrived: MAX(created_at) per events source, read from the live
# table on 2026-12-18 (nws_alert 2026-12-06 10:30, four_noses_broomfield and broomfield_symphony 2026-12-03 11:01, chippers_100_nickel
# 2026-11-25 23:01). The only change from the real rows: the timestamps are moved by the same amount, so 6 Dec 10:30Z is "now".
_AS_OF = datetime(2026, 12, 6, 10, 30, tzinfo=timezone.utc)
_BROOMFIELD_ROWS = [
    ("nws_alert", datetime(2026, 12, 6, 10, 30, tzinfo=timezone.utc)),
    ("four_noses_broomfield", datetime(2026, 12, 3, 11, 1, tzinfo=timezone.utc)),
    ("broomfield_symphony", datetime(2026, 12, 3, 11, 1, tzinfo=timezone.utc)),
    ("chippers_100_nickel", datetime(2026, 11, 25, 23, 1, tzinfo=timezone.utc)),
]


def _shifted(rows):
    shift = datetime.now(timezone.utc) - _AS_OF
    return [(src, ts + shift) for src, ts in rows]


def _cfg_as_of_6_dec():
    """Broomfield's config with the one change pointed out: the per-source staleness_days the owner set on 2026-12-18 for Chipper's
    (30) and 4 Noses (21) did not exist on 6 Dec, so they are taken out and both sources fall back to the default 7 days."""
    cfg = _cfg("broomfield_co")
    for src in cfg["data_sources"]["events"]["sources"]:
        if src["name"] in ("chippers_100_nickel", "four_noses_broomfield"):
            src.pop("staleness_days")
    return cfg


def test_a_weather_alert_no_longer_hides_a_quiet_event_source():
    """Regression (owner 2026-12-18, option A): the town-wide MAX(created_at) counted the 6 Dec nws_alert row, so Broomfield's events
    looked 0 days old while Chipper's had added nothing for 10.5 days. Fails on the old check, which reported nothing stale."""
    results = {r.source_key: r for r in check_all_sources(_TableConn("broomfield_co", _shifted(_BROOMFIELD_ROWS)), _cfg_as_of_6_dec())}
    assert "events" not in results and not any("nws_alert" in k for k in results)
    assert results["events/chippers_100_nickel"].is_stale and round(results["events/chippers_100_nickel"].age_days, 1) == 10.5
    assert not results["events/four_noses_broomfield"].is_stale
    assert not results["events/broomfield_symphony"].is_stale
    assert {k for k, r in results.items() if r.is_stale} == {"events/chippers_100_nickel"}


def test_only_fetched_sub_sources_are_measured():
    # Broomfield: seven 'blocked' entries and the paused chamber are never fetched, so never measured
    cfg = _cfg("broomfield_co")["data_sources"]["events"]
    assert [s["name"] for s in active_event_sources(cfg)] == ["chippers_100_nickel", "four_noses_broomfield", "broomfield_symphony"]
    # Moreno: the two paused Tockify feeds and the 'unconfirmed' / 'blocked' entries are left out
    assert [s["name"] for s in active_event_sources(_cfg("moreno_valley_ca")["data_sources"]["events"])] == ["farm_house_collective", "berc"]
    # Brookings: chamber_business answers a bot challenge, link-only under rule 13 since 2026-12-18 (kind 'blocked'): never fetched
    assert [s["name"] for s in active_event_sources(_cfg("brookings_sd")["data_sources"]["events"])] == ["library", "chamber"]


def test_a_sub_source_without_rows_is_stale_and_one_query_serves_all():
    conn = _TableConn("broomfield_co", _shifted(_BROOMFIELD_ROWS[:3]))  # chippers_100_nickel: no rows
    res = {r.source_key: r for r in check_event_sources(conn, "broomfield_co", _cfg("broomfield_co")["data_sources"]["events"])}
    assert res["events/chippers_100_nickel"].newest is None and res["events/chippers_100_nickel"].is_stale
    assert len(conn.log) == 1 and conn.log[0][1][1] == ["chippers_100_nickel", "four_noses_broomfield", "broomfield_symphony"]


def test_thresholds_sub_source_then_block_then_default():
    bf = _cfg("broomfield_co")["data_sources"]["events"]
    by_name = {s["name"]: s for s in bf["sources"]}
    assert event_source_threshold(bf, by_name["broomfield_symphony"]) == 180  # a season list, owner 2026-12-18
    assert event_source_threshold(bf, by_name["chippers_100_nickel"]) == 30  # adds Broomfield events in batches, owner 2026-12-18
    assert event_source_threshold(bf, by_name["four_noses_broomfield"]) == 21  # seasonal lulls, owner 2026-12-18
    no_own = {k: v for k, v in by_name["chippers_100_nickel"].items() if k != "staleness_days"}  # the one field taken out
    assert event_source_threshold(bf, no_own) == DEFAULT_STALENESS_DAYS["events"] == 7
    mv = _cfg("moreno_valley_ca")["data_sources"]["events"]  # the block's own 21 (owner 2026-11-24) is the default for its sources
    assert event_source_threshold(mv, next(s for s in mv["sources"] if s["name"] == "berc")) == 21
    # its calendar ended 31 December with January not published yet (21.9 days on 1 Jan 2027, owner: 35)
    assert event_source_threshold(mv, next(s for s in mv["sources"] if s["name"] == "farm_house_collective")) == 35


def test_a_block_with_every_source_paused_is_not_checked_and_never_stale():
    cfg = {"enabled": True, "sources": [{"name": "city_events", "kind": "ical", "paused": PAUSED},
                                        {"name": "library", "kind": "ical", "paused": PAUSED}]}
    assert check_event_sources(None, "moreno_valley_ca", cfg) == []  # conn=None: no query is made
    assert check_all_sources(None, {"town_id": "moreno_valley_ca", "data_sources": {"events": cfg}}) == []


def test_a_paused_block_is_not_checked_and_never_stale():
    # The real Brookings city_meetings block (Legistar 403, paused by the owner 2026-12-18): no query, no alert.
    real = _cfg("brookings_sd")["data_sources"]["city_meetings"]
    assert real["enabled"] is True and real["paused"]["since"] == "2026-12-18"
    assert check_all_sources(None, {"town_id": "brookings_sd", "data_sources": {"city_meetings": real}}) == []  # conn=None: no query


def test_meetings_stay_one_town_wide_check():
    conn = _TableConn("brookings_sd", [("x", datetime.now(timezone.utc) - timedelta(days=1))])
    res = check_source_staleness(conn, "brookings_sd", "city_meetings", {})
    assert "source" not in conn.log[0][0] and res.threshold_days == 21 and not res.is_stale
