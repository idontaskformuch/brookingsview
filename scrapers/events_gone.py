""""Gone from source" removal for event sources whose reply is the COMPLETE list of their events from a given day on (Chicago C3,
owner 2026-12-18: an event that disappears from the dataset, or is flagged cancelled, after we stored it is removed on the next run).

Only a kind that declares `listed_from` in scrapers/event_sources.EVENT_SOURCE_KINDS takes part (cpd_portal_events, the Park
District's portal table, "Only activities that have not yet ended", read with end_date >= the reply's own `today`; cpl_portal_events,
the library's, end >= `today`, same guards). Feeds that list a
window or a page of events (iCal, GrowthZone, ...) never do: a row missing there says nothing.

A stored row of that source is a candidate when its last day (raw_data.date_range.last for a grouped record, else its end or start,
local time) is on or after the day the reply is complete from. A row that ended on its own is not in the reply either; it is history
and is never touched. A candidate whose content_hash is not among this run's records is gone: cancelled rows are left out by the
parser, so they are gone too. A grouped record that loses one slot is still listed and only updated (its occurrences shrink).

Removal is a DELETE (the events table has no hide column and ~10 readers; the portal is the record, and a row that comes back is
inserted again under the same identity hash). Guards, as sports/withdraw.py: a source whose fetch failed this run is never looked
at; a reply with no records removes nothing; more than MASS_MISS of the candidates missing at once (scope >= MIN_SCOPE) removes
nothing. Both print a warning.
"""
from __future__ import annotations

from dataclasses import dataclass, field
from datetime import date, datetime
from zoneinfo import ZoneInfo

MIN_SCOPE = 8   # below this many candidates the mass guard does not apply (sports/withdraw.py MIN_SCOPE_ROWS)
MASS_MISS = 0.5  # more than half missing at once = a broken or changed reply, not cancellations (sports/withdraw.py MASS_MISS)


@dataclass
class GonePlan:
    remove: list[int] = field(default_factory=list)
    removed_titles: list[str] = field(default_factory=list)
    warnings: list[str] = field(default_factory=list)


def _day(value, tz: ZoneInfo) -> date | None:
    if value is None:
        return None
    dt = value if isinstance(value, datetime) else datetime.fromisoformat(str(value))
    return dt.astimezone(tz).date() if dt.tzinfo else dt.date()


def last_day(row: dict, tz: ZoneInfo) -> date | None:
    rng = (row.get("raw_data") or {}).get("date_range") or {}
    if rng.get("last"):
        return date.fromisoformat(rng["last"])
    return _day(row.get("ends_at") or row.get("starts_at"), tz)


def plan_gone(label: str, stored: list[dict], listed_hashes: set[str], complete_from: date, tzname: str, *,
              min_scope: int = MIN_SCOPE, mass_miss: float = MASS_MISS) -> GonePlan:
    """stored: this source's rows (id, content_hash, title, starts_at, ends_at, raw_data). listed_hashes: this run's records."""
    tz = ZoneInfo(tzname)
    out = GonePlan()
    candidates = [r for r in stored if (d := last_day(r, tz)) is not None and d >= complete_from]
    missing = [r for r in candidates if r["content_hash"] not in listed_hashes]
    if not missing:
        return out
    if not listed_hashes:
        out.warnings.append(f"{label}: the reply had no events but {len(candidates)} current rows are stored; nothing removed")
        return out
    if len(candidates) >= min_scope and len(missing) > mass_miss * len(candidates):
        out.warnings.append(f"{label}: {len(missing)} of {len(candidates)} current rows are missing at once "
                            f"(more than {mass_miss:.0%}); nothing removed")
        return out
    out.remove = [r["id"] for r in missing]
    out.removed_titles = [r.get("title") or "" for r in missing]
    return out


def remove_gone(conn, town_id: str, source: str, listed_hashes: set[str], complete_from: date, tzname: str) -> GonePlan:
    rows = conn.execute(
        "SELECT id, content_hash, title, starts_at, ends_at, raw_data FROM events WHERE town_id = %s AND source = %s",
        (town_id, source),
    ).fetchall()
    cols = ("id", "content_hash", "title", "starts_at", "ends_at", "raw_data")
    plan = plan_gone(f"events:{source}", [dict(zip(cols, r)) for r in rows], listed_hashes, complete_from, tzname)
    if plan.remove:
        conn.execute("DELETE FROM events WHERE town_id = %s AND source = %s AND id = ANY(%s)", (town_id, source, plan.remove))
    return plan
