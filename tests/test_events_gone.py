""""Gone from source" removal (scrapers/events_gone.py + EventsParser.after_upsert, owner 2026-12-18), Chicago Park District portal rows.

Every row is verbatim from tests/fixtures/chicago_park_events/cpd_activities_events_2026-12-18.json (the portal's 18 Dec reply, rule
15). "Stored" = the records of the full 18 Dec reply, as the first run writes them. A later reply is that same fixture with ONE thing
changed, named in each test: a row left out (gone from the dataset), event_cancelled 'N' -> 'Y' on a real row, or a later `today`.
"""
import json
from datetime import date, datetime
from pathlib import Path

import pytest

from scrapers import chicago_park_events as cpd
from scrapers.event_sources import EVENT_SOURCE_KINDS
from scrapers.events_gone import plan_gone
from scrapers.parsers.events import EventsParser

FIX = Path("tests/fixtures/chicago_park_events/cpd_activities_events_2026-12-18.json")
TZ = "America/Chicago"
SRC = "chicago_park_district"
BOCCIA = "630221"  # Veterans Boccia Clinic and Tournament at McKinley, 18 Dec, one row
BOSLEY = "630206"  # Girls Day of P.L.A.Y. at Bosley, 29 Jan, one row
SKATE_JAN = "628457"  # one of the ten Skate-N-Peace at Hamilton slots (15 Jan 19:00)


@pytest.fixture(scope="module")
def blob() -> dict:
    return json.loads(FIX.read_text(encoding="utf-8"))


def _records(blob: dict) -> list[dict]:
    return cpd.parse_cpd_events(SRC, json.dumps(blob).encode(), TZ)


@pytest.fixture(scope="module")
def stored(blob) -> list[dict]:
    """The first run's rows as the DB gives them back: ids, timestamptz as datetime, raw_data as a dict."""
    return [{"id": i, "content_hash": r["content_hash"], "title": r["title"], "starts_at": datetime.fromisoformat(r["starts_at"]),
             "ends_at": datetime.fromisoformat(r["ends_at"]) if r["ends_at"] else None, "raw_data": r["raw_data"]}
            for i, r in enumerate(_records(blob), start=1)]


def _later(blob: dict, *, drop=(), cancel=(), today: str | None = None) -> dict:
    rows = [({**r, "event_cancelled": "Y"} if r["activity_id"] in cancel else r) for r in blob["rows"] if r["activity_id"] not in drop]
    if today:  # the reader's own filter: end_date >= today
        rows = [r for r in rows if r["end_date"][:10] >= today]
    return {**blob, "rows": rows, "today": today or blob["today"]}


def _plan(stored, reply: dict, **kw):
    hashes = {r["content_hash"] for r in _records(reply)}
    return plan_gone(SRC, stored, hashes, cpd.listed_from(json.dumps(reply).encode()), TZ, **kw)


def _titles(stored, ids):
    return sorted(r["title"] for r in stored if r["id"] in ids)


def test_cpd_kind_declares_its_reply_complete_from_its_own_today(blob):
    assert EVENT_SOURCE_KINDS["cpd_portal_events"].listed_from is cpd.listed_from
    assert cpd.listed_from(json.dumps(blob).encode()) == date(2026, 12, 18)
    assert EVENT_SOURCE_KINDS["ical"].listed_from is None, "a feed that lists a window never removes anything"


def test_nothing_changed_nothing_removed(stored, blob):
    plan = _plan(stored, blob)
    assert plan.remove == [] and plan.warnings == []


def test_a_row_gone_from_the_dataset_is_removed(stored, blob):
    """Changed: row 630221 left out of the reply."""
    plan = _plan(stored, _later(blob, drop={BOCCIA}))
    assert _titles(stored, plan.remove) == ["Veterans Boccia Clinic and Tournament at McKinley"]


def test_a_row_flagged_cancelled_is_removed(stored, blob):
    """Changed: event_cancelled 'N' -> 'Y' on row 630206."""
    plan = _plan(stored, _later(blob, cancel={BOSLEY}))
    assert _titles(stored, plan.remove) == ["Girls Day of P.L.A.Y. at Bosley"]


def test_one_cancelled_slot_of_a_grouped_event_keeps_the_listing(stored, blob):
    """Changed: event_cancelled 'N' -> 'Y' on row 628457. The listing stays; the upsert shrinks its occurrences to nine."""
    reply = _later(blob, cancel={SKATE_JAN})
    assert _plan(stored, reply).remove == []
    skate = next(r for r in _records(reply) if r["title"] == "Skate-N-Peace at Hamilton")
    assert skate["raw_data"]["grouped"] == 9 and SKATE_JAN not in skate["raw_data"]["activity_ids"]


def test_events_that_ended_on_their_own_are_history_not_removed(stored, blob):
    """Changed: today 2027-01-07. The flower show (ends 6 Jan), boccia (18 Dec) and theater (19 Dec) are no longer in the reply,
    because they ended; they are kept. Skate-N-Peace (to 16 Apr) and Bosley (29 Jan) are still listed."""
    reply = _later(blob, today="2027-01-07")
    assert {r["title"] for r in _records(reply)} == {"Skate-N-Peace at Hamilton", "Girls Day of P.L.A.Y. at Bosley"}
    plan = _plan(stored, reply)
    assert plan.remove == [] and plan.warnings == []


def test_a_running_event_that_vanishes_before_its_end_is_removed(stored, blob):
    """Changed: today 2027-01-02 and row 630556 left out. The flower show runs to 6 Jan, so missing on 2 Jan means gone."""
    plan = _plan(stored, _later(blob, drop={"630556"}, today="2027-01-02"))
    assert _titles(stored, plan.remove) == ["Holiday Flower Show W at Garfield Conservatory"]


def test_an_empty_reply_removes_nothing(stored, blob):
    """Changed: every row left out (a reply with no events at all)."""
    plan = _plan(stored, _later(blob, drop={r["activity_id"] for r in blob["rows"]}))
    assert plan.remove == [] and "nothing removed" in plan.warnings[0]


def test_most_rows_missing_at_once_removes_nothing(stored, blob):
    """Changed: every row except the Skate-N-Peace slots left out: 4 of 5 current listings missing (scope lowered to 5 for this
    fixture; the live table has ~160)."""
    reply = _later(blob, drop={r["activity_id"] for r in blob["rows"] if not r["title"].startswith("Skate-N-Peace")})
    plan = _plan(stored, reply, min_scope=5)
    assert plan.remove == [] and "4 of 5" in plan.warnings[0]


class FakeConn:
    def __init__(self, rows):
        self.rows, self.sql = rows, []

    def execute(self, sql, params=()):
        self.sql.append((sql, params))
        result = self.rows if sql.lstrip().startswith("SELECT") else []
        return type("R", (), {"fetchall": lambda _self: result})()

    def transaction(self):
        import contextlib
        return contextlib.nullcontext()


def _parser(paused: bool) -> EventsParser:
    cfg = json.loads(Path("configs/chicago_il.json").read_text(encoding="utf-8"))
    ev = cfg["data_sources"]["events"]
    src = {**next(s for s in ev["sources"] if s["name"] == SRC)}
    if not paused:
        src.pop("paused", None)
    return EventsParser(cfg, {**ev, "sources": [src]})


def _db_rows(stored):
    return [(r["id"], r["content_hash"], r["title"], r["starts_at"], r["ends_at"], r["raw_data"]) for r in stored]


def test_after_upsert_deletes_the_gone_rows_of_a_source_read_this_run(stored, blob):
    """Changed: row 630221 left out. The runner's order: parse -> before_upsert -> upsert -> after_upsert."""
    parser = _parser(paused=False)
    reply = json.dumps(_later(blob, drop={BOCCIA})).encode()
    parser._blobs = {SRC: reply}
    parser.before_upsert(FakeConn([]), cpd.parse_cpd_events(SRC, reply, TZ))
    conn = FakeConn(_db_rows(stored))
    parser.after_upsert(conn)
    deletes = [p for s, p in conn.sql if s.startswith("DELETE")]
    boccia_id = next(r["id"] for r in stored if r["title"].startswith("Veterans Boccia"))
    assert deletes == [("chicago_il", SRC, [boccia_id])]


def test_after_upsert_never_touches_a_source_not_read_this_run(stored):
    """The source is paused in the config (no fetch, no blob): not even a SELECT."""
    parser = _parser(paused=True)
    parser._blobs = {}
    conn = FakeConn(_db_rows(stored))
    parser.after_upsert(conn)
    assert conn.sql == []
