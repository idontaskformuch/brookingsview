"""tm_events T2 (design .claude/specs/tm-events-design.md, owner 13 Dec 2026): writes one Ticketmaster fetch file to the database.

The file comes from site/scripts/tm-fetch.ts (the same Discovery code the build uses). This step writes it in ONE transaction through
db/db.py (get_conn: the --prod / ALLOW_PROD_WRITE gate locally, the CI exception in Actions; no other write path):

  1. one tm_fetch_runs row (append only) with outcome, covered_until and the counts;
  2. an upsert per event of every COMPLETE or CAPPED window (a failed window writes nothing, design rule 1): raw, start_at,
     start_local_date, last_seen_at, last_seen_run_id = this run. Rows are never deleted for "not seen": the build's read rule hides them;
  3. retention: tm_events rows that started more than 30 days ago; tm_fetch_runs older than 90 days that no tm_events row references,
     always keeping the newest run per (town_id, query_key).

start_at: dates.start.dateTime; a date-only event: its localDate at 00:00 in the town's time zone (configs/<town>.json timezone), for the
read rule only (display never uses it); NULL when the API gives no date (TBA).

raw: only the fields the build reads, and a day's many entry times as one row (scrapers/tm_compact.py, owner 31 Dec 2026).

Exit 0 for outcome complete and for a run that is partial only because of capped windows (a ::warning::); 1 (with ::error::) when the
run stopped early (429, 5xx, network, quota, other) or failed -- after recording it, so the build falls back to earlier runs.

    python -m scrapers.tm_ingest <file.json>
"""
from __future__ import annotations

import argparse
import json
import sys
from datetime import datetime, time
from pathlib import Path
from zoneinfo import ZoneInfo

from psycopg.types.json import Jsonb

from db import db
from scrapers.tm_compact import fold, slim

REPO_ROOT = Path(__file__).resolve().parent.parent
FILE_VERSION = 1
OUTCOMES = ("complete", "partial", "failed")
STOP_REASONS = ("429", "5xx", "network", "quota", "capped", "short", "other")
# Recorded as designed, the build keeps serving earlier runs past covered_until: a warning, not a failed step.
WARN_ONLY_STOP_REASONS = ("capped", "short")
WRITTEN_STATUSES = ("complete", "capped")
EVENT_RETENTION_DAYS = 30
RUN_RETENTION_DAYS = 90

INSERT_RUN = """
INSERT INTO tm_fetch_runs (town_id, query_key, started_at, finished_at, horizon_end, covered_until, outcome, stop_reason,
                           windows, capped_windows, calls, raw_count, api_total)
VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)
RETURNING id
"""

UPSERT_EVENT = """
INSERT INTO tm_events (town_id, query_key, tm_id, start_at, start_local_date, raw, first_seen_at, last_seen_at, last_seen_run_id)
VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s)
ON CONFLICT (town_id, query_key, tm_id) DO UPDATE SET
    start_at = EXCLUDED.start_at,
    start_local_date = EXCLUDED.start_local_date,
    raw = EXCLUDED.raw,
    last_seen_at = EXCLUDED.last_seen_at,
    last_seen_run_id = EXCLUDED.last_seen_run_id
"""

DELETE_OLD_EVENTS = """
DELETE FROM tm_events
 WHERE town_id = %s AND start_at < now() - make_interval(days => %s)
"""

DELETE_OLD_RUNS = """
DELETE FROM tm_fetch_runs r
 WHERE r.town_id = %s
   AND r.started_at < now() - make_interval(days => %s)
   AND NOT EXISTS (SELECT 1 FROM tm_events e WHERE e.last_seen_run_id = r.id)
   AND r.id <> (SELECT n.id FROM tm_fetch_runs n
                 WHERE n.town_id = r.town_id AND n.query_key = r.query_key
                 ORDER BY n.started_at DESC, n.id DESC LIMIT 1)
"""


class IngestFileError(ValueError):
    """The fetch file is not what tm-fetch.ts writes: nothing is written."""


def _ts(value: str | None) -> datetime | None:
    if value is None:
        return None
    return datetime.fromisoformat(value.replace("Z", "+00:00"))


def town_timezone(town_id: str) -> ZoneInfo:
    cfg = json.loads((REPO_ROOT / "configs" / f"{town_id}.json").read_text(encoding="utf-8"))
    return ZoneInfo(cfg["timezone"])


def event_start(raw: dict, tz: ZoneInfo) -> tuple[datetime | None, str | None]:
    """(start_at, start_local_date) for one raw Discovery event (see the module docstring)."""
    start = (raw.get("dates") or {}).get("start") or {}
    local_date = start.get("localDate")
    if start.get("dateTime"):
        return _ts(start["dateTime"]), local_date
    if local_date:
        return datetime.combine(datetime.fromisoformat(local_date).date(), time(0, 0), tzinfo=tz), local_date
    return None, None


def parse_file(data: dict) -> tuple[dict, list[dict]]:
    """The run row and the event rows (unique by tm_id, a later window's copy wins) of one fetch file. Raises IngestFileError."""
    if data.get("version") != FILE_VERSION:
        raise IngestFileError(f"version {data.get('version')!r}, expected {FILE_VERSION}")
    for k in ("town_id", "query_key", "started_at", "finished_at", "horizon_end", "outcome", "windows", "capped_windows", "calls",
              "window_results"):
        if k not in data:
            raise IngestFileError(f"missing {k}")
    if data["outcome"] not in OUTCOMES:
        raise IngestFileError(f"outcome {data['outcome']!r}")
    if data.get("stop_reason") is not None and data["stop_reason"] not in STOP_REASONS:
        raise IngestFileError(f"stop_reason {data['stop_reason']!r}")
    if data["outcome"] == "failed" and data.get("covered_until") is not None:
        raise IngestFileError("a failed run cannot cover anything")
    tz = town_timezone(data["town_id"])
    events: dict[str, dict] = {}
    for w in data["window_results"]:
        if w.get("status") not in ("complete", "capped", "failed"):
            raise IngestFileError(f"window status {w.get('status')!r}")
        if w["status"] not in WRITTEN_STATUSES:
            continue  # design rule 1: a window that did not arrive whole writes nothing
        for raw in w.get("events") or []:
            if not raw.get("id"):
                continue
            start_at, local_date = event_start(raw, tz)
            events[raw["id"]] = {"tm_id": raw["id"], "start_at": start_at, "start_local_date": local_date, "raw": slim(raw)}
    if data["outcome"] == "failed" and events:
        raise IngestFileError("a failed run has events in complete windows")
    run = {
        "town_id": data["town_id"], "query_key": data["query_key"],
        "started_at": _ts(data["started_at"]), "finished_at": _ts(data["finished_at"]), "horizon_end": _ts(data["horizon_end"]),
        "covered_until": _ts(data.get("covered_until")), "outcome": data["outcome"], "stop_reason": data.get("stop_reason"),
        "windows": data["windows"], "capped_windows": data["capped_windows"], "calls": data["calls"],
        "raw_count": len(events), "api_total": data.get("api_total"),
    }
    return run, fold(list(events.values()), run["covered_until"], tz)


def write(conn, run: dict, events: list[dict]) -> dict:
    """All writes of one run, on one connection (the caller's transaction). Returns the counts for the log."""
    with conn.cursor() as cur:
        cur.execute(INSERT_RUN, (run["town_id"], run["query_key"], run["started_at"], run["finished_at"], run["horizon_end"],
                                 run["covered_until"], run["outcome"], run["stop_reason"], run["windows"], run["capped_windows"],
                                 run["calls"], run["raw_count"], run["api_total"]))
        row = cur.fetchone()
        run_id = row["id"] if isinstance(row, dict) else row[0]
        seen = run["finished_at"]
        if events:
            cur.executemany(UPSERT_EVENT, [
                (run["town_id"], run["query_key"], e["tm_id"], e["start_at"], e["start_local_date"], Jsonb(e["raw"]), seen, seen, run_id)
                for e in events
            ])
        cur.execute(DELETE_OLD_EVENTS, (run["town_id"], EVENT_RETENTION_DAYS))
        old_events = cur.rowcount
        cur.execute(DELETE_OLD_RUNS, (run["town_id"], RUN_RETENTION_DAYS))
        old_runs = cur.rowcount
    return {"run_id": run_id, "upserted": len(events), "deleted_events": old_events, "deleted_runs": old_runs}


def exit_code(run: dict) -> int:
    if run["outcome"] == "complete":
        return 0
    if run["outcome"] == "failed":
        return 1  # nothing written at all: red, whatever the reason
    return 0 if run["stop_reason"] in WARN_ONLY_STOP_REASONS else 1


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("file", help="the JSON file site/scripts/tm-fetch.ts wrote")
    args = ap.parse_args(argv)
    try:
        run, events = parse_file(json.loads(Path(args.file).read_text(encoding="utf-8")))
    except (OSError, json.JSONDecodeError, IngestFileError) as err:
        print(f"::error::[tm_ingest] {args.file}: {err} -- nothing written.", file=sys.stderr)
        return 1
    with db.get_conn() as conn:
        counts = write(conn, run, events)
    print(f"[tm_ingest] {run['town_id']} {run['query_key']}: run {counts['run_id']} outcome {run['outcome']}"
          f"{' (' + run['stop_reason'] + ')' if run['stop_reason'] else ''}, covered until {run['covered_until'] or 'nothing'}, "
          f"{run['raw_count']} event(s) as {counts['upserted']} row(s) upserted; retention removed {counts['deleted_events']} past event(s) and "
          f"{counts['deleted_runs']} old run(s)")
    code = exit_code(run)
    if run["stop_reason"] == "capped":
        print(f"::warning::[tm_ingest] {run['town_id']}: {run['capped_windows']} capped window(s); coverage stops at the first one.")
    elif run["stop_reason"] == "short" and not code:
        print(f"::warning::[tm_ingest] {run['town_id']}: run {counts['run_id']} had a window that arrived short of the API's total "
              f"(T4-SW); nothing written from it, coverage stops at its start -- the build keeps serving earlier runs for those dates.")
    elif code:
        print(f"::error::[tm_ingest] {run['town_id']}: run {counts['run_id']} stopped early ({run['outcome']}, {run['stop_reason']}); "
              f"recorded -- the build keeps serving earlier runs for the dates this one did not cover.", file=sys.stderr)
    return code


if __name__ == "__main__":
    sys.exit(main())
