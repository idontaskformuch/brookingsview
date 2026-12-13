"""Version history for traffic incidents (Broomfield search-data Phase 1A, owner 13 Dec 2026; migration 083).

traffic_incidents keeps only an incident's latest state (upsert on town_id + external_incident_id). After each upsert the traffic
parsers call record_versions(): one row in traffic_incident_versions for every incident seen in THIS run whose description, severity,
ends_at or road differs from its latest version (or that has none yet). Same transaction as the upsert, so a failed run writes neither.
A run that sees nothing new writes nothing. "Cleared" stays what it is today: last_seen_at stops moving.
"""
from __future__ import annotations

VERSION_SQL = """
INSERT INTO traffic_incident_versions (incident_id, town_id, description, severity, ends_at, road, road_key, observed_at, snapshot_id)
SELECT ti.id, ti.town_id, ti.description, ti.severity, ti.ends_at, ti.road, ti.road_key, ti.last_seen_at, %(snapshot_id)s
  FROM traffic_incidents ti
  LEFT JOIN LATERAL (
        SELECT v.id, v.description, v.severity, v.ends_at, v.road
          FROM traffic_incident_versions v
         WHERE v.incident_id = ti.id
         ORDER BY v.observed_at DESC, v.id DESC
         LIMIT 1) last ON true
 WHERE ti.town_id = %(town_id)s
   AND ti.external_incident_id = ANY(%(ids)s)
   AND (last.id IS NULL  -- not `last IS NULL`: a row whose fields are all NULL would count as missing and repeat every run
        OR (ti.description, ti.severity, ti.ends_at, ti.road) IS DISTINCT FROM (last.description, last.severity, last.ends_at, last.road))
"""


def record_versions(conn, town_id: str, external_ids: list[str], snapshot_id: int | None) -> int:
    """Writes the new versions for the incidents seen in this run; returns how many."""
    if not external_ids:
        return 0
    with conn.cursor() as cur:
        cur.execute(VERSION_SQL, {"town_id": town_id, "ids": list(external_ids), "snapshot_id": snapshot_id})
        return cur.rowcount or 0


class TrafficVersionsMixin:
    """For the traffic parsers (cdot_v1, traffic_v1): `with_road_keys(rows)` at the end of parse() adds road_key (scrapers/road_key.py)
    and remembers which incidents this run saw; the runner then calls after_upsert(conn) in the same transaction. The runner sets
    `snapshot_id` on the parser right after saving the raw fetch."""

    snapshot_id: int | None = None
    _seen_ids: list[str] = []

    def with_road_keys(self, rows: list[dict]) -> list[dict]:
        from scrapers.road_key import normalize_road
        unkeyed: set[str] = set()
        for r in rows:
            r["road_key"] = normalize_road(r.get("road"), self.cfg)
            if r.get("road") and r["road_key"] is None:
                unkeyed.add(r["road"])
        if unkeyed:
            # Visible in the run log: a road the town's rules (config/countries/<country>.json roadKeys) do not cover yet.
            print(f"  [{getattr(self, 'source_key', 'traffic')}] {len(unkeyed)} road name(s) without a key: {sorted(unkeyed)[:5]}")
        self._seen_ids = [r["external_incident_id"] for r in rows]
        return rows

    def after_upsert(self, conn) -> None:
        n = record_versions(conn, self.town_id, self._seen_ids, self.snapshot_id)
        print(f"  [{getattr(self, 'source_key', 'traffic')}] {n} new incident version(s)")
