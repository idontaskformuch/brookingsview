"""Point -> area for towns with an area model (Chicago's 77 community areas, plan C-7, .claude/specs/chicago-a9-plan.md).

Same data and the same rule as the site's areaAt() (site/src/lib/client/area-lookup-us.ts): the boundary file the site ships
(site/src/data/area-boundaries/<town_id>.json), the first feature whose polygon holds the point, holes respected; None outside every
area (the caller treats that as city-wide, never as a guess). The ray-cast is the one scrapers/parsers/met_office_warnings_v1.py
already uses for warning polygons. No shapely: it is a local tool dependency, not in CI.
"""
from __future__ import annotations

import json
from functools import lru_cache
from pathlib import Path

from scrapers.parsers.met_office_warnings_v1 import point_in_geometry

BOUNDARY_DIR = Path(__file__).resolve().parent.parent / "site" / "src" / "data" / "area-boundaries"


@lru_cache(maxsize=None)
def _features(town_id: str) -> tuple[dict, ...]:
    data = json.loads((BOUNDARY_DIR / f"{town_id}.json").read_text(encoding="utf-8"))
    return tuple(data["features"])


def _coords(obj):
    if isinstance(obj, (list, tuple)) and obj and isinstance(obj[0], (int, float)):
        yield obj
    elif isinstance(obj, (list, tuple)):
        for o in obj:
            yield from _coords(o)


@lru_cache(maxsize=None)
def _boxes(town_id: str) -> tuple[tuple[float, float, float, float], ...]:
    """Each feature's bounding box (min lon, min lat, max lon, max lat): a point outside it cannot be in the area (speed only)."""
    out = []
    for f in _features(town_id):
        pts = list(_coords((f.get("geometry") or {}).get("coordinates") or []))
        out.append((min(p[0] for p in pts), min(p[1] for p in pts), max(p[0] for p in pts), max(p[1] for p in pts)) if pts
                   else (float("inf"), float("inf"), float("-inf"), float("-inf")))
    return tuple(out)


def area_at(lat: float | None, lon: float | None, town_id: str) -> dict | None:
    """{"slug", "name"} of the area holding (lat, lon), or None (no point, or outside every area)."""
    if lat is None or lon is None:
        return None
    for f, (x0, y0, x1, y1) in zip(_features(town_id), _boxes(town_id)):
        if not (x0 <= lon <= x1 and y0 <= lat <= y1):
            continue
        if point_in_geometry(lon, lat, f.get("geometry")):
            p = f["properties"]
            return {"slug": p["slug"], "name": p["name"]}
    return None
