"""Traffic incident versions (Broomfield search-data Phase 1A, owner 13 Dec 2026; migration 083). The SQL runs only against Postgres,
so here: what the parsers hand it, and the rules in the SQL text itself. Real values: incident id OpenTMS-Incident35483342090
(traffic_incidents 3466, Broomfield), road "I-25S" (47 stored rows)."""
import json
from pathlib import Path

from scrapers.parsers.cdot_v1 import CdotParser
from scrapers.parsers.traffic_v1 import TrafficParser
from scrapers.traffic_versions import VERSION_SQL, TrafficVersionsMixin, record_versions

ROOT = Path(__file__).resolve().parent.parent
BROOMFIELD = json.loads((ROOT / "configs" / "broomfield_co.json").read_text(encoding="utf-8"))


class _Cur:
    def __init__(self, log):
        self.log, self.rowcount = log, 2

    def __enter__(self):
        return self

    def __exit__(self, *a):
        return False

    def execute(self, sql, params=None):
        self.log.append((sql, params))


class _Conn:
    def __init__(self):
        self.log = []

    def cursor(self):
        return _Cur(self.log)


def test_both_traffic_parsers_write_versions_and_road_keys():
    for cls in (CdotParser, TrafficParser):
        assert issubclass(cls, TrafficVersionsMixin), cls
        assert "road_key" in cls.update_columns, cls


def test_with_road_keys_and_after_upsert_hand_the_run_to_the_sql():
    p = CdotParser(BROOMFIELD, {"url": "https://data.cotrip.org/api/v1/incidents"})
    rows = p.with_road_keys([{"external_incident_id": "OpenTMS-Incident35483342090", "road": "I-25S"}])
    assert rows[0]["road_key"] == "i-25"
    p.snapshot_id = 123
    conn = _Conn()
    p.after_upsert(conn)
    sql, params = conn.log[0]
    assert sql == VERSION_SQL
    assert params == {"town_id": "broomfield_co", "ids": ["OpenTMS-Incident35483342090"], "snapshot_id": 123}


def test_a_run_that_saw_nothing_writes_nothing():
    conn = _Conn()
    assert record_versions(conn, "broomfield_co", [], None) == 0
    assert conn.log == []


def test_the_sql_writes_only_a_changed_or_first_state():
    sql = " ".join(VERSION_SQL.split())
    assert "last.id IS NULL" in sql  # never `last IS NULL`: an all-NULL earlier state would repeat every run
    assert ("(ti.description, ti.severity, ti.ends_at, ti.road) IS DISTINCT FROM "
            "(last.description, last.severity, last.ends_at, last.road)") in sql
    assert "ti.external_incident_id = ANY(%(ids)s)" in sql
    assert "UPDATE" not in sql.upper() and "DELETE" not in sql.upper()
