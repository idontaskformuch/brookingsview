"""Chicago (A9 C1): the 77 community areas and the ZIP -> area table, built from the City of Chicago Data Portal files saved in C0.

  python -m scripts.build_chicago_areas                # writes the two data files below
  python -m scripts.build_chicago_areas --compare      # prints the 1 % / 5 % ZIP coverage comparison only
  python -m scripts.build_chicago_areas --check-names  # the 77 display names against the city's mixed-case list, nothing written
  python -m scripts.build_chicago_areas --aliases      # writes the alias file (C-3) from the city's Neighborhoods layer

Inputs (fetched 17 Dec 2026 through PoliteFetcher, evidence in the notes repo .claude/evidence/chicago-c0/):
  community-areas.geojson  "Boundaries - Community Areas" igwz-8jzy, City of Chicago (77 features, field `community`, `area_numbe`)
  zip-codes.geojson        "Boundaries - ZIP Codes" unjd-c2ca, City of Chicago (59 features, field `zip`)
  community-area-names-ccvi-xhc6-88s9.json  "Chicago COVID-19 Community Vulnerability Index (CCVI)" xhc6-88s9, City of Chicago:
                           the 77 names in mixed case by area number (read 17 Dec 2026; two carry a footnote '*', stripped)
  neighborhoods-y6yq-dbs2.geojson  "Boundaries - Neighborhoods" (bbvz-uum9, data y6yq-dbs2), City of Chicago, Office of Tourism,
                           98 features, `pri_neigh`, geometry simplified 0.0001 deg by the portal (read 17 Dec 2026)
Outputs:
  site/src/data/area-boundaries/chicago_il.json  FeatureCollection, one feature per area {slug, name, number}, simplified
  site/src/data/area-zips/chicago_il.json         {zip: [[slug, share], ...]} every area covering >= MIN_SHARE_STORED of the ZIP

Nothing is fetched here; the files are re-made only from the saved copies. Shares are computed in a local equirectangular
projection at the city's latitude (an area ratio inside one ZIP, so the projection's scale cancels out).
"""
from __future__ import annotations

import argparse
import json
import math
import re
from pathlib import Path

# shapely is imported inside the functions that need it: it is a local tool dependency, not in the project .venv / CI, so the
# name/slug helpers (and their pytest) load without it.

ROOT = Path(__file__).resolve().parents[1]
EVIDENCE = ROOT / ".claude" / "evidence" / "chicago-c0"
OUT_BOUNDARIES = ROOT / "site" / "src" / "data" / "area-boundaries" / "chicago_il.json"
OUT_ZIPS = ROOT / "site" / "src" / "data" / "area-zips" / "chicago_il.json"
OUT_ALIASES = ROOT / "site" / "src" / "data" / "area-aliases" / "chicago_il.json"

# Douglas-Peucker tolerance in degrees (~5 m). Boundaries follow street centre lines; a venue's own coordinates sit on its parcel,
# further from the line than this, so tagging is unchanged in practice and the file is small enough for "Use my location".
SIMPLIFY_DEG = 0.00005
ROUND = 5  # ~1 m
MIN_SHARE_STORED = 0.01  # the table keeps every area from 1 %; the lookup's own threshold (owner decision) filters on top

# Display names: the portal spells them in capitals. Title case, with these exceptions (the portal's own field cannot carry them).
# Checked 17 Dec 2026 against the city's mixed-case list (CCVI, xhc6-88s9): 77 of 77 equal (--check-names); owner confirmed both.
NAME_EXCEPTIONS = {"OHARE": "O'Hare", "MCKINLEY PARK": "McKinley Park"}


def display_name(raw: str) -> str:
    raw = raw.strip().upper()
    return NAME_EXCEPTIONS.get(raw) or " ".join(w.capitalize() for w in raw.split())


def slugify(name: str) -> str:
    """C-5: lowercase, apostrophe dropped, spaces -> '-'."""
    return re.sub(r"[^a-z0-9]+", "-", name.lower().replace("'", "")).strip("-")


def _features(name: str) -> list[dict]:
    return json.loads((EVIDENCE / name).read_text(encoding="utf-8"))["features"]


def _proj():
    kx, ky = 111_320 * math.cos(math.radians(41.84)), 110_540
    return lambda x, y, z=None: (x * kx, y * ky)


def _round(obj):
    if isinstance(obj, (list, tuple)):
        if obj and isinstance(obj[0], (int, float)):
            return [round(obj[0], ROUND), round(obj[1], ROUND)]
        return [_round(o) for o in obj]
    return obj


def _simplified(geom) -> dict:
    from shapely.geometry import mapping
    m = mapping(geom.simplify(SIMPLIFY_DEG, preserve_topology=True))
    return {"type": m["type"], "coordinates": _round(m["coordinates"])}


def areas() -> list[dict]:
    from shapely.geometry import shape
    out = []
    for f in _features("community-areas.geojson"):
        p = f["properties"]
        name = display_name(p["community"])
        out.append({"slug": slugify(name), "name": name, "number": int(float(p["area_numbe"])),
                    "geom": shape(f["geometry"]).buffer(0)})
    out.sort(key=lambda a: a["number"])
    return out


def zip_table(ars: list[dict]) -> dict[str, list[list]]:
    from shapely.geometry import shape
    from shapely.ops import transform
    tr = _proj()
    proj = [(a["slug"], transform(tr, a["geom"])) for a in ars]
    table: dict[str, list[list]] = {}
    for f in _features("zip-codes.geojson"):
        z = str(f["properties"]["zip"]).strip()
        g = transform(tr, shape(f["geometry"]).buffer(0))
        hits = [[slug, round(g.intersection(a).area / g.area, 3)] for slug, a in proj if g.intersects(a)]
        hits = sorted((h for h in hits if h[1] >= MIN_SHARE_STORED), key=lambda h: (-h[1], h[0]))
        if z in table:
            raise SystemExit(f"ZIP {z} twice in the portal file")
        table[z] = hits
    return dict(sorted(table.items()))


def compare(table: dict[str, list[list]]) -> str:
    lines = []
    for t in (0.01, 0.05):
        dist: dict[int, int] = {}
        for hits in table.values():
            n = sum(1 for _, s in hits if s >= t)
            dist[n] = dist.get(n, 0) + 1
        multi = sum(v for k, v in dist.items() if k >= 2)
        lines.append(f"threshold {t:.0%}: areas per ZIP {dict(sorted(dist.items()))}; single answer {dist.get(1, 0)}, "
                     f"pick-list {multi}, max {max(dist)}")
    return "\n".join(lines)


# C-3 aliases (owner 17 Dec 2026): a Neighborhoods-layer name that is not itself a community area becomes an alias of every area
# holding at least ALIAS_MIN_SHARE of its polygon. Parks, landmarks, a venue and a campus are places, not what a resident calls
# where they live: left out (listed for the owner). Two names in the layer join two places with a comma: only the neighborhood kept.
ALIAS_MIN_SHARE = 0.25
ALIAS_EXCLUDED = {"Grant Park", "Millenium Park", "Museum Campus", "Jackson Park", "Magnificent Mile", "United Center"}
ALIAS_RENAMED = {"Little Italy, UIC": "Little Italy", "Sauganash,Forest Glen": "Sauganash"}
ALIAS_SOURCE = ("City of Chicago Data Portal, Boundaries - Neighborhoods (bbvz-uum9 / y6yq-dbs2, Office of Tourism, "
                "pri_neigh), read 2026-12-17; area = community area holding >= 25 % of the neighborhood polygon")
# Group labels (owner 17 Dec 2026, second message): the layer's second name field `sec_neigh` groups rows under a wider name,
# e.g. BRONZEVILLE over Grand Boulevard + Douglas. Each comma/"and" part that is neither an area name nor a pri_neigh name is a
# label; its polygon is the union of the group's rows not named by another part ("MARQUETTE PARK,GAGE PARK" -> the Chicago Lawn
# row). Same >= 25 % rule. An airport, a campus and the layer's misspelling "Belmont Craigin" (of Belmont Cragin) left out.
SEC_EXCLUDED = {"midway airport", "uic", "belmont craigin"}
SEC_SOURCE = ("City of Chicago Data Portal, Boundaries - Neighborhoods (bbvz-uum9 / y6yq-dbs2, Office of Tourism, "
              "sec_neigh group label), read 2026-12-17; area = community area holding >= 25 % of the group's polygon")


def check_names(ars: list[dict]) -> list[str]:
    """Every display name against the city's own mixed-case list; returns the differences (empty = all 77 equal)."""
    rows = json.loads((EVIDENCE / "community-area-names-ccvi-xhc6-88s9.json").read_text(encoding="utf-8"))
    city = {int(r["community_area_or_zip"]): r["community_area_name"].rstrip("*").strip() for r in rows}
    diffs = [f"{a['number']}: ours {a['name']!r}, city {city.get(a['number'])!r}" for a in ars if city.get(a["number"]) != a["name"]]
    if len(city) != 77:
        diffs.append(f"city list has {len(city)} areas, not 77")
    return diffs


def _key(name: str) -> str:
    return re.sub(r"[^a-z0-9&]+", " ", name.lower().replace("'", "")).strip()


def _label_case(raw: str) -> str:
    """'BACK OF THE YARDS' -> 'Back of the Yards' (the layer's sec_neigh is all capitals)."""
    small = {"of", "the", "and"}
    words = raw.lower().split()
    return " ".join(w if (i and w in small) else w[:1].upper() + w[1:] for i, w in enumerate(words))


def alias_table(ars: list[dict]) -> dict[str, list[dict]]:
    from shapely.geometry import shape
    from shapely.ops import transform, unary_union
    tr = _proj()
    proj = [(a["slug"], transform(tr, a["geom"])) for a in ars]
    area_keys = {_key(a["name"]) for a in ars}
    feats = _features("neighborhoods-y6yq-dbs2.geojson")
    found: dict[str, dict[str, tuple[float, str]]] = {}

    def place(name: str, g, source: str) -> None:
        for slug, a in proj:
            if g.intersects(a):
                overlap = g.intersection(a).area
                if overlap / g.area >= ALIAS_MIN_SHARE and name not in found.get(slug, {}):
                    found.setdefault(slug, {})[name] = (overlap, source)

    pri_keys = set()
    groups: dict[str, list[tuple[str, object]]] = {}
    for f in feats:
        raw = f["properties"]["pri_neigh"].strip()
        g = transform(tr, shape(f["geometry"]).buffer(0))
        groups.setdefault(f["properties"]["sec_neigh"].strip(), []).append((_key(raw), g))
        name = ALIAS_RENAMED.get(raw, raw)
        pri_keys.add(_key(raw))
        pri_keys.add(_key(name))
        if _key(raw) in area_keys or raw in ALIAS_EXCLUDED:
            continue
        place(name, g, ALIAS_SOURCE)
    for sec, members in sorted(groups.items()):
        parts = [p.strip() for p in re.split(r",| AND ", sec) if p.strip()]
        for part in parts:
            k = _key(part)
            if k in area_keys or k in pri_keys or k in SEC_EXCLUDED:
                continue
            others = {_key(p) for p in parts if p is not part}
            geoms = [g for mk, g in members if mk not in others]
            if geoms:
                place(_label_case(part), unary_union(geoms), SEC_SOURCE)
    # largest overlap with the area first: the title shows the first ALIAS_TITLE_MAX (site/src/lib/chicago-areas.ts)
    return {slug: [{"name": n, "source": src} for n, (_, src) in sorted(v.items(), key=lambda t: (-t[1][0], t[0]))]
            for slug, v in sorted(found.items())}


ALIAS_DOC_TAIL = " Made by scripts/build_chicago_areas.py --aliases (rule, exclusions and renames there)."


def alias_doc(existing: str) -> str:
    """The alias file's _doc with the tail exactly once (C2, 17 Dec: each --aliases run appended it again; the file held it 3 times)."""
    base = existing.split(" EMPTY until")[0]
    while base.endswith(ALIAS_DOC_TAIL):
        base = base[: -len(ALIAS_DOC_TAIL)]
    return base + ALIAS_DOC_TAIL


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--compare", action="store_true")
    ap.add_argument("--check-names", action="store_true")
    ap.add_argument("--aliases", action="store_true")
    a = ap.parse_args(argv)
    ars = areas()
    diffs = check_names(ars)
    print("names vs city list (CCVI xhc6-88s9):", "77 of 77 equal" if not diffs else "\n  " + "\n  ".join(diffs))
    if a.check_names:
        return 1 if diffs else 0
    if a.aliases:
        doc = alias_doc(json.loads(OUT_ALIASES.read_text(encoding="utf-8"))["_doc"])
        out = {"_doc": doc,
               "attribution": "Neighborhood names: City of Chicago Data Portal (data.cityofchicago.org), Boundaries - Neighborhoods, "
                              "Office of Tourism; the city notes the boundaries are approximate and the names not official.",
               "aliases": alias_table(ars)}
        OUT_ALIASES.write_text(json.dumps(out, indent=2, ensure_ascii=False) + "\n", encoding="utf-8", newline="\n")
        n = sum(len(v) for v in out["aliases"].values())
        print(f"wrote {OUT_ALIASES.relative_to(ROOT)}: {n} aliases on {len(out['aliases'])} areas")
        return 0
    table = zip_table(ars)
    print(compare(table))
    if a.compare:
        return 0
    fc = {"type": "FeatureCollection",
          "source": "City of Chicago Data Portal, Boundaries - Community Areas (igwz-8jzy), saved 2026-12-17; simplified "
                    f"{SIMPLIFY_DEG} deg (scripts/build_chicago_areas.py)",
          "features": [{"type": "Feature", "properties": {"slug": x["slug"], "name": x["name"], "number": x["number"]},
                        "geometry": _simplified(x["geom"])} for x in ars]}
    zips = {"source": "City of Chicago Data Portal, Boundaries - ZIP Codes (unjd-c2ca) x Community Areas (igwz-8jzy), saved "
                      "2026-12-17; share = part of the ZIP's area inside the community area (scripts/build_chicago_areas.py)",
            "minShareStored": MIN_SHARE_STORED, "zips": table}
    for path, obj in ((OUT_BOUNDARIES, fc), (OUT_ZIPS, zips)):
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(json.dumps(obj, separators=(",", ":"), ensure_ascii=False) + "\n", encoding="utf-8", newline="\n")
        print(f"wrote {path.relative_to(ROOT)} ({path.stat().st_size:,} bytes)")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
