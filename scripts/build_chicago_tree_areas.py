"""The community area of each Christmas tree drop-off site in Chicago (owner 26 Dec 2026, /christmas-tree-recycling/).

  python -m scripts.build_chicago_tree_areas        # reads site/src/data/tree-recycling/chicago_il.json, asks the geocoder, prints each area

The sites are the city's own list. An address is looked up in the US Census geocoder (exact matches only, the rule of
scrapers/chicago_warming_centers.py) and its point in the city's community area boundaries. Prints only; the areas are written into the JSON by hand
after a look. Two sites it does not know: the Humboldt Park Boathouse (1369 N. Sacramento is in West Town, as is the whole park between Sacramento and
Kedzie there) and Lincoln Park (Cannon Dr. from Fullerton to Diversey is all in Lincoln Park); it writes Rowan Park's Avenue L as "AVE L". Replies: .claude/evidence/chicago-trees-2026-12-26/geocoded.json.
"""
from __future__ import annotations

import json
from pathlib import Path

from scrapers.area_lookup import area_at
from scrapers.chicago_warming_centers import GEOCODER_URL, TOWN, exact_match
from scrapers.polite_fetch import PoliteFetcher, Refused

ROOT = Path(__file__).resolve().parent.parent
DATA = ROOT / "site" / "src" / "data" / "tree-recycling" / "chicago_il.json"
OUT = ROOT / ".claude" / "evidence" / "chicago-trees-2026-12-26" / "geocoded.json"


def main() -> None:
    fetcher = PoliteFetcher("evidence", TOWN)
    out = []
    for site in json.loads(DATA.read_text(encoding="utf-8"))["sites"]:
        got = fetcher.get(GEOCODER_URL, params={"street": site["address"], "city": "Chicago", "state": "IL", "benchmark": "Public_AR_Current", "format": "json"})
        matches = [] if isinstance(got, Refused) or got.status != 200 else json.loads(got.body).get("result", {}).get("addressMatches", [])
        hits = [{"matched": m["matchedAddress"], "lat": m["coordinates"]["y"], "lon": m["coordinates"]["x"], "exact": exact_match(site["address"], m["matchedAddress"]),
                 "area": (area_at(m["coordinates"]["y"], m["coordinates"]["x"], TOWN) or {}).get("slug")} for m in matches]
        out.append({"name": site["name"], "address": site["address"], "hits": hits})
        print(site["name"], "|", site["address"], "|", site.get("area"), "|", [(h["matched"], h["exact"], h["area"]) for h in hits] or getattr(got, "reason", "no match"))
    OUT.write_text(json.dumps(out, ensure_ascii=False, indent=1), encoding="utf-8", newline="\n")


if __name__ == "__main__":
    main()
