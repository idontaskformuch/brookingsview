"""scrapers/chicago_park_sports.py (owner 27 Dec 2026): which rows are kept, and that a bad read never replaces the stored list.
Rows: site/src/lib/fixtures/park-sports-2026-12-27.json (tn7v-6rnw as sent, 27 Dec 2026)."""
import json
import re
from pathlib import Path

import pytest

from scrapers import chicago_park_sports as ps

ROOT = Path(__file__).resolve().parent.parent
ROWS = json.loads((ROOT / "site/src/lib/fixtures/park-sports-2026-12-27.json").read_text(encoding="utf-8"))["rows"]


def test_kept_rows_and_their_area():
    kept = {r["activity_id"] for r in ROWS if ps.wanted(r)}
    assert {"596423", "586679", "595506", "630448", "629810"} <= kept
    assert "589154" not in kept  # Senior Citizens Club
    row = ps.stored(next(r for r in ROWS if r["activity_id"] == "595506"))
    assert row["area"] == "avondale" and row["url"].endswith("/595506") and row["fee"] == "11"
    assert "area" not in ps.stored(next(r for r in ROWS if r["activity_id"] == "594162"))  # Offsite: no point, no guess


def test_an_event_registers_at_its_registration_link():
    assert "activecommunities" in ps.stored(next(r for r in ROWS if r["activity_id"] == "630448"))["url"]


def test_a_canceled_event_is_not_kept(monkeypatch):
    monkeypatch.setattr(ps, "MIN_ROWS", 1)
    rows = [{**r, "event_cancelled": "Y"} if r["activity_id"] == "630448" else r for r in ROWS]  # changed: that event canceled
    assert "630448" in {r["activity_id"] for r in ps.select(ROWS)}
    assert "630448" not in {r["activity_id"] for r in ps.select(rows)}


@pytest.mark.parametrize("reply", [{}, [], ROWS])
def test_a_short_or_strange_reply_is_a_bad_read(reply):
    with pytest.raises(ps.BadRead):
        ps.select(reply)


def test_the_site_knows_the_same_adaptive_words():
    ts = (ROOT / "site/src/lib/park-sports.ts").read_text(encoding="utf-8")
    assert re.search(r"ADAPTIVE_WORDS = /(.+)/i;", ts).group(1) == ps.ADAPTIVE.pattern


def test_a_zip_code_far_from_the_park_is_left_out():
    """598986, Morgan Park Sports Center: 11505 S. Western Ave. with ZIP 60647, 16 miles away (as sent 27 Dec 2026)."""
    row = next(r for r in ROWS if r["activity_id"] == "598986")
    out = ps.stored(row)
    assert row["zip"] == "60647" and "zip" not in out and out["address"] == "11505 S. Western Ave."
    assert ps.stored(next(r for r in ROWS if r["activity_id"] == "595506"))["zip"] == "60618"


def test_less_than_half_of_the_stored_list_is_a_bad_read():
    """Owner 27 Dec 2026. Stored activities that have ended since do not count."""
    stored = [ps.stored(r) for r in ROWS if ps.wanted(r)]
    n = len(stored)
    ps.check_against_stored(stored[:(n + 1) // 2], stored, "2026-12-27")
    with pytest.raises(ps.BadRead):
        ps.check_against_stored(stored[:(n - 1) // 2], stored, "2026-12-27")
    ps.check_against_stored(stored[:1], stored, "2027-12-27")
    ps.check_against_stored(stored, [], "2026-12-27")  # the first write


@pytest.mark.parametrize("bad", ["no answer", "few rows"])
def test_a_bad_read_keeps_the_stored_list_and_alerts(monkeypatch, bad):
    from contextlib import contextmanager
    from datetime import datetime, timezone
    import db.db
    ran, alerts = [], []
    stored = [ps.stored(r) for r in ROWS if ps.wanted(r)]

    class Conn:
        def execute(self, sql, args=()):
            ran.append(sql)
            return self

        def fetchone(self):
            return (stored,)

    @contextmanager
    def conn():
        yield Conn()

    def read(_fetcher, _today):
        if bad == "no answer":
            raise ps.BadRead("answered 503")
        return stored[:2], datetime(2026, 12, 27, tzinfo=timezone.utc)
    monkeypatch.setattr(db.db, "get_conn", conn)
    monkeypatch.setattr(ps, "read", read)
    monkeypatch.setattr(ps, "alert", lambda _conn, problem: alerts.append(problem))
    assert ps.main(["--apply"]) == 0
    assert not any("INSERT" in sql for sql in ran) and len(alerts) == 1 and alerts[0]


def test_the_five_sports_of_28_december():
    rows = json.loads((ROOT / "site/src/lib/fixtures/park-sports-next-2026-12-28.json").read_text(encoding="utf-8"))["rows"]
    kept = {r["title"] for r in rows if ps.wanted(r)}
    left = {r["title"] for r in rows} - kept
    assert {"Veterans Yoga at Park No. 571", "West Pullman Pool Closed for Repairs", "Lap Swim at Austin Town Hall"} <= kept
    assert "Bitty Basketball at Veteran's Memorial" in left and any(t.startswith("Learn to Swim") for t in left) and any(t.startswith("Stick & Puck") for t in left)
