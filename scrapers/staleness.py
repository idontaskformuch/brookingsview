"""Source-staleness alerting.

Added 2026-10-01 after diagnosing Moreno Valley's eSCRIBE meetings
scraper: the scrape cron had been running successfully, on schedule,
every single time -- but the live eSCRIBE calendar itself had simply
stopped having any meeting posted past 2026-09-24 (verified directly
against the real API, not a scraper bug: a fresh fetch/parse returns the
exact same 13 records, newest Sept 24, for the real Aug 2 - Nov 15
window). scrapers/runner.py's existing alerting (_alert(), keyed off
consecutive_failures) only catches a scraper that's throwing exceptions --
it has no way to notice "ran fine, found zero new rows, data is going
stale," which is exactly what happened here for roughly a week before
anyone noticed.

This checks, per (town, source_key), whether the NEWEST value in that
source's own date column is older than a configurable threshold -- not
"time since last successful run" (a run can succeed while finding nothing
new), but "how old is the freshest thing we actually know about."

Configurable per source: each data_sources.<key> block in configs/<town>.json
may set "staleness_days": N to override the default for that specific
source, and each events sub-source (data_sources.events.sources[]) may set
its own -- events are measured per sub-source since 2026-12-18 (see
check_event_sources); otherwise DEFAULT_STALENESS_DAYS below applies, keyed by source
KIND (source_key), not by platform -- so e.g. every town's meetings source
defaults the same regardless of which platform parser (Legistar/eSCRIBE/
AgendaLink/CivicEngage) handles it.

Deliberately NOT exhaustive: SOURCE_TABLES below only covers sources this
pass actually verified the right table/column for (meetings, events).
An unlisted source_key is silently skipped by check_all_sources() -- see
that function's own comment -- rather than guessed at. Extend the table as
more sources get verified.
"""
from __future__ import annotations

import os
import sys
from dataclasses import dataclass
from datetime import datetime, timezone

from scrapers.alert_state import reconcile
from scrapers.alerts import send_alert

# source_key (as used in configs/<town>.json's data_sources) -> (table,
# column measuring "how recently did this source find something NEW").
#
# Deliberately `created_at` (row-discovery time), NOT meeting_date/starts_at
# (when the thing itself occurs) -- found live while verifying this module:
# events.starts_at's MAX() is skewed years into the future by recurring
# series pre-generated ahead of time ("Free Food Giveaway (Every Sunday)"
# had occurrences out to 2028), which would make the events check never
# fire no matter how long the scraper had actually been stuck. created_at
# is set once at INSERT and never touched again (every meetings/events
# parser's own conflict handling only updates the columns it explicitly
# lists, never created_at -- confirmed by reading each parser's own
# update_columns), so MAX(created_at) genuinely answers "when did we last
# discover something we hadn't seen before," immune to that skew.
#
# The threshold itself lives in DEFAULT_STALENESS_DAYS below, or a
# per-source "staleness_days" config override -- kept separate from this
# table so the same (table, column) pair can serve several source_keys
# with different defaults (county_meetings is rarer than city_meetings, so
# it gets a longer default leash) without duplicating the mapping.
SOURCE_TABLES: dict[str, tuple[str, str]] = {
    "city_meetings": ("meetings", "created_at"),
    "county_meetings": ("meetings", "created_at"),
    "events": ("events", "created_at"),
}

# Per the handoff's own examples: meetings 7 days, events 2 days. Raised 2026-10-28
# (owner): city_meetings 21, events 7. Moreno Valley went red for 12 days on a source
# that simply had nothing new (read-only comparison against eSCRIBE/Tockify, nothing
# missing on our side); gaps of 2+ weeks between posted meetings are normal.
# Per-town override: "staleness_days" on the source in configs/<town>.json.
# county_meetings: 21 (raised 2026-10-28 with city_meetings) -- a county commission/school
# board meets less often than a city council, so the same 7-day leash
# would false-alarm on its normal cadence (confirmed against this
# project's own real county_meetings data before picking this number).
DEFAULT_STALENESS_DAYS: dict[str, int] = {
    "city_meetings": 21,
    "county_meetings": 21,
    "events": 7,
}


@dataclass
class StalenessResult:
    town_id: str
    source_key: str
    table: str
    newest: datetime | None
    threshold_days: int
    is_stale: bool

    @property
    def age_days(self) -> float | None:
        if self.newest is None:
            return None
        newest = self.newest if self.newest.tzinfo else self.newest.replace(tzinfo=timezone.utc)
        return (datetime.now(timezone.utc) - newest).total_seconds() / 86400


def paused_names(source_cfg: dict) -> list[str]:
    """Names of the sub-sources (source_cfg["sources"][]) the owner has paused ("paused": {"since", "reason"}, e.g. waiting for a permission
    answer, owner 2026-11-24). Their rows say nothing about whether the scraper works, so they are left out of the freshness measure."""
    return [s["name"] for s in source_cfg.get("sources") or [] if isinstance(s, dict) and s.get("paused")]


def all_sources_paused(source_cfg: dict) -> bool:
    sources = [s for s in source_cfg.get("sources") or [] if isinstance(s, dict)]
    return bool(sources) and all(s.get("paused") for s in sources)


def active_event_sources(source_cfg: dict) -> list[dict]:
    """The events sub-sources the scrape actually fetches, by the same rule as scrapers/parsers/events.py fetch(): not paused and a kind
    registered in EVENT_SOURCE_KINDS ('blocked', 'unconfirmed' and unknown kinds are never fetched, so they have nothing to be fresh)."""
    from scrapers.event_sources import EVENT_SOURCE_KINDS  # here, not at the top: the registry pulls in every source module
    return [s for s in source_cfg.get("sources") or []
            if isinstance(s, dict) and s.get("name") and not s.get("paused") and s.get("kind") in EVENT_SOURCE_KINDS]


def event_source_threshold(source_cfg: dict, sub: dict) -> int:
    """A sub-source's own "staleness_days" (a source that genuinely publishes rarely, e.g. a season list), else the events block's, else
    the events default."""
    return int(sub.get("staleness_days", source_cfg.get("staleness_days", DEFAULT_STALENESS_DAYS["events"])))


def _result(town_id: str, source_key: str, table: str, newest, threshold_days: int) -> StalenessResult:
    if newest is None:  # no rows for it at all: there is nothing to be fresh
        return StalenessResult(town_id, source_key, table, None, threshold_days, is_stale=True)
    newest_aware = newest if newest.tzinfo else newest.replace(tzinfo=timezone.utc)
    age_days = (datetime.now(timezone.utc) - newest_aware).total_seconds() / 86400
    return StalenessResult(town_id, source_key, table, newest, threshold_days, is_stale=age_days >= threshold_days)


def check_event_sources(conn, town_id: str, source_cfg: dict) -> list[StalenessResult]:
    """One result per ACTIVE events sub-source (owner 2026-12-18, option A), keyed "events/<name>", each measured on its own rows.

    Until 2026-12-18 the events check was one MAX(created_at) over the whole town, so any row kept it fresh: Broomfield's NWS weather
    alerts (source nws_alert, 6 Dec) hid that none of its three venues had added anything since 3 Dec, and in Brookings the library feed
    hid that 'chamber' had been redirected away since 10 Dec and 'chamber_business' had answered a challenge for two months. Alert rows
    (nws_alert, county_alert, met_office_warning) are never a configured sub-source, so they can no longer count."""
    subs = active_event_sources(source_cfg)
    if not subs:
        return []
    names = [s["name"] for s in subs]
    with conn.cursor() as cur:
        cur.execute("SELECT source, max(created_at) FROM events WHERE town_id = %s AND source = ANY(%s) GROUP BY source", (town_id, names))
        newest = dict(cur.fetchall())
    return [_result(town_id, f"events/{s['name']}", "events", newest.get(s["name"]), event_source_threshold(source_cfg, s)) for s in subs]


def check_source_staleness(conn, town_id: str, source_key: str, source_cfg: dict) -> StalenessResult | None:
    """One town-wide result for a source without sub-sources (meetings; an events block without a sources[] list). None if
    source_key has no known (table, column) mapping -- nothing to check, not a guess. Events with sources[]: check_event_sources()."""
    spec = SOURCE_TABLES.get(source_key)
    if spec is None:
        return None
    table, column = spec
    threshold_days = int(source_cfg.get("staleness_days", DEFAULT_STALENESS_DAYS.get(source_key, 7)))
    with conn.cursor() as cur:
        cur.execute(f"SELECT max({column}) FROM {table} WHERE town_id = %s", (town_id,))  # noqa: S608 -- table/column from a fixed internal mapping, never user input
        newest = cur.fetchone()[0]
    return _result(town_id, source_key, table, newest, threshold_days)


def check_all_sources(conn, cfg: dict) -> list[StalenessResult]:
    """Checks every ENABLED source in cfg's data_sources that has a known
    (table, column) mapping in SOURCE_TABLES -- an enabled source with no
    mapping (e.g. weather, jobs, traffic) is silently skipped, same
    "flagged gap, not a guess" discipline as the rest of this module.
    An events block with a sources[] list is checked per sub-source."""
    town_id = cfg["town_id"]
    results = []
    for source_key, source_cfg in cfg.get("data_sources", {}).items():
        if not source_cfg.get("enabled", False):
            continue
        if source_cfg.get("paused"):  # the whole block, as runner.py source_runs(): not fetched, so not checked
            p = source_cfg["paused"] if isinstance(source_cfg["paused"], dict) else {}
            print(f"  [staleness] {source_key}: paused since {p.get('since')} ({p.get('reason', '')[:80]}) -- not checked")
            continue
        for name in paused_names(source_cfg):
            p = next(s["paused"] for s in source_cfg["sources"] if s.get("name") == name)
            print(f"  [staleness] {source_key}/{name}: paused since {p.get('since')} ({p.get('reason')}) -- not checked")
        if source_key == "events" and source_cfg.get("sources"):
            results.extend(check_event_sources(conn, town_id, source_cfg))
            continue
        result = check_source_staleness(conn, town_id, source_key, source_cfg)
        if result is not None:
            results.append(result)
    return results


def _alert(stale: list[StalenessResult]) -> None:
    lines = []
    for r in stale:
        age = f"{r.age_days:.1f}d" if r.newest is not None else "no rows at all"
        lines.append(f"  [{r.town_id}] '{r.source_key}' ({r.table}): newest is {age} old "
                     f"(threshold {r.threshold_days}d)")
    msg = "Source staleness detected:\n" + "\n".join(lines)
    print(f"ALERT: {msg}", file=sys.stderr)
    towns = ",".join(sorted({r.town_id for r in stale}))
    send_alert(msg, title=f"[{towns}] source staleness")


def report_and_alert(conn, cfg: dict) -> bool:
    """Runs check_all_sources(), prints a line per checked source, alerts
    on any stale ones. Returns True if everything is fresh (so callers --
    see runner.py's main() -- can fail the run's exit code visibly on
    False, per the handoff's own "fails the daily run visibly" ask,
    instead of a staleness alert being easy to miss in scroll-back)."""
    results = check_all_sources(conn, cfg)
    stale = [r for r in results if r.is_stale]
    for r in results:
        status = "STALE" if r.is_stale else "ok"
        age = f"{r.age_days:.1f}d" if r.newest is not None else "no rows"
        print(f"  [staleness] {r.source_key} ({r.table}): {status} -- newest is {age} old "
              f"(threshold {r.threshold_days}d)")
    # One alert when it appears, one reminder a day, one "resolved" (scrapers/alert_state.py); the old alert on every run if the state is unavailable.
    active = {f"staleness|{cfg['town_id']}|{r.source_key}": f"[{r.town_id}] '{r.source_key}' ({r.table}): newest is "
              + (f"{r.age_days:.1f}d" if r.newest is not None else "no rows at all") + f" old (threshold {r.threshold_days}d)" for r in stale}
    if reconcile(conn, f"staleness|{cfg['town_id']}|", active, title=f"[{cfg['town_id']}] source staleness") is None and stale:
        _alert(stale)
    return not stale
