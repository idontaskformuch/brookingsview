"""Chicago Park District parks as places, from the City Data Portal (Chicago C4, owner's yes 19 Dec 2026, plan "C4 parks as places").

Dataset ejsh-fztr "CPD_Parks" (owner/author CPD GIS, Data Owner "Chicago Park District", attribution link
https://www.chicagoparkdistrict.com/parks-facilities, licence PUBLIC DOMAIN; boundaries "as of November 4, 2016", rows updated 2022).
One request through PoliteFetcher, geometry simplified server-side (simplify_preserve_topology 0.0002) so the reply stays small.

Resident question: "Which parks are in my neighborhood, and what is there (a playground, a pool)?" -> the "Places in <area>" block on
/area/<slug>/. NO /facilities/<slug>/ page per park (owner 19 Dec): verification_method 'cpd_portal' is left out of every facility
reader on the site (lib/db.ts AREA_ONLY_PLACE_METHODS).

Left out (owner 19 Dec): park_class UNIMPROVED PARK and PENDING (unbuilt/planned), the nameless "Park NNN" labels, and a park that
lies in no community area at all (no area page can list it). First write 19 Dec: 553 rows, points by shapely (local only).
Areas (owner 19 Dec, option b): a park is listed on the page of EVERY area holding >= AREA_SHARE_MIN of it (Lincoln Park: Lincoln
Park, Uptown, Lake View), the largest share first; stored per park in places.raw_data["areas_by_share"] (the site reads it,
lib/areas-data.ts; decision 5's "derive at build time" cannot work here: the geometry is not stored). lat/lon = a point inside
the park in the first of those areas. No shapely (CI has none): a GRID x GRID lattice over the park (_place). Fargo Beach (only its
Rogers Park part is in any area) -> 554. Lookup: scrapers/area_lookup.area_at.
Amenities: the dataset's per-park counts, as a short line ("Playground · Outdoor pool"), stored in places.services in AMENITIES order.
Only columns whose meaning the name states are read; the truncated pairs (playground/playgrou_1, basketball/basketba_1, ...) count as
one amenity; columns whose meaning is unclear (community_, artificial, gisobjid, ...) are not read.

    python -m scrapers.chicago_parks                         # dry run: one read, report only, never writes
    python -m scrapers.chicago_parks --apply [--if-due 28]   # write places (chicago-scrape.yml; --if-due: monthly re-read, owner)

Writing: one places row per park (town chicago_il, slug cpd-<label>, category park, no hours: the data has none). Every applied read
re-sets verified_date to today. A park gone from the dataset is reported, never deleted.
"""
from __future__ import annotations

import json
import re
import sys
from collections import Counter
from datetime import date, datetime, timedelta
from zoneinfo import ZoneInfo

from scrapers.area_lookup import area_at
from scrapers.chicago_park_events import _slug

TOWN = "chicago_il"
DATASET_URL = "https://data.cityofchicago.org/resource/ejsh-fztr.json"
SOURCE_URL = "https://data.cityofchicago.org/d/ejsh-fztr"
METHOD = "cpd_portal"
ROW_LIMIT = 2000
LEFT_OUT_CLASSES = {"UNIMPROVED PARK", "PENDING"}  # the dataset's park_class values
_NAMELESS_RE = re.compile(r"^park\s*#?\s*\d+$", re.I)
# The dataset's label abbreviations, written out for the page ("Armour Sq" -> "Armour Square"; the park column says SQUARE etc.).
_ABBREV = [(re.compile(r"\bSq\b"), "Square"), (re.compile(r"\bCtr\b"), "Center"), (re.compile(r"\bPkwy\b\.?"), "Parkway"),
           (re.compile(r"\bComm\.(?=\s|$)"), "Community"), (re.compile(r"\bCC$"), "Community Center")]


def display_name(label: str) -> str:
    name = re.sub(r"\s+", " ", label).strip()
    for pat, full in _ABBREV:
        name = pat.sub(full, name)
    return name

# (label, dataset columns). Order = the order on the page (what a resident looks for first). A park shows at most AMENITY_MAX.
AMENITIES: list[tuple[str, tuple[str, ...]]] = [
    ("Playground", ("playground", "playgrou_1")),
    ("Outdoor pool", ("pool_outdo",)),
    ("Indoor pool", ("pool_indoo",)),
    ("Spray feature", ("spray_feat",)),
    ("Water playground", ("water_play",)),
    ("Beach", ("beach",)),
    ("Dog-friendly area", ("dog_friend",)),
    ("Gymnasium", ("gymnasium",)),
    ("Fitness center", ("fitness_ce",)),
    ("Ice skating", ("iceskating",)),
    ("Sled hill", ("sled_hill",)),
    ("Skate park", ("skate_park",)),
    ("Basketball", ("basketball", "basketba_1")),
    ("Tennis", ("tennis_cou",)),
    ("Baseball", ("baseball_b", "baseball_j", "baseball_s")),
    ("Volleyball", ("volleyball", "volleyba_1")),
    ("Track", ("track",)),
    ("Nature center", ("nature_cen",)),
    ("Garden", ("garden",)),
    ("Golf course", ("golf_cours",)),
    ("Senior center", ("senior_cen",)),
    ("Cultural center", ("cultural_c",)),
    ("Conservatory", ("conservato",)),
    ("Zoo", ("zoo",)),
    ("Harbor", ("harbor",)),
    ("Boat launch", ("boat_launc", "boat_lau_1")),
]
AMENITY_MAX = 4
_COLUMNS = sorted({c for _, cols in AMENITIES for c in cols})


def _count(v) -> float:
    try:
        return float(v)
    except (TypeError, ValueError):
        return 0.0


def amenities(row: dict) -> list[str]:
    """The amenity labels a row's counts say the park has, in AMENITIES order, at most AMENITY_MAX."""
    return [label for label, cols in AMENITIES if any(_count(row.get(c)) > 0 for c in cols)][:AMENITY_MAX]


def kept(row: dict) -> bool:
    label = (row.get("label") or "").strip()
    return bool(label) and not _NAMELESS_RE.match(label) and (row.get("park_class") or "").strip().upper() not in LEFT_OUT_CLASSES


def _polygons(geom: dict) -> list[list[list[list[float]]]]:
    if geom.get("type") == "Polygon":
        return [geom["coordinates"]]
    if geom.get("type") == "MultiPolygon":
        return list(geom["coordinates"])
    return []


def _ring_area(ring: list[list[float]]) -> float:
    return abs(sum(ring[i][0] * ring[i + 1][1] - ring[i + 1][0] * ring[i][1] for i in range(len(ring) - 1))) / 2


def _centroid(polys) -> tuple[float, float] | None:
    """The area-weighted centroid of the outer rings (lat, lon); None when there is no area."""
    tot = cx = cy = 0.0
    for rings in polys:
        r = rings[0]
        for (x1, y1), (x2, y2) in zip(r, r[1:]):
            cr = x1 * y2 - x2 * y1
            tot += cr
            cx += (x1 + x2) * cr
            cy += (y1 + y2) * cr
    if abs(tot) < 1e-15:
        return None
    return round(cy / (3 * tot), 6), round(cx / (3 * tot), 6)


def _inside(x: float, y: float, rings) -> bool:
    """Even-odd rule over the outer ring and its holes."""
    n = 0
    for ring in rings:
        for (x1, y1), (x2, y2) in zip(ring, ring[1:]):
            if (y1 <= y) != (y2 <= y) and x < x1 + (y - y1) * (x2 - x1) / (y2 - y1):
                n += 1
    return n % 2 == 1


_LEVELS = (0.5, 0.25, 0.75, 0.125, 0.375, 0.625, 0.875)


def _points(geom) -> list[tuple[float, float]]:
    """Points always inside the park, best first (no shapely: CI has none, scrapers/area_lookup.py). The park's centroid when it is
    inside the park (what a reader calls the park's place: Grant Park in the Loop); then per polygon, largest first, and
    per horizontal line through its bounding box (the middle first, then _LEVELS): the line crosses the rings (holes included) at sorted
    x's; the pairs (0-1, 2-3, ...) are the stretches inside, and the point is the middle of the widest stretch. The caller takes the
    first point that is in a community area."""
    if isinstance(geom, str):
        geom = json.loads(geom)
    out = []
    c = _centroid(_polygons(geom or {}))
    if c and any(_inside(c[1], c[0], rings) for rings in _polygons(geom or {})):
        out.append(c)
    for poly in sorted(_polygons(geom or {}), key=lambda rings: -_ring_area(rings[0])):
        ys = [pt[1] for pt in poly[0]]
        for level in _LEVELS:
            y = min(ys) + (max(ys) - min(ys)) * level
            xs = sorted(x1 + (y - y1) * (x2 - x1) / (y2 - y1)
                        for ring in poly for (x1, y1), (x2, y2) in zip(ring, ring[1:])
                        if (y1 <= y) != (y2 <= y))  # the edge crosses the line (half-open: a vertex on it counts once)
            spans = [(xs[i], xs[i + 1]) for i in range(0, len(xs) - 1, 2)]
            if spans:
                a, b = max(spans, key=lambda ab: ab[1] - ab[0])
                out.append((round(y, 6), round((a + b) / 2, 6)))
    return out


GRID = 48  # 24 gave Lincoln Park only 72 points inside it and Uptown before Lincoln Park; 48: 298 points, Lincoln Park first (19 Dec)
AREA_SHARE_MIN = 0.10  # owner 19 Dec: listed in every area holding >= 10 % of the park


def _shares(votes: Counter) -> list[str]:
    """The area slugs holding >= AREA_SHARE_MIN of the park's lattice points that lie in any area (the lake or a neighbouring town
    is not part of the share: Fargo Beach is 100 % Rogers Park), largest first; the largest is always kept."""
    total = sum(votes.values())
    ranked = sorted(votes, key=lambda slug: (-votes[slug], slug))
    return [slug for i, slug in enumerate(ranked) if i == 0 or votes[slug] / total >= AREA_SHARE_MIN]


def _place(geom) -> tuple[float | None, float | None, dict | None, list[str]]:
    """(lat, lon, area, areas) of a park. areas = _shares of a GRID x GRID lattice over the park's bounding box, the lattice points
    inside the park counted per community area (Lincoln Park runs through five areas; 19 Dec); area = the first of them. A park too
    small for the lattice falls back to _points (one area). lat/lon = the first of _points in that area, else the first lattice point
    there (both inside the park)."""
    if isinstance(geom, str):
        geom = json.loads(geom)
    polys = _polygons(geom or {})
    pts = [pt for rings in polys for pt in rings[0]]
    votes: Counter = Counter()
    names: dict[str, dict] = {}
    if pts:
        x0, x1 = min(p[0] for p in pts), max(p[0] for p in pts)
        y0, y1 = min(p[1] for p in pts), max(p[1] for p in pts)
        for i in range(GRID):
            for j in range(GRID):
                x, y = x0 + (x1 - x0) * (i + 0.5) / GRID, y0 + (y1 - y0) * (j + 0.5) / GRID
                if any(_inside(x, y, rings) for rings in polys) and (a := area_at(y, x, TOWN)):
                    votes[a["slug"]] += 1
                    names.setdefault(a["slug"], {**a, "_pt": (round(y, 6), round(x, 6))})
    candidates = [(pt, area_at(pt[0], pt[1], TOWN)) for pt in _points(geom)]
    if not votes:
        for pt, a in candidates:
            if a:
                return pt[0], pt[1], a, [a["slug"]]
        return None, None, None, []
    areas = _shares(votes)
    best = areas[0]
    for pt, a in candidates:
        if a and a["slug"] == best:
            return pt[0], pt[1], a, areas
    a = names[best]  # no candidate point in that area (Fargo Beach, 19 Dec): the first lattice point there
    return a["_pt"][0], a["_pt"][1], {"slug": a["slug"], "name": a["name"]}, areas


def park_places(rows: list[dict]) -> list[dict]:
    out = []
    for r in rows:
        if not kept(r):
            continue
        label = re.sub(r"\s+", " ", r["label"]).strip()
        lat, lon, area, areas = _place(r.get("geom"))
        if not area:  # no part of the park in any of the 77 areas: no area page can list it
            continue
        street = re.sub(r"\s+", " ", r.get("location") or "").strip() or None
        zip_ = (r.get("zip") or "").strip() or None
        out.append({
            "label": label, "name": display_name(label), "slug": f"cpd-{_slug(label)}", "park_no": r.get("park_no"),
            "park_class": (r.get("park_class") or "").strip(), "acres": _count(r.get("acres")),
            "street_address": street, "postal_code": zip_,
            "address": ", ".join(x for x in (street, f"Chicago, IL {zip_ or ''}".strip()) if x),
            "lat": lat, "lon": lon, "area_id": area["slug"] if area else None, "area_name": area["name"] if area else None,
            "areas": areas,
            "services": amenities(r), "raw": {k: v for k, v in r.items() if k != "geom"},
        })
    # Two parks with one label (none on 19 Dec): the park number tells them apart, never a silent overwrite.
    dup = {s for s, c in Counter(p["slug"] for p in out).items() if c > 1}
    for p in out:
        if p["slug"] in dup:
            p["slug"] = f"{p['slug']}-{_slug(str(p['park_no']).removesuffix('.0'))}"
    return out


def fetch_rows(purpose: str = "dryrun") -> list[dict]:
    from scrapers.polite_fetch import PoliteFetcher, Refused
    select = ",".join(["park_no", "park", "label", "location", "zip", "acres", "park_class", *_COLUMNS,
                       "simplify_preserve_topology(the_geom, 0.0002) AS geom"])
    got = PoliteFetcher(purpose, TOWN).get(DATASET_URL, params={"$select": select, "$order": "park_no", "$limit": str(ROW_LIMIT)})
    if isinstance(got, Refused):
        raise RuntimeError(f"{DATASET_URL}: refused ({got.reason})")
    if got.status != 200:
        raise RuntimeError(f"{DATASET_URL} answered {got.status}")
    rows = json.loads(got.body)
    if len(rows) >= ROW_LIMIT:
        raise RuntimeError(f"{len(rows)} rows = the limit, the reply may be cut")
    return rows


def place_hash(p: dict) -> str:
    from db.db import content_hash
    return content_hash(TOWN, p["slug"], p["name"], p["address"], " · ".join(p["services"]), ",".join(p["areas"]))


def apply(conn, places: list[dict], today: date) -> dict:
    """Write in the caller's transaction."""
    cur = conn.cursor()
    stats = Counter()
    cur.execute("SELECT id, slug FROM places WHERE town_id = %s AND verification_method = %s", (TOWN, METHOD))
    on_file = {slug: pid for pid, slug in cur.fetchall()}
    cur.execute("SELECT slug FROM places WHERE town_id = %s AND verification_method IS DISTINCT FROM %s", (TOWN, METHOD))
    others = {s for (s,) in cur.fetchall()}
    for p in places:
        if p["slug"] in others:  # never take over a place another source wrote
            stats["slug taken by another source, skipped"] += 1
            print(f"  SKIPPED {p['slug']}: the slug belongs to another place")
            continue
        cols = dict(town_id=TOWN, slug=p["slug"], name=p["name"], category="park", address=p["address"],
                    street_address=p["street_address"], postal_code=p["postal_code"], lat=p["lat"], lon=p["lon"],
                    services=p["services"], source_url=SOURCE_URL, raw_data=json.dumps({**p["raw"], "areas_by_share": p["areas"]}, ensure_ascii=False),
                    content_hash=place_hash(p), verification_method=METHOD, verified_date=today)
        if p["slug"] in on_file:
            keys = [k for k in cols if k not in ("town_id", "slug")]
            cur.execute(f"UPDATE places SET {', '.join(f'{k} = %s' for k in keys)}, updated_at = now() WHERE id = %s",
                        (*[cols[k] for k in keys], on_file[p["slug"]]))
            stats["places updated"] += 1
        else:
            cur.execute(f"INSERT INTO places ({', '.join(cols)}) VALUES ({', '.join(['%s'] * len(cols))})", tuple(cols.values()))
            stats["places inserted"] += 1
    gone = sorted(set(on_file) - {p["slug"] for p in places})
    for slug in gone:
        print(f"  GONE from the dataset (kept, not re-verified): {slug}")
    stats["gone from dataset"] = len(gone)
    return dict(stats)


def report(rows: list[dict], places: list[dict]) -> str:
    n = len(places)
    no_area = [p["label"] for p in places if not p["area_id"]]
    areas = Counter(p["area_id"] for p in places if p["area_id"])
    with_am = [p for p in places if p["services"]]
    lines = [f"rows read: {len(rows)}; kept: {n} (left out: {len(rows) - n}: unimproved, pending, nameless or in no area)",
             f"in an area: {n - len(no_area)}/{n}; areas with a park: {len(areas)}; no area: {no_area or 'none'}",
             f"with an amenity line: {len(with_am)}/{n}",
             f"listed in more than one area: {sum(len(p['areas']) > 1 for p in places)}; area listings in all: "
             f"{sum(len(p['areas']) for p in places)}",
             "amenity counts: " + ", ".join(f"{a} {c}" for a, c in Counter(s for p in places for s in p["services"]).most_common())]
    for p in places[:5]:
        lines.append(f"  e.g. {p['slug']}: {p['name']} ({p['area_name']}) {' · '.join(p['services']) or '-'}")
    slugs = Counter(p["slug"] for p in places)
    lines.append(f"slug collisions: {[s for s, c in slugs.items() if c > 1] or 'none'}")
    return "\n".join(lines)


def _due(days: int) -> bool:
    from db.db import get_conn
    with get_conn() as conn, conn.cursor() as cur:
        cur.execute("SELECT max(verified_date) FROM places WHERE town_id = %s AND verification_method = %s", (TOWN, METHOD))
        last = cur.fetchone()[0]
    today = datetime.now(ZoneInfo("America/Chicago")).date()
    if last and today - last < timedelta(days=days):
        print(f"parks: last read {last}, next due {last + timedelta(days=days)}; nothing read")
        return False
    return True


def main(argv: list[str]) -> int:
    if "--apply" not in argv:
        rows = fetch_rows()
        print(report(rows, park_places(rows)))
        return 0
    if "--if-due" in argv and not _due(int(argv[argv.index("--if-due") + 1])):
        return 0
    from db.db import get_conn  # reads --prod from sys.argv (the write guard)
    today = datetime.now(ZoneInfo("America/Chicago")).date()
    rows = fetch_rows("register")
    places = park_places(rows)
    print(report(rows, places))
    with get_conn() as conn:
        stats = apply(conn, places, today)
        conn.commit()
    print(f"applied {today}: {stats}")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
