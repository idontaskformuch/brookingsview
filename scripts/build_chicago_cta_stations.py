"""CTA 'L' stations for the arenas on Chicago's team pages (owner 27 Dec 2026, /sports/<team>/ "Nearest CTA stations").

  python -m scripts.build_chicago_cta_stations            # reads the city's Data Portal, writes site/src/data/cta-stations/chicago_il.json

Source: "CTA - System Information - List of 'L' Stops" (8pix-ypme). One row per platform; a station is its map_id, with every point its
platforms have (Roosevelt has two) and every line that stops there. Run it by hand when the CTA opens or closes a station.
"""
from __future__ import annotations

import json
from pathlib import Path

from scrapers.polite_fetch import PoliteFetcher, Refused

DATASET = "https://data.cityofchicago.org/resource/8pix-ypme.json?$limit=400"
OUT = Path(__file__).resolve().parent.parent / "site" / "src" / "data" / "cta-stations" / "chicago_il.json"
LINES = {"red": "Red", "blue": "Blue", "brn": "Brown", "g": "Green", "o": "Orange", "p": "Purple", "pnk": "Pink", "y": "Yellow"}
KNOWN_LINES = 8
MIN_STATIONS = 140  # 144 on 27 Dec 2026; fewer = a partial read, nothing is written


def stations(rows: list[dict]) -> list[dict]:
    by: dict[str, dict] = {}
    for r in rows:
        s = by.setdefault(r["map_id"], {"id": r["map_id"], "name": r["station_name"], "lines": set(), "points": set()})
        s["lines"] |= {name for key, name in LINES.items() if r.get(key) is True}
        s["points"].add((float(r["location"]["latitude"]), float(r["location"]["longitude"])))
    order = list(LINES.values())
    return [{**s, "lines": sorted(s["lines"], key=order.index), "points": [list(p) for p in sorted(s["points"])]} for _, s in sorted(by.items())]


def main() -> None:
    got = PoliteFetcher("evidence", "chicago_il").get(DATASET)
    if isinstance(got, Refused) or got.status != 200:
        raise SystemExit(f"not read: {getattr(got, 'reason', None) or got.status}")
    out = stations(json.loads(got.body))
    if len(out) < MIN_STATIONS or any(not s["lines"] for s in out) or len({n for s in out for n in s["lines"]}) != KNOWN_LINES:
        raise SystemExit(f"{len(out)} stations, or one without a line: nothing written")
    OUT.parent.mkdir(parents=True, exist_ok=True)
    body = ",\n".join("    " + json.dumps(s, ensure_ascii=False) for s in out)
    OUT.write_text('{\n  "source": "https://data.cityofchicago.org/d/8pix-ypme",\n  "stations": [\n' + body + "\n  ]\n}\n", encoding="utf-8", newline="\n")
    print(f"{len(out)} stations -> {OUT}")


if __name__ == "__main__":
    main()
