"""scrapers/chicago_late_hours.py (owner 26 Dec 2026): a bad read never replaces the stored list, alerts, and never fails the step; a new license or
a renamed place is not shown and alerts. Rows: tests/fixtures/chicago_late_hour_2026-12-26.json (the city's own). QA data.late-hour-kept."""
import json
from datetime import date, datetime, timedelta, timezone
from pathlib import Path

import pytest

from scrapers import chicago_late_hours as lh
from scrapers.polite_fetch import Fetched, Refused
from scripts import refresh_osm_places as osm

ROOT = Path(__file__).resolve().parent.parent
ROWS = json.loads((ROOT / "tests/fixtures/chicago_late_hour_2026-12-26.json").read_text(encoding="utf-8"))
TODAY = date(2026, 12, 26)


class Fetcher:
    def __init__(self, rows=ROWS, meta=None, status=200, refused=False):
        self.rows, self.meta, self.status, self.refused = rows, {"rowsUpdatedAt": 1798200000} if meta is None else meta, status, refused

    def get(self, url, params=None):
        if self.refused:
            return Refused(url, "no answer")
        return Fetched(url, url, self.status, json.dumps(self.meta if url == lh.META_URL else self.rows).encode())


@pytest.mark.parametrize("fetcher", [
    Fetcher(refused=True), Fetcher(status=503), Fetcher(rows=[]), Fetcher(rows=ROWS[:79]), Fetcher(rows={"error": True}), Fetcher(meta={}),
    Fetcher(rows=ROWS[1:] + [{**ROWS[0], "license_description": "Tavern"}]),  # EDGE: one row with another kind of license
])
def test_a_bad_read_is_refused(fetcher):
    with pytest.raises(lh.BadRead):
        lh.read(fetcher)


class Conn:
    def __init__(self, fetched=None):
        self.sql, self.fetched = [], fetched

    def __enter__(self): return self
    def __exit__(self, *a): return False
    def commit(self): pass

    def execute(self, sql, args=()):
        self.sql.append(sql)
        row = (self.fetched,) if self.fetched and "FROM late_hour_licenses" in sql else None
        return type("R", (), {"fetchone": lambda s: row})()


@pytest.mark.parametrize("fetcher,writes", [(Fetcher(rows=[]), 0), (Fetcher(refused=True), 0), (Fetcher(), 1)])
def test_apply_keeps_the_list_alerts_and_ends_green(monkeypatch, fetcher, writes):
    conn, alerts = Conn(), []
    monkeypatch.setattr("scrapers.polite_fetch.PoliteFetcher", lambda *a, **k: fetcher)
    monkeypatch.setattr("db.db.get_conn", lambda: conn)
    monkeypatch.setattr(lh, "alert", lambda c, scope, active, title: alerts.append((scope, len(active))))
    assert lh.main(["--apply"]) == 0
    assert sum("INSERT INTO late_hour_licenses" in s for s in conn.sql) == writes
    assert alerts == ([(lh.READ_KEY, 0), (lh.MATCH_KEY, 0)] if writes else [(lh.READ_KEY, 1)])


def test_once_a_week(monkeypatch):
    now = datetime.now(timezone.utc)
    conn = Conn(fetched=now - timedelta(days=3))
    monkeypatch.setattr("scrapers.polite_fetch.PoliteFetcher", lambda *a, **k: Fetcher(refused=True))
    monkeypatch.setattr("db.db.get_conn", lambda: conn)
    assert lh.main(["--apply"]) == 0 and len(conn.sql) == 1


def test_every_license_of_26_dec_is_reviewed_and_a_new_one_alerts():
    rows = lh.matched(ROWS, lh.places())
    assert lh.to_look_at(rows, None, TODAY) == {}
    new = lh.matched([{**ROWS[0], "license_number": "9999999"}], lh.places())  # EDGE: a real row under a number we have not seen
    assert "new late-hour license" in "".join(lh.to_look_at(new, None, TODAY).values()) and "osm" not in new[0]


def test_a_renamed_or_missing_place_alerts():
    rows = [r for r in lh.matched(ROWS, lh.places()) if r["name"] == "BOSS BAR"]
    assert lh.to_look_at(rows, {"node/5458048963": "The Boss Bar"}, TODAY) == {}
    assert "is now gone" in "".join(lh.to_look_at(rows, {}, TODAY).values())


def test_the_weekly_job_runs_it_and_can_alert():
    text = (ROOT / ".github/workflows/osm-open-late.yml").read_text(encoding="utf-8")
    assert text.index("scripts.refresh_osm_places --apply") < text.index("python -m scrapers.chicago_late_hours --apply")
    assert "ALERT_WEBHOOK: ${{ secrets.ALERT_WEBHOOK }}" in text


def test_the_city_read_asks_for_the_licensed_places_by_id():
    town = next(t for t in osm.towns_with_open_late() if t["town_id"] == "chicago_il")
    ids = osm.named_places(town["licensed_places"])
    assert osm.named_places(None) == []
    assert "node/5458048963" in ids and "node/368069209" not in ids  # The Boss Bar; Metro is a concert venue
    q = osm.city_query([41.64, -87.95, 42.03, -87.52], ids)
    assert "[bbox:41.64,-87.95,42.03,-87.52]" in q and "node(id:" in q and "way(id:" in q
    hopsmith = {"type": "way", "id": 210679600, "tags": {"name": "Hopsmith", "amenity": "pub"}}
    assert osm.slim_elements([hopsmith]) == [] and len(osm.slim_elements([hopsmith], frozenset(ids))) == 1
