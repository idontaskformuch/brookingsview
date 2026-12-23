"""Which NWS alerts are the town's own (owner 2026-12-23). cron-dispatcher/src/alerts/area.ts is the same rule for the 15-minute Worker;
tests/fixtures/nws_county_alerts_2026-08.json is run through both.

NWS issues some alerts by forecast zone (heat, wind, winter) and the fast ones by county (tornado, severe thunderstorm, flash flood). A
query answers with the alerts that carry the asked codes, so from 29 Aug to 23 Dec 2026, when only zones were asked, no county-based
warning could arrive. Both are asked now, and the county's answer is wider than the town:
  - the alert names one of the town's zones: it is the town's;
  - it names codes, but none of the town's zones nor its county: another zone of the same county (Coachella Valley heat for Moreno
    Valley, which the county query also returns): not the town's;
  - otherwise (it names the county, or no code at all): its mapped area decides. It touches the town's boundary = the town's; it does
    not = not the town's. No mapped area, or one that cannot be read = the town's (fail open: a warning too many beats one missed)."""
from __future__ import annotations

import json
from functools import lru_cache
from pathlib import Path

DATA = Path(__file__).resolve().parent.parent / "site" / "src" / "data"


def _outer_rings(geometry) -> list[list[tuple[float, float]]] | None:
    """The outer rings of a Polygon / MultiPolygon, or None when it is not one that can be read."""
    try:
        kind, coords = geometry["type"], geometry["coordinates"]
        polygons = {"Polygon": [coords], "MultiPolygon": coords}[kind]
        rings = [[(float(p[0]), float(p[1])) for p in poly[0]] for poly in polygons]
    except (KeyError, TypeError, ValueError, IndexError):
        return None
    if not rings or any(len(r) < 4 or any(x != x or y != y for x, y in r) for r in rings):
        return None
    return rings


@lru_cache(maxsize=None)
def town_rings(town_id: str) -> tuple:
    """The town's boundary: its Census polygon, or (Chicago) its community areas together."""
    single, areas = DATA / "town-boundaries" / f"{town_id}.json", DATA / "area-boundaries" / f"{town_id}.json"
    if single.is_file():
        geometries = [json.loads(single.read_text(encoding="utf-8"))]
    else:
        geometries = [f["geometry"] for f in json.loads(areas.read_text(encoding="utf-8"))["features"]]
    rings = [r for g in geometries for r in _outer_rings(g) or []]
    if not rings:
        raise RuntimeError(f"no boundary for {town_id}")
    return tuple(tuple(r) for r in rings)


def _inside(p, ring) -> bool:
    x, y = p
    hit, j = False, len(ring) - 1
    for i, (xi, yi) in enumerate(ring):
        xj, yj = ring[j]
        if (yi > y) != (yj > y) and x < (xj - xi) * (y - yi) / (yj - yi) + xi:
            hit = not hit
        j = i
    return hit


def _side(a, b, c) -> float:
    return (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])


def _edges_meet(a, b, c, d) -> bool:
    if max(a[0], b[0]) < min(c[0], d[0]) or max(c[0], d[0]) < min(a[0], b[0]) or max(a[1], b[1]) < min(c[1], d[1]) or max(c[1], d[1]) < min(a[1], b[1]):
        return False
    return _side(a, b, c) * _side(a, b, d) <= 0 and _side(c, d, a) * _side(c, d, b) <= 0


def _touch(r, s) -> bool:
    if _inside(r[0], s) or _inside(s[0], r):
        return True
    return any(_edges_meet(r[i], r[i + 1], s[k], s[k + 1]) for i in range(len(r) - 1) for k in range(len(s) - 1))


def concerns_town(feature: dict, town_id: str, zones: list[str], counties: list[str]) -> bool:
    codes = ((feature.get("properties") or {}).get("geocode") or {}).get("UGC") or []
    if any(c in zones for c in codes):
        return True
    if codes and not any(c in counties for c in codes):
        return False
    rings = _outer_rings(feature.get("geometry"))
    if rings is None:
        return True
    return any(_touch(r, t) for r in rings for t in town_rings(town_id))
