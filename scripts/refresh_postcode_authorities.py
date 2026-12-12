"""UK postcode -> local authority cache for the in-town rule (multi-authority A4, owner 2026-12-12).

Reads every UK town's places postcodes (read-only), looks up the ones NOT already in the cache at postcodes.io's bulk endpoint
(POST /postcodes, at most 100 per request, through PoliteFetcher: ViewMediaBot UA, robots.txt, ledger) and writes the local
authority of each (result.codes.admin_district = GSS code, result.admin_district = name) to
site/src/data/postcodes/authorities.json. A postcode postcodes.io does not know (terminated or mistyped) is cached as gss null with
the day it was checked, so it is not asked again on every run; --recheck-unknown asks those again.

    python -m scripts.refresh_postcode_authorities            # look up the new postcodes, write the cache
    python -m scripts.refresh_postcode_authorities --dry-run  # print what would be looked up, no request
    python -m scripts.refresh_postcode_authorities --postcode "G1 3AH" --postcode "G40 1HB"   # extra postcodes (e.g. a Ticketmaster venue)

The data is ONS-derived (postcodes.io: OS / Royal Mail / ONS); the attribution is on /how-we-gather-this/ (gb towns).
The site reads the cache at build time (site/src/lib/in-town.ts); a postcode missing from it gives no geography signal, and the
address town alone decides (the same as before A4).
"""
from __future__ import annotations

import argparse
import json
import re
import sys
from datetime import date
from pathlib import Path

REPO = Path(__file__).resolve().parent.parent
CACHE = REPO / "site" / "src" / "data" / "postcodes" / "authorities.json"
BULK_URL = "https://api.postcodes.io/postcodes"
BATCH = 100
UK_POSTCODE = re.compile(r"\b([A-Z]{1,2}\d[A-Z\d]?)\s*(\d[A-Z]{2})\b")
SOURCE_NOTE = ("postcodes.io bulk lookup (codes.admin_district). Contains OS data (c) Crown copyright and database right; "
               "Royal Mail data (c) Royal Mail copyright and database right; source: Office for National Statistics. "
               "Written by scripts/refresh_postcode_authorities.py; edit by re-running it, not by hand.")


def normalize(text: str | None) -> str | None:
    """'g403ar' / 'G40 3AR' / '...Glasgow G40 3AR' -> 'G40 3AR'; None when the text holds no UK postcode."""
    m = UK_POSTCODE.search((text or "").upper())
    return f"{m.group(1)} {m.group(2)}" if m else None


def uk_towns() -> list[str]:
    out = []
    for p in sorted((REPO / "configs").glob("*.json")):
        cfg = json.loads(p.read_text(encoding="utf-8"))
        if cfg.get("country") == "gb":
            out.append(cfg["town_id"])
    return out


def place_postcodes(cur, towns: list[str]) -> set[str]:
    cur.execute("select postal_code, address from places where town_id = any(%s)", (towns,))
    found = set()
    for postal_code, address in cur.fetchall():
        pc = normalize(postal_code) or normalize(address)
        if pc:
            found.add(pc)
    return found


def load_cache(path: Path = CACHE) -> dict:
    if path.exists():
        return json.loads(path.read_text(encoding="utf-8"))
    return {"_source": SOURCE_NOTE, "postcodes": {}}


def to_lookup(wanted: set[str], cache: dict, recheck_unknown: bool = False) -> list[str]:
    have = cache["postcodes"]
    return sorted(pc for pc in wanted if pc not in have or (recheck_unknown and have[pc].get("gss") is None))


def parse_bulk(body: bytes, today: str) -> dict[str, dict]:
    """postcodes.io bulk answer -> {postcode: {gss, name, checked}} keyed by the QUERY as sent."""
    data = json.loads(body)
    if data.get("status") != 200:
        raise RuntimeError(f"postcodes.io bulk answered status {data.get('status')}")
    out = {}
    for row in data.get("result") or []:
        res = row.get("result")
        query = normalize(row.get("query")) or row.get("query")
        if res:
            out[query] = {"gss": (res.get("codes") or {}).get("admin_district"), "name": res.get("admin_district"), "checked": today}
        else:
            out[query] = {"gss": None, "name": None, "checked": today}
    return out


def lookup(postcodes: list[str], fetcher, today: str) -> dict[str, dict]:
    from scrapers.polite_fetch import Refused
    out: dict[str, dict] = {}
    for i in range(0, len(postcodes), BATCH):
        chunk = postcodes[i:i + BATCH]
        got = fetcher.post(BULK_URL, {"postcodes": chunk})
        if isinstance(got, Refused):
            raise RuntimeError(f"postcodes.io refused: {got.reason}")
        if got.status != 200:
            raise RuntimeError(f"postcodes.io answered {got.status}")
        out.update(parse_bulk(got.body, today))
    return out


def write_cache(cache: dict, path: Path = CACHE) -> None:
    cache["_source"] = SOURCE_NOTE
    cache["postcodes"] = dict(sorted(cache["postcodes"].items()))
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(cache, indent=1, ensure_ascii=False) + "\n", encoding="utf-8", newline="\n")


def main(argv: list[str]) -> int:
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--dry-run", action="store_true")
    ap.add_argument("--recheck-unknown", action="store_true")
    ap.add_argument("--postcode", action="append", default=[], help="an extra postcode to cache (repeatable)")
    ap.add_argument("--no-db", action="store_true", help="only the --postcode values, no places read")
    args = ap.parse_args(argv)

    wanted = {pc for pc in (normalize(p) for p in args.postcode) if pc}
    if not args.no_db:
        from db.db import get_conn
        with get_conn() as conn:
            wanted |= place_postcodes(conn.cursor(), uk_towns())
    cache = load_cache()
    todo = to_lookup(wanted, cache, args.recheck_unknown)
    print(f"postcodes: {len(wanted)} wanted, {len(wanted) - len(todo)} cached, {len(todo)} to look up")
    if args.dry_run or not todo:
        for pc in todo:
            print(f"  would look up {pc}")
        return 0
    from scrapers.polite_fetch import PoliteFetcher
    found = lookup(todo, PoliteFetcher("register", uk_towns()[0] if uk_towns() else None), date.today().isoformat())
    cache["postcodes"].update(found)
    write_cache(cache)
    unknown = sorted(pc for pc, v in found.items() if v["gss"] is None)
    print(f"looked up {len(found)}; unknown to postcodes.io: {', '.join(unknown) or 'none'}")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
