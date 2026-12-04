"""Persistence for the sports tables. Writes go through db.get_conn(), so the prod write guard (CLAUDE.md rule 14) applies unchanged."""
from __future__ import annotations

from datetime import datetime, timezone

from sports.models import NormalizedEvent

_EVENT_COLS = ("program_id", "sport", "level", "gender", "competition", "home_program_id", "home_name", "away_program_id", "away_name",
               "start_at", "tz", "venue", "status", "result_type", "score_home", "score_away", "placing_text", "url", "time_tba", "neutral_site", "exhibition")


def sync_programs(cur, town_id: str, block: dict) -> None:
    rivals: dict[str, list[str]] = {}
    for a, b in block.get("rivalries") or []:
        rivals.setdefault(a, []).append(b)
        rivals.setdefault(b, []).append(a)
    for prog in block.get("programs") or []:
        colors = prog.get("colors") or [None, None]
        cur.execute(
            """INSERT INTO sport_programs (town_id, id, name, short, nickname, color_primary, color_secondary, home_venue, level_default, rival_ids)
               VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s)
               ON CONFLICT (town_id, id) DO UPDATE SET name=EXCLUDED.name, short=EXCLUDED.short, nickname=EXCLUDED.nickname,
                 color_primary=EXCLUDED.color_primary, color_secondary=EXCLUDED.color_secondary, home_venue=EXCLUDED.home_venue,
                 level_default=EXCLUDED.level_default, rival_ids=EXCLUDED.rival_ids""",
            (town_id, prog["id"], prog["name"], prog.get("short"), prog.get("nickname"), colors[0], colors[1],
             prog.get("home_venue"), prog.get("level_default"), rivals.get(prog["id"], [])))


# keep_known_time (sports/models.py): a results page without times must not turn a stored clock time into midnight. The old row keeps its
# start_at and time_tba when the new row is time_tba and the stored one is not, on the same local day. SET expressions read the old row.
_SAME_DAY_KNOWN = ("EXCLUDED.time_tba AND NOT sport_events.time_tba AND "
                   "(sport_events.start_at AT TIME ZONE sport_events.tz)::date = (EXCLUDED.start_at AT TIME ZONE EXCLUDED.tz)::date")
_KEEP_TIME_SET = {"start_at": f"start_at=CASE WHEN {_SAME_DAY_KNOWN} THEN sport_events.start_at ELSE EXCLUDED.start_at END",
                  "time_tba": f"time_tba=CASE WHEN {_SAME_DAY_KNOWN} THEN false ELSE EXCLUDED.time_tba END"}


def upsert_sql(keep_known_time: bool) -> str:
    placeholders = ",".join(["%s"] * (len(_EVENT_COLS) + 3))
    sets = [(_KEEP_TIME_SET.get(c) if keep_known_time else None) or f"{c}=EXCLUDED.{c}" for c in _EVENT_COLS]
    updates = ",".join(sets) + ",last_seen=now(),withdrawn_at=NULL,missed_runs=0"  # listed again = no longer withdrawn (sports/withdraw.py)
    return (f"INSERT INTO sport_events (town_id, source, source_uid, {','.join(_EVENT_COLS)}) VALUES ({placeholders}) "
            f"ON CONFLICT (town_id, source, source_uid) DO UPDATE SET {updates}")


def upsert_events(cur, town_id: str, events: list[NormalizedEvent]) -> int:
    """Insert or update by (town_id, source, source_uid). first_seen is kept, last_seen moves. Rows are never deleted."""
    for ev in events:
        bad = ev.problems()
        if bad:
            raise ValueError(f"{ev.source}:{ev.source_uid}: {'; '.join(bad)}")
        values = [ev.result_type if c == "result_type" else getattr(ev, c) for c in _EVENT_COLS]
        cur.execute(upsert_sql(ev.keep_known_time), [town_id, ev.source, ev.source_uid, *values])
    return len(events)


def adopt_stored_uids(cur, town_id: str, source: str, program_ids: list[str], events: list[NormalizedEvent]) -> int:
    """Same identity rule as the events parser's before_upsert (scrapers/parsers/events.py, owner 2026-12-01), for a source that names one
    game two ways (Visit Brookings: the feed's "<post id>:<day>", the JSON-LD page's "jsonld:<url>#<day>"). An event whose own uid is not
    stored, but whose (url without the occurrence date, local day) matches a stored row of the same source and program, takes that row's
    source_uid -- so the page never adds a second row for a feed game (nor withdraws it as "moved"), and the feed, once back, updates the
    page's row. Each stored uid goes to at most one event of the run. Returns how many events changed uid."""
    from scrapers.event_sources import occurrence_url
    from zoneinfo import ZoneInfo
    if not program_ids or not events:
        return 0
    cur.execute("SELECT source_uid, url, start_at FROM sport_events WHERE town_id = %s AND source = %s AND program_id = ANY(%s) "
                "AND url IS NOT NULL ORDER BY id", (town_id, source, list(program_ids)))
    rows = [r if isinstance(r, dict) else dict(zip(("source_uid", "url", "start_at"), r)) for r in cur.fetchall()]
    own = {r["source_uid"] for r in rows}
    stored: dict[tuple, list[tuple[str, datetime]]] = {}
    for r in rows:
        if r.get("url") and r.get("start_at") is not None:
            stored.setdefault(occurrence_url(r["url"]), []).append((r["source_uid"], r["start_at"]))
    taken = {e.source_uid for e in events}
    changed = 0
    for e in events:
        if not e.url or e.source_uid in own:
            continue
        zone = ZoneInfo(e.tz)
        day = e.start_at.astimezone(zone).date()
        uid = next((u for u, s in stored.get(occurrence_url(e.url), []) if s.astimezone(zone).date() == day and u not in taken), None)
        if uid:
            taken.add(uid)
            e.source_uid = uid
            changed += 1
    return changed


def confirm_rows(cur, ids: list[int]) -> None:
    """Rows a confirm-only description matched (sports/confirm.py): listed this run, so a withdrawal is undone, like an upsert would."""
    if ids:
        cur.execute("UPDATE sport_events SET withdrawn_at = NULL, missed_runs = 0, last_seen = now() WHERE id = ANY(%s)", (list(ids),))


def record_skip(cur, town_id: str, source_id: str, reason: str) -> None:
    """Why the source was skipped (robots.txt unreadable/refused, with its status code) and when, in last_skip_reason / last_skip_at (migration 076).
    Never overwritten by a successful run. Inside a savepoint, so a database that has not run migration 076 yet only loses this note: the
    health row and the run itself are unaffected."""
    try:
        cur.execute("SAVEPOINT record_skip")
        cur.execute("UPDATE sport_sources_health SET last_skip_reason = %s, last_skip_at = %s WHERE town_id = %s AND source_id = %s",
                    (reason[:500], datetime.now(timezone.utc), town_id, source_id))
        cur.execute("RELEASE SAVEPOINT record_skip")
    except Exception:  # noqa: BLE001 -- column missing: roll back to the savepoint and carry on
        cur.execute("ROLLBACK TO SAVEPOINT record_skip")


def record_health(cur, town_id: str, source_id: str, *, event_count: int | None = None, error: str | None = None, warning: str | None = None) -> None:
    """A success may carry a `warning` (a page that was skipped, a withdraw guard that held something back); a clean success clears the previous one.
    last_error_at keeps the time the SAME warning first appeared (scripts/check_freshness.py opens an issue when one has lasted more than 3 days);
    a different warning text, or an error, starts the clock again."""
    now = datetime.now(timezone.utc)
    if error is None:
        cur.execute(
            """INSERT INTO sport_sources_health (town_id, source_id, last_success, event_count, last_error, last_error_at) VALUES (%s,%s,%s,%s,%s,%s)
               ON CONFLICT (town_id, source_id) DO UPDATE SET last_success=EXCLUDED.last_success, event_count=EXCLUDED.event_count,
                 last_error_at=CASE WHEN EXCLUDED.last_error IS NOT NULL AND sport_sources_health.last_error IS NOT DISTINCT FROM EXCLUDED.last_error
                                    THEN COALESCE(sport_sources_health.last_error_at, EXCLUDED.last_error_at) ELSE EXCLUDED.last_error_at END,
                 last_error=EXCLUDED.last_error""",
            (town_id, source_id, now, event_count or 0, warning[:500] if warning else None, now if warning else None))
    else:
        cur.execute(
            """INSERT INTO sport_sources_health (town_id, source_id, last_error, last_error_at) VALUES (%s,%s,%s,%s)
               ON CONFLICT (town_id, source_id) DO UPDATE SET last_error=EXCLUDED.last_error, last_error_at=EXCLUDED.last_error_at""",
            (town_id, source_id, error[:500], now))
