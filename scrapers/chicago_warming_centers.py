"""Chicago's warming centers from the City Data Portal (owner 25 Dec 2026, .claude/specs/chicago-warming-centers-25dec.md).

Resident question: "It is freezing: where can I get warm, when is it open, and whom do I call?" -> /warming-centers/.

Dataset h243-v2q5 "Warming Centers" (City of Chicago, "updated as needed"), same portal Terms of Use as the CPL and park sources. Two requests
through PoliteFetcher: the rows, and the metadata for the day the city last changed them (rowsUpdatedAt, shown on the page). The rows are
stored as received; what they mean (week hours, closed dates, spelling) is worked out by site/src/lib/warming-centers.ts, with tests.

The last good list is never replaced by a bad read (owner): no answer, under MIN_ROWS rows, no Community Service Center or no date = the stored
row stays, one alert goes out (alert_state: new, daily reminder, resolved) and the step still ends 0: a red step would hold back the whole
site's deploy (chicago-deploy runs only after a green chicago-scrape).

Area = the community area of the row's ADDRESS, never of the dataset's map point (Russell Square Park carries Rowan Park's point). The areas of
the 25 Dec list are in scrapers/data/chicago_warming_areas.json (US Census address geocoder; where it finds no exact match, the same park or
library in our own places). An address that is not there is asked once at the Census and kept with the row. Only a match with the same house
number, direction and street counts: the Census turns "2200 N Oakley" into "2200 S Oakley". No exact match = no area, never a guess.

    python -m scrapers.chicago_warming_centers [--out F]     # dry run: read and report, F gets what would be stored (for a local build)
    python -m scrapers.chicago_warming_centers --apply       # write the town's one row (chicago-scrape.yml, twice a day)
"""
from __future__ import annotations

import json
import re
import sys
from collections import Counter
from datetime import datetime, timezone
from pathlib import Path

from scrapers.area_lookup import area_at

TOWN = "chicago_il"
ROWS_URL = "https://data.cityofchicago.org/resource/h243-v2q5.json"
META_URL = "https://data.cityofchicago.org/api/views/h243-v2q5.json"
GEOCODER_URL = "https://geocoding.geo.census.gov/geocoder/locations/address"
AREAS_FILE = Path(__file__).resolve().parent / "data" / "chicago_warming_areas.json"
FIELDS = ("site_type", "site_name", "hours_of_operation", "address", "zip", "phone")
CENTER = "Community Service Center"
MIN_ROWS = 200  # owner 25 Dec 2026 (291 rows that day)
ROW_LIMIT = 2000
MAX_LOOKUPS = 25  # new addresses per run; the rest wait for the next one
ALERT_KEY = f"warming-centers|{TOWN}"


class BadRead(RuntimeError):
    pass


def check(rows, updated) -> None:
    """Raises BadRead for a list that must not replace the stored one."""
    if not isinstance(rows, list) or not all(isinstance(r, dict) for r in rows):
        raise BadRead("the reply is not a list of rows")
    if len(rows) < MIN_ROWS:
        raise BadRead(f"{len(rows)} rows, at least {MIN_ROWS} expected")
    if len(rows) >= ROW_LIMIT:
        raise BadRead(f"{len(rows)} rows = the limit, the reply may be cut")
    if not any(r.get("site_type") == CENTER for r in rows):
        raise BadRead(f"no {CENTER} in the list")
    if any(not r.get("site_type") or not r.get("site_name") or not r.get("address") for r in rows):
        raise BadRead("a row without type, name or address")
    if not isinstance(updated, int) or updated <= 0:
        raise BadRead("no rowsUpdatedAt in the metadata")


def _json(got, url: str):
    from scrapers.polite_fetch import Refused
    if isinstance(got, Refused):
        raise BadRead(f"{url}: refused ({got.reason})")
    if got.status != 200:
        raise BadRead(f"{url} answered {got.status}")
    try:
        return json.loads(got.body)
    except ValueError as exc:
        raise BadRead(f"{url}: not JSON") from exc


def read(fetcher) -> tuple[list[dict], datetime]:
    rows = _json(fetcher.get(ROWS_URL, params={"$limit": str(ROW_LIMIT)}), ROWS_URL)
    meta = _json(fetcher.get(META_URL), META_URL)
    updated = meta.get("rowsUpdatedAt") if isinstance(meta, dict) else None
    check(rows, updated)
    return [{k: r[k] for k in FIELDS if r.get(k)} for r in rows], datetime.fromtimestamp(updated, timezone.utc)


def address_key(address: str) -> str:
    return re.sub(r"\s+", " ", address).strip().upper()


_ADDRESS = re.compile(r"^(\d+)(?:-\w+)?\s+(N|S|E|W|NORTH|SOUTH|EAST|WEST)\b\.?\s+(\w+)", re.I)


def exact_match(address: str, matched: str) -> bool:
    """The same house number, direction and first street word ("4100 North Long" and "4100 N LONG AVE, CHICAGO, IL, 60641")."""
    a, b = _ADDRESS.match(address.strip()), _ADDRESS.match(matched.strip())
    return bool(a and b) and (a[1], a[2][0].upper(), a[3].upper()) == (b[1], b[2][0].upper(), b[3].upper())


def lookup(fetcher, address: str) -> str | None:
    """The area slug of an address the areas file does not have, or None."""
    from scrapers.polite_fetch import Refused
    got = fetcher.get(GEOCODER_URL, params={"street": address, "city": "Chicago", "state": "IL", "benchmark": "Public_AR_Current", "format": "json"})
    if isinstance(got, Refused) or got.status != 200:
        return None
    try:
        hits = [m for m in json.loads(got.body)["result"]["addressMatches"] if exact_match(address, m["matchedAddress"])]
    except (ValueError, KeyError, TypeError):
        return None
    areas = {(area_at(m["coordinates"]["y"], m["coordinates"]["x"], TOWN) or {}).get("slug") for m in hits}
    return areas.pop() if len(areas) == 1 else None


def with_areas(rows: list[dict], known: dict[str, str | None], find) -> list[dict]:
    """Each row with "area" (a slug or None). `known`: address key -> slug or None (asked before, no answer); `find`: address -> slug or None."""
    known, asked = dict(known), 0
    out = []
    for r in rows:
        key = address_key(r["address"])
        if key not in known:
            if asked >= MAX_LOOKUPS:
                out.append(dict(r))  # no "area" key: asked for on a later run
                continue
            asked += 1
            known[key] = find(r["address"])
        out.append({**r, "area": known[key]})
    return out


def known_areas(stored: list[dict] | None) -> dict[str, str | None]:
    seed = json.loads(AREAS_FILE.read_text(encoding="utf-8"))["areas"]
    return {**{address_key(r["address"]): r["area"] for r in stored or [] if "area" in r}, **seed}


def report(rows: list[dict], updated: datetime) -> str:
    kinds = Counter(r["site_type"] for r in rows)
    none = [f"{r['site_name']} ({r['address']})" for r in rows if not r.get("area")]
    return (f"warming centers: {len(rows)} rows, changed by the city {updated.date()}; " + ", ".join(f"{k} {n}" for k, n in kinds.most_common())
            + f"\nno area: {none or 'none'}")


def alert(conn, problem: str | None) -> None:
    from scrapers.alert_state import reconcile
    from scrapers.alerts import send_alert
    title = f"[{TOWN}] warming centers not updated"
    active = {ALERT_KEY: f"{TOWN}: the city's warming center list could not be read, the page keeps the last good one. {problem}"} if problem else {}
    if (conn is None or reconcile(conn, ALERT_KEY, active, title=title, priority="high") is None) and active:
        send_alert(active[ALERT_KEY], title=title, priority="high")


def main(argv: list[str]) -> int:
    from scrapers.polite_fetch import PoliteFetcher
    apply = "--apply" in argv
    fetcher = PoliteFetcher("register" if apply else "dryrun", TOWN)
    if not apply:
        rows, updated = read(fetcher)
        rows = with_areas(rows, known_areas(None), lambda a: lookup(fetcher, a))
        print(report(rows, updated))
        if "--out" in argv:
            doc = {"source_updated_at": updated.isoformat(), "fetched_at": datetime.now(timezone.utc).isoformat(), "rows": rows}
            Path(argv[argv.index("--out") + 1]).write_text(json.dumps(doc, ensure_ascii=False), encoding="utf-8")
        return 0
    from db.db import get_conn  # reads --prod from sys.argv (the write guard)
    with get_conn() as conn:
        try:
            rows, updated = read(fetcher)
        except BadRead as exc:
            print(f"::warning title=Warming centers not updated::{exc}; the last good list stays")
            alert(conn, str(exc))
            return 0
        stored = conn.execute("SELECT rows FROM warming_centers WHERE town_id = %s", (TOWN,)).fetchone()
        rows = with_areas(rows, known_areas(stored[0] if stored else None), lambda a: lookup(fetcher, a))
        print(report(rows, updated))
        conn.execute("INSERT INTO warming_centers (town_id, source_updated_at, fetched_at, rows) VALUES (%s, %s, now(), %s) "
                     "ON CONFLICT (town_id) DO UPDATE SET source_updated_at = EXCLUDED.source_updated_at, fetched_at = EXCLUDED.fetched_at, "
                     "rows = EXCLUDED.rows", (TOWN, updated, json.dumps(rows, ensure_ascii=False)))
        conn.commit()
        alert(conn, None)
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
