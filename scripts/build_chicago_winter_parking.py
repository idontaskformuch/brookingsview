"""Chicago's winter parking streets for /winter-parking-ban/ (owner 26 Dec 2026, .claude/specs/chicago-parity-26dec.md).

  python -m scripts.build_chicago_winter_parking [--check]     # --check: compare with the committed file, write nothing

Inputs (City of Chicago Data Portal, Department of Streets & Sanitation; read 26 Dec 2026 through PoliteFetcher, saved in the notes repo):
  mcad-r2g5  "Winter Overnight Parking Restrictions", 20 stretches     i6k4-giaj  "Snow Route Parking Restrictions", 144 stretches
Output: site/src/data/winter-parking/chicago_il.json: the day the city last changed the lists, each stretch once (street and limits as the
city gives them, in words), and for each community area the stretches that run in it.

A stretch is in an area when at least MIN_M metres of it lie in the area or within EDGE_M of its edge: many areas are bounded by these very
streets, and a street on the border is in both. Half the stretch is enough for a short one (Garfield Boulevard at the park, 0.1 mile). Crossing a corner is not running through.
Nothing is guessed: a limit without its street type is in BARE, a misspelling in FIXES; anything else that does not read as a street stops
the build. The compass letters are left out: a stretch often runs on both sides of the zero line ("W 79TH ST" to the lake).
"""
from __future__ import annotations

import argparse
import json
import math
import re
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SRC = ROOT / ".claude" / "evidence" / "chicago-winter-parking-2026-12-26"
AREAS = ROOT / "site" / "src" / "data" / "area-boundaries" / "chicago_il.json"
OUT = ROOT / "site" / "src" / "data" / "winter-parking" / "chicago_il.json"
SETS = {"overnight": ("mcad-r2g5", ["mcad-r2g5-rows.json"], "OVERNIGHT", 20),
        "snow": ("i6k4-giaj", ["i6k4-giaj-rows-0.json", "i6k4-giaj-rows-100.json"], "2 INCH", 144)}
EDGE_M, MIN_M = 40.0, 300.0
LAT0 = 41.84
MX, MY = 111_320 * math.cos(math.radians(LAT0)), 111_132

TYPES = {"ST": "Street", "AVE": "Avenue", "BLVD": "Boulevard", "RD": "Road", "DR": "Drive", "PKWY": "Parkway", "PL": "Place", "HWY": "Highway", "TER": "Terrace"}
KING = "Dr. Martin Luther King Jr. Drive"
# Limits the city wrote without their type.
BARE = {"BRYN MAWR": "Bryn Mawr Avenue", "GRAND": "Grand Avenue", "DAMEN": "Damen Avenue", "COLUMBUS": "Columbus Drive", "KINZIE": "Kinzie Street",
        "BELDEN": "Belden Avenue", "HALSTED": "Halsted Street", "65TH": "65th Street", "ARCHER": "Archer Avenue", "ARMITAGE": "Armitage Avenue",
        "MADISON": "Madison Street", "WESTERN": "Western Avenue", "DES PLAINES": "Desplaines Street", "CICERO": "Cicero Avenue", "LANGLEY": "Langley Avenue",
        "COTTAGE GROVE": "Cottage Grove Avenue", "PERSHING": "Pershing Road", "KEDZIE": "Kedzie Avenue", "ASHLAND": "Ashland Avenue", "CENTRAL": "Central Avenue",
        "MIDWAY PLAISANCE": "Midway Plaisance", "AVENUE O": "Avenue O", "BROADWAY": "Broadway", "DIVISION": "Division Street",
        "WASHINGTON PARK": "Drives in Washington Park"}  # the row has no limits; its lines are the drives inside the park
# Misspellings in the city's rows, and names in several spellings.
FIXES = {"CONGRESS PKWY": "Ida B. Wells Drive (formerly Congress Parkway)",  # renamed since the list was made (owner 26 Dec 2026)
         "SPITJ SHORE DR": "South Shore Drive", "EBERHARD AVE": "Eberhart Avenue", "26ST ST": "26th Street", "RODGERS": "Rogers Avenue", "ST LAWRENCE AVE": "St. Lawrence Avenue", "ELSWORTH DR": "Ellsworth Drive",
         "LA SALLE DR": "LaSalle Drive", "LASALLE DR": "LaSalle Drive", "DR MARTIN LUTHER KING JR DR": KING, "DR MARTIN LUTHER KING DR": KING, "DR M L KING DR": KING}


# A row with another street's name: (dataset, objectid) -> (the name in the row, the right one, the latitude its line runs along).
# 108 says "E 103RD ST, Torrence to State Line" but its line lies on 106th Street, as snow row 29 "E 106TH ST" does, and Torrence Avenue's own
# overnight row (109) runs from 103rd to 106th (owner 26 Dec 2026).
ROW_FIXES = {("mcad-r2g5", "108"): ("E 103RD ST", "E 106TH ST", 41.7028)}


def corrected(dataset: str, row: dict) -> dict:
    fix = ROW_FIXES.get((dataset, row["objectid"]))
    if not fix:
        return row
    wrong, right, lat = fix
    if row["on_street"] != wrong or any(abs(p[1] - lat) > 0.0005 for line in row["the_geom"]["coordinates"] for p in line):
        raise SystemExit(f"{dataset} {row['objectid']} is not the row that was corrected on 26 Dec 2026")
    return {**row, "on_street": right}


def street(raw: str) -> str:
    s = re.sub(r"\s+", " ", raw).strip().upper()
    s = re.sub(r"^[NSEW] (?=\S)", "", s)
    s = re.sub(r" (?:NB|SB)$", "", s)
    if s in FIXES:
        return FIXES[s]
    if s in BARE:
        return BARE[s]
    m = re.fullmatch(r"(.+) (" + "|".join(TYPES) + ")", s)
    if not m:
        raise SystemExit(f"not a street this script knows: {raw!r}")
    name = " ".join(w.lower() if w[0].isdigit() else w.capitalize() for w in m[1].split())
    return f"{name} {TYPES[m[2]]}"


def stretch(row: dict) -> dict:
    out = {"street": street(row["on_street"])}
    ends = [street(row[k]) if row.get(k) else None for k in ("from_stree", "to_street")]
    # A limit missing, both the same, or the street itself says nothing about where the stretch ends.
    if all(ends) and ends[0] != ends[1] and out["street"] not in ends:
        out["from"], out["to"] = ends
    return out


def metres(geom: dict):
    from shapely.geometry import shape
    from shapely.ops import transform
    return transform(lambda x, y, z=None: (x * MX, y * MY), shape(geom))


def sort_key(s: dict):
    n = re.match(r"\d+", s["street"])
    return (0, "", int(n[0])) if n else (1, s["street"].lower(), 0)


def build() -> dict:
    areas = {f["properties"]["slug"]: metres(f["geometry"]).buffer(0).buffer(EDGE_M) for f in json.loads(AREAS.read_text(encoding="utf-8"))["features"]}
    out: dict = {"updated": None}
    hit: dict[str, dict[str, list[int]]] = {slug: {} for slug in areas}
    updated = set()
    for kind, (dataset, files, code, count) in SETS.items():
        rows = [r for f in files for r in json.loads((SRC / f).read_text(encoding="utf-8"))]
        if len(rows) != count or len({r["objectid"] for r in rows}) != count or {r["restrict_t"] for r in rows} != {code}:
            raise SystemExit(f"{dataset}: not the {count} rows read on 26 Dec 2026")
        rows = [corrected(dataset, r) for r in rows]
        updated.add(datetime.fromtimestamp(json.loads((SRC / f"{dataset}-meta.json").read_text(encoding="utf-8"))["rowsUpdatedAt"], timezone.utc).date().isoformat())
        listed: list[dict] = []
        read = [(stretch(r), metres(r["the_geom"])) for r in rows]
        for s, line in read:
            # A row without usable limits that lies on a longer row of the same street (Archer Avenue, objectid 97 on 26) says nothing more.
            if "from" not in s and any(o["street"] == s["street"] and "from" in o and line.difference(ol.buffer(EDGE_M)).length < MIN_M for o, ol in read):
                continue
            if s not in listed:
                listed.append(s)
            for slug, area in areas.items():
                if line.intersection(area).length >= min(MIN_M, line.length / 2):
                    hit[slug].setdefault(kind, []).append(s)  # type: ignore[arg-type]
        listed.sort(key=lambda s: (sort_key(s), s.get("from", "")))
        out[kind] = listed
        for slug in areas:
            if kind in hit[slug]:
                hit[slug][kind] = sorted({listed.index(s) for s in hit[slug][kind]})  # type: ignore[arg-type]
    if len(updated) != 1:
        raise SystemExit(f"the two lists have different dates: {sorted(updated)}")
    out["updated"] = updated.pop()
    out["areas"] = {slug: v for slug, v in hit.items() if v}
    return out


def dumps(data: dict) -> str:
    head = [f'  "updated": {json.dumps(data["updated"])}']
    for kind in SETS:
        head.append(f'  "{kind}": [\n' + ",\n".join("    " + json.dumps(s, ensure_ascii=False) for s in data[kind]) + "\n  ]")
    head.append('  "areas": {\n' + ",\n".join(f"    {json.dumps(k)}: {json.dumps(v)}" for k, v in data["areas"].items()) + "\n  }")
    return "{\n" + ",\n".join(head) + "\n}\n"


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--check", action="store_true")
    text = dumps(build())
    if ap.parse_args().check:
        same = OUT.read_text(encoding="utf-8") == text
        print("same as the committed file" if same else "DIFFERS from the committed file")
        raise SystemExit(0 if same else 1)
    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text(text, encoding="utf-8", newline="\n")
    print(f"wrote {OUT.relative_to(ROOT)}")
