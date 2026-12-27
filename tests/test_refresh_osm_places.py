"""scripts/refresh_osm_places.py: the weekly OpenStreetMap snapshot behind /tonight's "Open late" block."""
from datetime import datetime, timedelta, timezone

import json
import re
from pathlib import Path
from urllib.parse import parse_qs, urlparse

import pytest

from scrapers import polite_fetch as pf
from scripts import refresh_osm_places as r

NOW = datetime(2026, 11, 2, 11, 0, tzinfo=timezone.utc)
TOWN = {"town_id": "glasgow", "lat": 55.8642, "lon": -4.2518, "radius_km": 5}


MIRROR_ROBOTS = "https://overpass.kumi.systems/robots.txt"


class FakeResponse:
    def __init__(self, status, body=None):
        self.status_code, self.body = status, body or {}


class FakeSession:
    """PoliteFetcher's session. Answers in order; the mirror's robots.txt is 404 (no rules) and uses no answer. Records
    (endpoint, query, headers) per Overpass request."""
    def __init__(self, *responses):
        self.responses, self.calls, self.timeouts = list(responses), [], []

    def get(self, url, headers, timeout, allow_redirects, stream):
        if url == MIRROR_ROBOTS:
            status, content = 404, b""
        else:
            parts = urlparse(url)
            self.timeouts.append(timeout)
            self.calls.append((f"{parts.scheme}://{parts.netloc}{parts.path}", parse_qs(parts.query).get("data", [""])[0], headers))
            res = self.responses.pop(0)
            if isinstance(res, Exception):
                raise res
            status, content = res.status_code, json.dumps(res.body).encode()

        class Res:
            status_code = status
            encoding, raw, headers = "utf-8", None, {}
        Res.content, Res.url = content, url
        return Res()


def fetcher(session, ledger=None):
    return pf.PoliteFetcher("source", TOWN["town_id"], session=session, ledger=ledger if ledger is not None else pf.MemoryLedger(),
                            cache_dir=None, sleep=lambda s: None)


def test_query_asks_for_named_places_with_hours_in_the_radius():
    q = r.overpass_query(55.8642, -4.2518, 5)
    assert "around:5000,55.8642,-4.2518" in q
    assert '["opening_hours"]["name"]' in q


def test_query_asks_for_a_center_so_ways_get_a_position():
    assert r.overpass_query(55.8642, -4.2518, 5).endswith("out tags center meta;")


def test_slim_keeps_five_tags_and_drops_unnamed_or_hourless():
    out = r.slim_elements([
        {"type": "node", "id": 1, "tags": {"name": "A", "amenity": "pub", "opening_hours": "24/7", "phone": "x", "website": "w"}},
        {"type": "node", "id": 2, "tags": {"amenity": "pub", "opening_hours": "24/7"}},
        {"type": "node", "id": 3, "tags": {"name": "C", "amenity": "pub"}},
    ])
    assert out == [{"type": "node", "id": 1, "tags": {"name": "A", "amenity": "pub", "opening_hours": "24/7", "website": "w"}}]


def test_slim_keeps_a_nodes_position_and_a_ways_center_rounded():
    out = r.slim_elements([
        {"type": "node", "id": 1, "lat": 55.8642123456, "lon": -4.2518, "tags": {"name": "A", "opening_hours": "24/7"}},
        {"type": "way", "id": 2, "center": {"lat": 55.86, "lon": -4.25}, "tags": {"name": "B", "opening_hours": "24/7"}},
    ])
    assert (out[0]["lat"], out[0]["lon"]) == (55.864212, -4.2518)
    assert (out[1]["lat"], out[1]["lon"]) == (55.86, -4.25)


def test_slim_never_invents_a_position():
    out = r.slim_elements([{"type": "way", "id": 3, "tags": {"name": "C", "opening_hours": "24/7"}}])
    assert "lat" not in out[0] and "lon" not in out[0]


def test_snapshot_file_round_trips(tmp_path):
    els = [{"type": "node", "id": 1, "lat": 1.0, "lon": 2.0, "tags": {"name": "Ö", "opening_hours": "24/7"}}]
    f = tmp_path / "s.json"
    r.write_snapshot_file(f, "glasgow", els, NOW)
    assert r.read_snapshot_file(f) == els


def test_one_run_per_town_per_week():
    assert r.due(None, NOW)
    assert not r.due(NOW - timedelta(days=5), NOW)
    assert r.due(NOW - timedelta(days=7), NOW)
    assert r.due(NOW - timedelta(days=1), NOW, force=True)


def test_only_towns_with_open_late_in_config_are_fetched():
    ids = {t["town_id"] for t in r.towns_with_open_late()}
    assert ids == {"glasgow", "broomfield_co", "brookings_sd", "moreno_valley_ca", "chicago_il"}
    assert all(t["radius_km"] > 0 for t in r.towns_with_open_late())


def test_fetch_identifies_as_viewmediabot_and_returns_slim_elements(monkeypatch):
    monkeypatch.delenv("USER_AGENT", raising=False)
    s = FakeSession(FakeResponse(200, {"elements": [{"type": "node", "id": 1, "tags": {"name": "A", "opening_hours": "24/7", "amenity": "bar"}}]}))
    out = r.fetch(TOWN, fetcher(s), sleep=lambda _: None)
    assert len(out) == 1
    assert s.calls[0][2]["User-Agent"].startswith("ViewMediaBot")
    assert s.calls[0][1] == r.overpass_query(TOWN["lat"], TOWN["lon"], TOWN["radius_km"])


def test_fetch_backs_off_and_switches_mirror_on_errors():
    s = FakeSession(FakeResponse(429), ConnectionError("down"), FakeResponse(200, {"elements": []}))
    sleeps = []
    assert r.fetch(TOWN, fetcher(s), sleep=sleeps.append) == []
    assert [c[0] for c in s.calls] == [r.OVERPASS_ENDPOINTS[0], r.OVERPASS_ENDPOINTS[1], r.OVERPASS_ENDPOINTS[0]]
    assert sleeps == [30, 60]


def test_fetch_raises_after_three_failures_so_the_old_snapshot_stays():
    s = FakeSession(FakeResponse(502), FakeResponse(502), FakeResponse(502))
    with pytest.raises(RuntimeError):
        r.fetch(TOWN, fetcher(s), sleep=lambda _: None)
    assert len(s.calls) == 3


def test_query_includes_cafes_and_asks_for_edit_metadata():
    q = r.overpass_query(55.8642, -4.2518, 5)
    assert "pub|bar|nightclub|restaurant|cafe" in q
    assert q.endswith("out tags center meta;")


def test_slim_keeps_check_date_and_the_elements_last_edit():
    out = r.slim_elements([
        {"type": "node", "id": 1, "timestamp": "2025-03-02T10:00:00Z", "tags": {"name": "A", "amenity": "cafe", "opening_hours": "Mo-Su 07:00-17:00", "check_date": "2025-01-10", "phone": "x"}},
        {"type": "node", "id": 2, "tags": {"name": "B", "amenity": "pub", "opening_hours": "24/7"}},
    ])
    assert out[0]["timestamp"] == "2025-03-02T10:00:00Z" and out[0]["tags"]["check_date"] == "2025-01-10" and "phone" not in out[0]["tags"]
    assert "timestamp" not in out[1]  # never invented


# ---- Through PoliteFetcher (owner 2026-12-18; QA ops.osm-polite-fetch) ---------------------------------------------------------
# Born from osm-open-late run 50037393189 (17 Dec 2026): Overpass answered 502 for broomfield_co and moreno_valley_ca; the script
# posted with requests itself, outside the fetch log and the 403 rule. These tests fail on 62f41cde.
ROOT = Path(__file__).resolve().parent.parent


def test_no_own_http_client_in_refresh_osm_places():
    src = (ROOT / "scripts" / "refresh_osm_places.py").read_text(encoding="utf-8")
    assert not re.search(r"^\s*(import|from)\s+(requests|httpx|urllib3|aiohttp)\b", src, re.M)
    assert not re.search(r"\b(requests|httpx)\.(get|post|request)\s*\(", src)
    assert "PoliteFetcher(" in src


def test_every_overpass_request_is_in_the_fetch_log_with_its_status():
    ledger = pf.MemoryLedger()
    s = FakeSession(FakeResponse(502), FakeResponse(502), FakeResponse(502))  # 17 Dec: 502 on every attempt
    with pytest.raises(RuntimeError, match="answered 502"):
        r.fetch(TOWN, fetcher(s, ledger), sleep=lambda _: None)
    logged = [(urlparse(e["url"]).netloc, e["status"]) for e in ledger.entries() if e["purpose"] == "source"]
    assert logged == [("overpass-api.de", 502), ("overpass.kumi.systems", 502), ("overpass-api.de", 502)]


def test_a_403_is_link_only_and_the_host_is_not_asked_again():
    s = FakeSession(FakeResponse(403), FakeResponse(200, {"elements": []}))
    assert r.fetch(TOWN, fetcher(s), sleep=lambda _: None) == []
    # attempt 1: overpass-api.de 403; attempt 2: the mirror answers; overpass-api.de is never asked a second time
    assert [urlparse(c[0]).netloc for c in s.calls] == ["overpass-api.de", "overpass.kumi.systems"]
    s2 = FakeSession(FakeResponse(403), FakeResponse(502))
    with pytest.raises(RuntimeError, match="refused"):
        r.fetch(TOWN, fetcher(s2), sleep=lambda _: None)
    assert [urlparse(c[0]).netloc for c in s2.calls] == ["overpass-api.de", "overpass.kumi.systems"]


# Born from osm-open-late 50785877501 + 50795907422 (21 Dec 2026): nine failed attempts, and the log held only each town's last error.
def test_every_attempt_is_printed_with_host_outcome_and_seconds(capsys):
    s = FakeSession(FakeResponse(502), ConnectionError("down"), FakeResponse(200, {"elements": []}))
    r.fetch(TOWN, fetcher(s), sleep=lambda _: None)
    lines = [x for x in capsys.readouterr().out.splitlines() if "[try" in x]
    assert [re.sub(r"\d+\.\d s$", "N s", x.strip()) for x in lines] == [
        "[try 1/3] glasgow overpass-api.de: 502, 2 bytes, N s",
        "[try 2/3] glasgow overpass.kumi.systems: no answer: ConnectionError, N s",
        "[try 3/3] glasgow overpass-api.de: 200, 16 bytes, N s"]


def test_a_refused_mirror_is_printed_with_its_reason(capsys):
    s = FakeSession(FakeResponse(403), FakeResponse(200, {"elements": []}))
    r.fetch(TOWN, fetcher(s), sleep=lambda _: None)
    assert "[try 1/3] glasgow overpass-api.de: refused: overpass-api.de answered 403" in capsys.readouterr().out


def test_overpass_gets_60_seconds():
    s = FakeSession(FakeResponse(502), FakeResponse(502), FakeResponse(200, {"elements": []}))
    r.fetch(TOWN, fetcher(s), sleep=lambda _: None)
    assert s.timeouts == [60, 60, 60]


# Owner 26 Dec 2026: the weekly read gets the same guards and alert as the other lists read on their own.
def test_a_partial_answer_is_a_failed_attempt():
    partial = {"elements": [{"type": "node", "id": 1, "tags": {"name": "A", "opening_hours": "24/7"}}], "remark": "runtime error: Query timed out"}
    s = FakeSession(FakeResponse(200, partial), FakeResponse(200, partial), FakeResponse(200, partial))
    with pytest.raises(RuntimeError, match="partial answer"):
        r.fetch(TOWN, fetcher(s), sleep=lambda _: None)


@pytest.mark.parametrize("got,stored,writes", [(400, 407, 1), (200, 407, 0)])  # Glasgow had 407 places on 23 Dec 2026
def test_a_shrunken_answer_keeps_the_stored_list_and_alerts(monkeypatch, got, stored, writes):
    sql, alerts, links = [], [], []

    class Cur:
        def __enter__(self): return self
        def __exit__(self, *a): return False
        def execute(self, q, args=()): sql.append(q)
        def fetchone(self): return (NOW - timedelta(days=30), [{}] * stored)

    class Conn(Cur):
        def cursor(self): return Cur()
        def commit(self): pass

    monkeypatch.setattr(r, "get_conn", Conn)
    monkeypatch.setattr(r, "fetch", lambda town: [{"type": "node", "id": i, "tags": {}} for i in range(got)])
    monkeypatch.setattr(r, "alert", lambda conn, town, problem: alerts.append(problem))
    monkeypatch.setattr(r, "settle", lambda els, stored, town, today: (els, ["Dugan's: http://www.dugansonhalsted.com/ (not the place's page)"], None))
    monkeypatch.setattr(r, "links_alert", lambda town, removed, problem: links.append(removed))
    monkeypatch.setattr("sys.argv", ["refresh_osm_places", "--town", "glasgow", "--apply"])
    assert r.main() == (0 if writes else 1)
    assert sum("INSERT INTO osm_places" in q for q in sql) == writes
    assert len(alerts) == 1 and (alerts[0] is None) == bool(writes)
    assert len(links) == writes  # the message about removed links goes out only after they are stored
