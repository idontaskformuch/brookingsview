"""scrapers/chicago_warming_centers.py: a bad read never replaces the stored list, alerts, and never fails the step (owner 25 Dec 2026).
Rows: site/src/lib/fixtures/warming-centers-2026-12-25.json (the city's own). QA data.warming-centers-kept."""
import json
from pathlib import Path

import pytest

from scrapers import chicago_warming_centers as wc
from scrapers.polite_fetch import Fetched, Refused

ROOT = Path(__file__).resolve().parent.parent
ROWS = [{k: v for k, v in r.items() if k != "area"} for r in json.loads((ROOT / "site/src/lib/fixtures/warming-centers-2026-12-25.json").read_text(encoding="utf-8"))["rows"]]
FULL = [dict(r) for _ in range(11) for r in ROWS]  # EDGE: the fixture's rows repeated, to be over MIN_ROWS
UPDATED = 1794868640


class Fetcher:
    def __init__(self, rows=FULL, meta=None, status=200, refused=False):
        self.rows, self.meta, self.status, self.refused = rows, {"rowsUpdatedAt": UPDATED} if meta is None else meta, status, refused

    def get(self, url, params=None):
        if self.refused:
            return Refused(url, "no answer")
        body = self.meta if url == wc.META_URL else self.rows
        return Fetched(url, url, self.status, json.dumps(body).encode())


def test_a_good_read():
    rows, updated = wc.read(Fetcher())
    assert len(rows) == len(FULL) and updated.date().isoformat() == "2026-11-16"
    assert set().union(*rows) <= set(wc.FIELDS)


@pytest.mark.parametrize("fetcher", [
    Fetcher(refused=True), Fetcher(status=503), Fetcher(rows=[]), Fetcher(rows=ROWS), Fetcher(rows={"error": True}), Fetcher(meta={}),
    Fetcher(rows=[r for r in FULL if r["site_type"] != wc.CENTER] * 2),
])
def test_a_bad_read_is_refused(fetcher):
    with pytest.raises(wc.BadRead):
        wc.read(fetcher)


class Conn:
    def __init__(self):
        self.sql = []

    def __enter__(self): return self
    def __exit__(self, *a): return False
    def commit(self): pass

    def execute(self, sql, args=()):
        self.sql.append(sql)
        return type("R", (), {"fetchone": lambda s: None})()


@pytest.mark.parametrize("fetcher,writes", [(Fetcher(rows=[]), 0), (Fetcher(refused=True), 0), (Fetcher(), 1)])
def test_apply_keeps_the_list_alerts_and_ends_green(monkeypatch, fetcher, writes):
    conn, alerts = Conn(), []
    monkeypatch.setattr("scrapers.polite_fetch.PoliteFetcher", lambda *a, **k: fetcher)
    monkeypatch.setattr("db.db.get_conn", lambda: conn)
    monkeypatch.setattr(wc, "alert", lambda c, problem: alerts.append(problem))
    assert wc.main(["--apply"]) == 0
    assert sum("INSERT INTO warming_centers" in s for s in conn.sql) == writes
    assert len(alerts) == 1 and (alerts[0] is None) == bool(writes)  # None closes an open alert


def test_area_from_an_exact_address_only():
    assert wc.exact_match("4100 North Long", "4100 N LONG AVE, CHICAGO, IL, 60641")
    # what the Census answered on 25 Dec 2026: another direction, another street
    assert not wc.exact_match("2200 N OAKLEY", "2200 S OAKLEY AVE, CHICAGO, IL, 60608")
    assert not wc.exact_match("5430 N Olcott", "5430 N WOLCOTT AVE, CHICAGO, IL, 60640")


def test_known_addresses_are_not_asked_again_and_a_miss_is_none():
    asked = []
    rows = wc.with_areas([{"address": "3045 E 83rd St."}, {"address": "1 N New St."}, {"address": "1 N New St."}], wc.known_areas(None), lambda a: asked.append(a))
    assert [r["area"] for r in rows] == ["south-chicago", None, None] and asked == ["1 N New St."]


def test_the_scrape_runs_it():
    text = (ROOT / ".github/workflows/chicago-scrape.yml").read_text(encoding="utf-8")
    assert "run: python -m scrapers.chicago_warming_centers --apply" in text
