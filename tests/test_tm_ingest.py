"""tm_events T2: scrapers/tm_ingest.py (design .claude/specs/tm-events-design.md). No database: a fake connection records the SQL.

Event fixture: the real Discovery row site/src/lib/ticketmaster.test.ts uses (Brookings 75 mi search, fetched live 2026-09-07: SDSU
Jackrabbits Football vs. Murray State, Dana J. Dykhouse Stadium, 2026-10-24 14:00 local = 19:00Z), trimmed. Each test names the one
field it changes (CLAUDE.md rule 15).
"""
import copy
import json
from datetime import datetime, timezone

import pytest

from scrapers import tm_ingest

REAL_ROW = {
    "id": "Z7r9jZ1A70S3p",
    "name": "South Dakota State Jackrabbits Football vs. Murray State Racers Football",
    "url": "https://www.ticketmaster.com/event/Z7r9jZ1A70S3p",
    "dates": {"start": {"localDate": "2026-10-24", "localTime": "14:00:00", "dateTime": "2026-10-24T19:00:00Z"}},
    "_embedded": {"venues": [{"id": "Z7r9jZaeWt", "name": "Dana J. Dykhouse Stadium", "postalCode": "57006", "distance": 3.57}]},
    "classifications": [{"primary": True, "segment": {"name": "Sports"}}],
}


def row(**changes):
    r = copy.deepcopy(REAL_ROW)
    r.update(changes)
    return r


def fetch_file(windows, outcome="complete", stop_reason=None, covered_until="2027-10-20T11:00:00.000Z", capped=0):
    return {
        "version": 1, "town_id": "brookings_sd", "query_key": "44.3114,-96.7984,75,365",
        "started_at": "2026-10-20T11:00:00.000Z", "finished_at": "2026-10-20T11:00:09.000Z", "horizon_end": "2027-10-20T11:00:00.000Z",
        "covered_until": covered_until, "outcome": outcome, "stop_reason": stop_reason,
        "windows": len(windows), "capped_windows": capped, "calls": len(windows), "api_total": 1, "window_results": windows,
    }


def window(status, events, frm=None, to="2027-10-20T11:00:00.000Z"):
    return {"from": frm, "to": to, "status": status, "total": len(events), "events": events}


class FakeCursor:
    def __init__(self, log):
        self.log, self.rowcount = log, 0

    def __enter__(self):
        return self

    def __exit__(self, *exc):
        return False

    def execute(self, sql, params=None):
        self.log.append(("execute", " ".join(sql.split()), params))
        self.rowcount = 0

    def executemany(self, sql, seq):
        self.log.append(("executemany", " ".join(sql.split()), list(seq)))

    def fetchone(self):
        return (42,)


class FakeConn:
    def __init__(self):
        self.log = []

    def cursor(self):
        return FakeCursor(self.log)


def test_only_complete_and_capped_windows_are_written():
    data = fetch_file([
        window("complete", [row()]),
        window("capped", [row(id="capped-1")], frm="2027-01-01T00:00:00.000Z"),  # changed field: id
        window("failed", [row(id="failed-1")], frm="2027-06-01T00:00:00.000Z"),  # changed field: id
    ], outcome="partial", stop_reason="5xx", covered_until="2027-01-01T00:00:00.000Z", capped=1)
    run, events = tm_ingest.parse_file(data)
    assert sorted(e["tm_id"] for e in events) == ["Z7r9jZ1A70S3p", "capped-1"]
    assert run["raw_count"] == 2
    assert run["covered_until"] == datetime(2027, 1, 1, tzinfo=timezone.utc)


def test_start_at_dated_date_only_and_tba():
    tz = tm_ingest.town_timezone("brookings_sd")
    assert tm_ingest.event_start(row(), tz) == (datetime(2026, 10, 24, 19, tzinfo=timezone.utc), "2026-10-24")
    # changed field: dates (date only) -> localDate 00:00 America/Chicago = 05:00Z
    start, local = tm_ingest.event_start(row(dates={"start": {"localDate": "2026-10-24", "noSpecificTime": True}}), tz)
    assert start.astimezone(timezone.utc) == datetime(2026, 10, 24, 5, tzinfo=timezone.utc) and local == "2026-10-24"
    # changed field: dates (TBA)
    assert tm_ingest.event_start(row(dates={"start": {"dateTBA": True}}), tz) == (None, None)


def test_write_is_one_run_row_then_upserts_then_retention_on_one_connection():
    run, events = tm_ingest.parse_file(fetch_file([window("complete", [row()])]))
    conn = FakeConn()
    counts = tm_ingest.write(conn, run, events)
    kinds = [(k, sql.split(" (")[0].split(" WHERE")[0]) for k, sql, _ in conn.log]
    assert kinds == [
        ("execute", "INSERT INTO tm_fetch_runs"),
        ("executemany", "INSERT INTO tm_events"),
        ("execute", "DELETE FROM tm_events"),
        ("execute", "DELETE FROM tm_fetch_runs r"),
    ]
    upsert = conn.log[1]
    assert "ON CONFLICT (town_id, query_key, tm_id) DO UPDATE SET" in upsert[1]
    params = upsert[2][0]
    assert params[:5] == ("brookings_sd", "44.3114,-96.7984,75,365", "Z7r9jZ1A70S3p", datetime(2026, 10, 24, 19, tzinfo=timezone.utc), "2026-10-24")
    assert params[8] == 42  # last_seen_run_id = this run
    assert counts["run_id"] == 42 and counts["upserted"] == 1


def test_retention_keeps_the_newest_run_per_town_and_query_key():
    sql = " ".join(tm_ingest.DELETE_OLD_RUNS.split())
    assert "NOT EXISTS (SELECT 1 FROM tm_events e WHERE e.last_seen_run_id = r.id)" in sql
    assert ("r.id <> (SELECT n.id FROM tm_fetch_runs n WHERE n.town_id = r.town_id AND n.query_key = r.query_key "
            "ORDER BY n.started_at DESC, n.id DESC LIMIT 1)") in sql
    conn = FakeConn()
    run, events = tm_ingest.parse_file(fetch_file([window("complete", [row()])]))
    tm_ingest.write(conn, run, events)
    assert conn.log[2][2] == ("brookings_sd", 30) and conn.log[3][2] == ("brookings_sd", 90)


def test_a_failed_run_is_recorded_with_no_events():
    run, events = tm_ingest.parse_file(fetch_file([window("failed", [row()])], outcome="failed", stop_reason="429", covered_until=None))
    conn = FakeConn()
    tm_ingest.write(conn, run, events)
    assert events == [] and [k for k, _, _ in conn.log] == ["execute", "execute", "execute"]
    assert conn.log[0][2][6:8] == ("failed", "429")


@pytest.mark.parametrize("outcome,reason,code", [
    ("complete", None, 0), ("partial", "capped", 0), ("partial", "5xx", 1), ("partial", "network", 1), ("partial", "quota", 1),
    ("failed", "429", 1), ("failed", "other", 1), ("partial", "short", 0), ("failed", "short", 1),
])
def test_exit_code(outcome, reason, code):
    assert tm_ingest.exit_code({"outcome": outcome, "stop_reason": reason}) == code


def test_a_short_window_is_accepted_and_writes_nothing():
    """T4-SW (owner 2026-12-16): tm-fetch records a window that arrived short of page.totalElements as failed, stop_reason "short".
    Before the fix parse_file refused the stop reason. Changed field: id (second window)."""
    run, events = tm_ingest.parse_file(fetch_file([
        window("complete", [row()]),
        window("failed", [row(id="short-1")], frm="2027-01-01T00:00:00.000Z"),
    ], outcome="partial", stop_reason="short", covered_until="2027-01-01T00:00:00.000Z"))
    assert run["stop_reason"] == "short" and run["outcome"] == "partial"
    assert [e["tm_id"] for e in events] == ["Z7r9jZ1A70S3p"]


@pytest.mark.parametrize("change", [
    {"version": 2}, {"outcome": "ok"}, {"stop_reason": "timeout"},
    {"outcome": "failed", "covered_until": "2027-01-01T00:00:00Z"},
])
def test_a_malformed_file_writes_nothing(change, tmp_path, monkeypatch):
    data = fetch_file([window("complete", [row()])])
    data.update(change)
    f = tmp_path / "tm.json"
    f.write_text(json.dumps(data), encoding="utf-8")
    monkeypatch.setattr(tm_ingest.db, "get_conn", lambda: pytest.fail("must not connect"))
    assert tm_ingest.main([str(f)]) == 1


def test_main_writes_through_db_get_conn(tmp_path, monkeypatch):
    from contextlib import contextmanager
    conn = FakeConn()

    @contextmanager
    def fake_get_conn():
        yield conn

    f = tmp_path / "tm.json"
    f.write_text(json.dumps(fetch_file([window("complete", [row()])])), encoding="utf-8")
    monkeypatch.setattr(tm_ingest.db, "get_conn", fake_get_conn)
    assert tm_ingest.main([str(f)]) == 0
    assert conn.log[0][1].startswith("INSERT INTO tm_fetch_runs")
