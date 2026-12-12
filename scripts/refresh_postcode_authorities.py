"""UK postcode -> local authority + centroid cache for the in-town rule (multi-authority A4, owner 2026-12-12) and the Ticketmaster
venue sanity filter (site/src/lib/ticketmaster.ts dropMisplacedVenues(), owner 2026-12-12).

Looks up the postcodes NOT already in the cache at postcodes.io's bulk endpoint (POST /postcodes, at most 100 per request, through
PoliteFetcher: ViewMediaBot UA, robots.txt, ledger) and keeps, per postcode, the local authority (result.codes.admin_district = GSS
code, result.admin_district = name) and the centroid (result.latitude/longitude). A postcode postcodes.io does not know (terminated
or mistyped) is cached as gss null with the day it was checked, so it is not asked again on every run; it is asked again once that
day is more than 90 days back (RECHECK_UNKNOWN_DAYS), and --recheck-unknown asks every miss now. Every postcode is normalised ('G51
1QH': upper case, one space between outward and inward code) before any read or write (owner 2026-12-12). A cached postcode with an authority but no centroid (cached before the centroid was kept) is asked again once.

Where the postcodes come from: every UK town's places rows (read-only), --postcode values, and --from-file (one postcode per line:
the Ticketmaster venue postcodes a build found missing from the cache, POSTCODES_WANTED_FILE in site/src/lib/ticketmaster.ts).

Two stores:
  json (default, a local run): site/src/data/postcodes/authorities.json, the committed seed.
  db   (CI, owner 2026-12-12 "automatic, in the site's scrape workflow"): the postcode_lookups table (db/migrations/082). The cache is
       the committed JSON merged with the table; new lookups go to the table, and the merged cache is written to the WORKSPACE copy of
       authorities.json for the build that follows (never committed: CI writes data to the database, not to git). Any failure (no
       database, no table yet, postcodes.io down) is a ::warning:: and exit 0: a failed or missing lookup never fails a build, the
       address decides as before.

    python -m scripts.refresh_postcode_authorities            # look up the new postcodes, write the committed JSON
    python -m scripts.refresh_postcode_authorities --dry-run  # print what would be looked up, no request
    python -m scripts.refresh_postcode_authorities --postcode "G1 3AH" --no-places      # one extra postcode
    python -m scripts.refresh_postcode_authorities --store db                            # CI, before the build
    python -m scripts.refresh_postcode_authorities --store db --no-lookup                # glasgow-deploy: merge only
    python -m scripts.refresh_postcode_authorities --store db --no-places --from-file "$RUNNER_TEMP/postcodes-wanted.txt"  # CI, after

The data is ONS-derived (postcodes.io: OS / Royal Mail / ONS); the attribution is on /how-we-gather-this/ (gb towns).
The site reads the cache at build time (site/src/lib/place-locality.ts); a postcode missing from it gives no geography signal, and
the address town alone decides (the same as before A4).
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
RECHECK_UNKNOWN_DAYS = 90  # owner 2026-12-12: a postcodes.io miss (gss NULL) is asked again after 90 days
UK_POSTCODE = re.compile(r"\b([A-Z]{1,2}\d[A-Z\d]?)\s*(\d[A-Z]{2})\b")
SOURCE_NOTE = ("postcodes.io bulk lookup (codes.admin_district, latitude, longitude). Contains OS data (c) Crown copyright and "
               "database right; Royal Mail data (c) Royal Mail copyright and database right; source: Office for National Statistics. "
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


def file_postcodes(path: Path | None) -> set[str]:
    """The postcodes in a POSTCODES_WANTED_FILE; an absent file (no build ran, no Ticketmaster venue missing) is no postcodes."""
    if path is None or not path.exists():
        return set()
    return {pc for pc in (normalize(line) for line in path.read_text(encoding="utf-8").splitlines()) if pc}


def normalized_entries(entries: dict[str, dict]) -> dict[str, dict]:
    """Every cache key in the one form ('G51 1QH'); a key that holds no UK postcode is dropped (owner 2026-12-12: normalise before
    every read and write)."""
    out = {}
    for key, v in entries.items():
        pc = normalize(key)
        if pc:
            out[pc] = v
    return out


def load_cache(path: Path = CACHE) -> dict:
    if path.exists():
        cache = json.loads(path.read_text(encoding="utf-8"))
        cache["postcodes"] = normalized_entries(cache.get("postcodes") or {})
        return cache
    return {"_source": SOURCE_NOTE, "postcodes": {}}


def unknown_is_stale(checked: str | None, today: date, days: int = RECHECK_UNKNOWN_DAYS) -> bool:
    """A postcodes.io miss is asked again once it is older than `days` (owner 2026-12-12: 90): a new-build postcode may have been
    added to the ONS data since. No date at all counts as stale."""
    if not checked:
        return True
    return (today - date.fromisoformat(checked)).days > days


def to_lookup(wanted: set[str], cache: dict, recheck_unknown: bool = False, today: date | None = None) -> list[str]:
    have = cache["postcodes"]
    today = today or date.today()

    def needed(pc: str) -> bool:
        hit = have.get(pc)
        if hit is None:
            return True
        if hit.get("gss") is None:
            return recheck_unknown or unknown_is_stale(hit.get("checked"), today)
        return hit.get("lat") is None  # cached before the centroid was kept
    return sorted(pc for pc in {normalize(w) for w in wanted} - {None} if needed(pc))


def parse_bulk(body: bytes, today: str) -> dict[str, dict]:
    """postcodes.io bulk answer -> {postcode: {gss, name, lat, lon, checked}} keyed by the QUERY as sent."""
    data = json.loads(body)
    if data.get("status") != 200:
        raise RuntimeError(f"postcodes.io bulk answered status {data.get('status')}")
    out = {}
    for row in data.get("result") or []:
        res = row.get("result")
        query = normalize(row.get("query"))
        if not query:  # never store a key that is not a postcode
            continue
        if res:
            out[query] = {"gss": (res.get("codes") or {}).get("admin_district"), "name": res.get("admin_district"),
                          "lat": res.get("latitude"), "lon": res.get("longitude"), "checked": today}
        else:
            out[query] = {"gss": None, "name": None, "lat": None, "lon": None, "checked": today}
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
    cache["postcodes"] = dict(sorted(normalized_entries(cache["postcodes"]).items()))
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(cache, indent=1, ensure_ascii=False) + "\n", encoding="utf-8", newline="\n")


# --- the postcode_lookups table (db/migrations/082_postcode_lookups.sql) ---

def _num(v) -> float | None:
    return None if v is None else float(v)


def db_rows(cur) -> dict[str, dict]:
    cur.execute("select postcode, gss, name, lat, lon, checked from postcode_lookups")
    return normalized_entries({pc: {"gss": gss, "name": name, "lat": _num(lat), "lon": _num(lon), "checked": checked.isoformat()}
                               for pc, gss, name, lat, lon, checked in cur.fetchall()})


UPSERT = """
insert into postcode_lookups (postcode, gss, name, lat, lon, checked) values (%s, %s, %s, %s, %s, %s)
on conflict (postcode) do update set gss = excluded.gss, name = excluded.name, lat = excluded.lat, lon = excluded.lon,
    checked = excluded.checked
"""


def db_upsert(cur, found: dict[str, dict]) -> None:
    for pc, v in sorted(normalized_entries(found).items()):
        cur.execute(UPSERT, (pc, v["gss"], v["name"], v["lat"], v["lon"], v["checked"]))


def warn(msg: str) -> None:
    print(f"::warning::[postcodes] {msg} -- the build goes on; a postcode missing from the cache leaves the address to decide.")


def run_db(args, extra: set[str], fetcher_factory=None, get_conn=None, cache_path: Path = CACHE) -> int:
    """CI: merge the table into the cache, look up what is missing, store it, write the workspace JSON. Never raises, always 0."""
    if get_conn is None:
        from db.db import get_conn
    cache = load_cache(cache_path)
    wanted = set(extra)
    table_ok = True
    try:
        with get_conn() as conn:
            cur = conn.cursor()
            cache["postcodes"].update(db_rows(cur))
            if not args.no_places:
                wanted |= place_postcodes(cur, uk_towns())
    except Exception as exc:  # no DATABASE_URL, no table yet (082 not applied), network
        table_ok = False
        warn(f"could not read postcode_lookups/places ({type(exc).__name__}: {str(exc)[:200]})")
    todo = to_lookup(wanted, cache, args.recheck_unknown)
    print(f"postcodes: {len(wanted)} wanted, {len(wanted) - len(todo)} cached, {len(todo)} to look up (store: db)")
    if todo and not (args.dry_run or args.no_lookup):
        try:
            if fetcher_factory is None:
                from scrapers.polite_fetch import PoliteFetcher
                towns = uk_towns()
                fetcher_factory = lambda: PoliteFetcher("register", towns[0] if towns else None)  # noqa: E731
            found = lookup(todo, fetcher_factory(), date.today().isoformat())
            cache["postcodes"].update(found)
            unknown = sorted(pc for pc, v in found.items() if v["gss"] is None)
            print(f"looked up {len(found)}; unknown to postcodes.io: {', '.join(unknown) or 'none'}")
            if table_ok:
                with get_conn() as conn:
                    db_upsert(conn.cursor(), found)
                print(f"stored {len(found)} in postcode_lookups")
        except Exception as exc:
            warn(f"lookup/store failed ({type(exc).__name__}: {str(exc)[:200]})")
    try:
        write_cache(cache, cache_path)
    except Exception as exc:
        warn(f"could not write {cache_path.name} ({type(exc).__name__})")
    return 0


def main(argv: list[str]) -> int:
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--dry-run", action="store_true")
    ap.add_argument("--recheck-unknown", action="store_true")
    ap.add_argument("--postcode", action="append", default=[], help="an extra postcode to cache (repeatable)")
    ap.add_argument("--from-file", type=Path, help="a file of postcodes, one per line (POSTCODES_WANTED_FILE)")
    ap.add_argument("--no-places", "--no-db", dest="no_places", action="store_true", help="do not read the places postcodes")
    ap.add_argument("--store", choices=("json", "db"), default="json")
    ap.add_argument("--no-lookup", action="store_true",
                    help="--store db only: merge the table into the workspace JSON, ask postcodes.io nothing (glasgow-deploy)")
    args = ap.parse_args(argv)

    extra = {pc for pc in (normalize(p) for p in args.postcode) if pc} | file_postcodes(args.from_file)
    if args.store == "db":
        return run_db(args, extra)

    wanted = set(extra)
    if not args.no_places:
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
