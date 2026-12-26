"""Chicago's late-hour liquor licenses from the City Data Portal (owner 26 Dec 2026) -> /open-late/, "4 AM bars".

Resident question: "It is past 2 AM: which bars may still be open near me?"

Dataset uupf-x98q "Business Licenses - Current Active", license_description 'Late Hour' ("Sale of Liquor Until 4am, Monday - Saturday and 5am on
Sunday"). Two requests through PoliteFetcher: the rows, and the metadata for the day the city last changed them. A license says how late a place
MAY be open, never that it is: the page takes hours from OpenStreetMap only.

The place behind a license is matched BY HAND in scrapers/data/chicago_late_hour_places.json (license number -> OpenStreetMap ids), never by a
rule: a license carries the owner's old name, and the same address can hold another bar. A license that has no row there, or whose
OpenStreetMap place now has another name, is not shown and one alert goes out.

As for the warming centers (chicago_warming_centers.py): the last good list is never replaced by a bad read, one alert goes out and the step
still ends 0. A license is read once a week (--force ignores that); the page itself drops a license on the day it ends.

    python -m scrapers.chicago_late_hours [--out F]           # dry run: read and report, F gets what would be stored (for a local build)
    python -m scrapers.chicago_late_hours --apply [--force]   # write the town's one row (osm-open-late.yml, after the OpenStreetMap read)
"""
from __future__ import annotations

import json
import re
import sys
from datetime import date, datetime, timedelta, timezone
from pathlib import Path

TOWN = "chicago_il"
ROWS_URL = "https://data.cityofchicago.org/resource/uupf-x98q.json"
META_URL = "https://data.cityofchicago.org/api/views/uupf-x98q.json"
KIND = "Late Hour"
PLACES_FILE = Path(__file__).resolve().parent / "data" / "chicago_late_hour_places.json"
MIN_ROWS = 80  # 116 on 26 Dec 2026
ROW_LIMIT = 1000
MIN_DAYS_BETWEEN_READS = 6
READ_KEY = f"late-hour-read|{TOWN}"
MATCH_KEY = f"late-hour-match|{TOWN}|"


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
    if any(r.get("license_description") != KIND for r in rows):
        raise BadRead(f"a row that is not '{KIND}'")
    if any(not r.get(k) for r in rows for k in ("license_number", "doing_business_as_name", "address", "license_start_date", "expiration_date")):
        raise BadRead("a row without number, name, address or dates")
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
    rows = _json(fetcher.get(ROWS_URL, params={"license_description": KIND, "$limit": str(ROW_LIMIT)}), ROWS_URL)
    meta = _json(fetcher.get(META_URL), META_URL)
    updated = meta.get("rowsUpdatedAt") if isinstance(meta, dict) else None
    check(rows, updated)
    return rows, datetime.fromtimestamp(updated, timezone.utc)


def matched(rows: list[dict], places: dict[str, dict]) -> list[dict]:
    """What is stored: every license with its dates and, when it is in the places file, its OpenStreetMap places and why it is left out."""
    out = []
    for r in rows:
        place = places.get(r["license_number"])
        out.append({"number": r["license_number"], "name": r["doing_business_as_name"], "address": r["address"].strip(),
                    "start": r["license_start_date"][:10], "end": r["expiration_date"][:10],
                    **({"osm": place["osm"], "leave_out": place.get("leave_out")} if place else {})})
    return out


def norm(name: str) -> str:
    return re.sub(r"[^a-z0-9]+", " ", name.lower().replace("’", "").replace("'", "")).strip()


def to_look_at(rows: list[dict], osm_names: dict[str, str] | None, today: date) -> dict[str, str]:
    """alert key -> one line per license that has not ended and has no reviewed match, or whose OpenStreetMap place is gone or renamed since the review.
    `osm_names`: id -> name in the stored snapshot; None when there is none (then only the first kind is reported)."""
    out = {}
    for r in rows:
        if r["end"] < today.isoformat():
            continue
        where = f"{r['name']}, {r['address']} (license {r['number']})"
        if "osm" not in r:
            out[MATCH_KEY + r["number"]] = f"{TOWN}: new late-hour license, not on /open-late/ until matched: {where}"
        elif not r["leave_out"] and osm_names is not None:
            off = [f"{p['id']} {p['name']} is now {osm_names.get(p['id']) or 'gone'}" for p in r["osm"] if norm(osm_names.get(p["id"], "")) != norm(p["name"])]
            if off:
                out[MATCH_KEY + r["number"]] = f"{TOWN}: {where}: in OpenStreetMap {'; '.join(off)}, not on /open-late/ until checked"
    return out


def report(rows: list[dict], updated: datetime, look: dict[str, str]) -> str:
    shown = sum("osm" in r and not r["leave_out"] for r in rows)
    return f"late-hour licenses: {len(rows)} rows, changed by the city {updated.date()}; {shown} on the page\nto look at: {list(look.values()) or 'none'}"


def alert(conn, scope: str, active: dict[str, str], title: str) -> None:
    from scrapers.alert_state import reconcile
    from scrapers.alerts import send_alert
    if reconcile(conn, scope, active, title=title, priority="high" if scope == READ_KEY else "default") is None and active:
        send_alert("\n".join(active.values()), title=title)


def places() -> dict[str, dict]:
    return json.loads(PLACES_FILE.read_text(encoding="utf-8"))["licenses"]


def due(fetched: datetime | None, now: datetime, force: bool) -> bool:
    return force or fetched is None or now - fetched >= timedelta(days=MIN_DAYS_BETWEEN_READS)


def main(argv: list[str]) -> int:
    from scrapers.polite_fetch import PoliteFetcher
    apply, now = "--apply" in argv, datetime.now(timezone.utc)
    fetcher = PoliteFetcher("register" if apply else "dryrun", TOWN)
    if not apply:
        raw, updated = read(fetcher)
        rows = matched(raw, places())
        print(report(rows, updated, to_look_at(rows, None, now.date())))
        if "--out" in argv:
            doc = {"source_updated_at": updated.isoformat(), "fetched_at": now.isoformat(), "rows": rows}
            Path(argv[argv.index("--out") + 1]).write_text(json.dumps(doc, ensure_ascii=False), encoding="utf-8")
        return 0
    from db.db import get_conn  # reads --prod from sys.argv (the write guard)
    with get_conn() as conn:
        stored = conn.execute("SELECT fetched_at FROM late_hour_licenses WHERE town_id = %s", (TOWN,)).fetchone()
        if not due(stored[0] if stored else None, now, "--force" in argv):
            print(f"late-hour licenses: read {stored[0]:%Y-%m-%d}, younger than {MIN_DAYS_BETWEEN_READS} days")
            return 0
        try:
            raw, updated = read(fetcher)
        except BadRead as exc:
            print(f"::warning title=Late-hour licenses not updated::{exc}; the last good list stays")
            alert(conn, READ_KEY, {READ_KEY: f"{TOWN}: the city's late-hour licenses could not be read, /open-late/ keeps the last good list. {exc}"},
                  f"[{TOWN}] late-hour licenses not updated")
            return 0
        rows = matched(raw, places())
        snap = conn.execute("SELECT elements FROM osm_places WHERE town_id = %s", (TOWN,)).fetchone()
        names = {f"{e['type']}/{e['id']}": e["tags"]["name"] for e in snap[0]} if snap else None
        look = to_look_at(rows, names, now.date())
        print(report(rows, updated, look))
        conn.execute("INSERT INTO late_hour_licenses (town_id, source_updated_at, fetched_at, rows) VALUES (%s, %s, now(), %s) "
                     "ON CONFLICT (town_id) DO UPDATE SET source_updated_at = EXCLUDED.source_updated_at, fetched_at = EXCLUDED.fetched_at, "
                     "rows = EXCLUDED.rows", (TOWN, updated, json.dumps(rows, ensure_ascii=False)))
        conn.commit()
        alert(conn, READ_KEY, {}, f"[{TOWN}] late-hour licenses not updated")
        alert(conn, MATCH_KEY, look, f"[{TOWN}] late-hour licenses to look at")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
