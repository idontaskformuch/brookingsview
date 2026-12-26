"""Weekly OpenStreetMap snapshot for the evening layer's "Open late" block (/tonight).

For every town whose configs/<town>.json has `open_late: {radius_km}`, ask Overpass once for named pubs, bars, nightclubs,
restaurants and cafes that carry `opening_hours`, and store the slimmed result in osm_places (one row per town, replaced). The site build reads
that row and never calls Overpass itself (owner 2026-10-29); a missing row or one older than 14 days gives no Open late block.

Overpass usage policy: identifiable User-Agent (ViewMediaBot, scrapers/user_agent.py), at most one run per town per week (a town whose
snapshot is younger than MIN_DAYS_BETWEEN_RUNS is skipped unless --force), towns one after another with a pause, a 25 s server timeout,
and a backoff when a mirror answers 429/5xx. Every request goes through scrapers/polite_fetch.py (fetch()). Data (c) OpenStreetMap contributors, ODbL: the page credits it.
A town that fails (both mirrors, ATTEMPTS each) gets one same-day retry: the cron dispatcher starts the workflow again at 12:00 UTC on
the same Monday/Thursday (cron-dispatcher/src/schedule.ts OSM_RETRY_UTC_HOUR, owner 2026-12-18); this guard skips the towns 11:00
refreshed, so only a failed town is asked again.

Every website in the answer is read (scrapers/link_check.py, owner 26 Dec 2026): only a link that leads to the place's own page is stored, a new one
only after it has passed, and one message goes out when a link that was shown is removed. Each stored place carries `link_checked`.

    python -m scripts.refresh_osm_places            # dry run: fetch and report, write nothing
    python -m scripts.refresh_osm_places --apply    # write (what the osm-open-late workflow runs)
    python -m scripts.refresh_osm_places --town glasgow --out snapshot.json     # one Overpass call, result to a file, DB untouched
    python -m scripts.refresh_osm_places --town glasgow --from-file snapshot.json --apply   # write that file, no second Overpass call

Every place carries its coordinates (`lat`, `lon`: a node's own, or the `center` of a way or relation), which the evening layer's
"Make a night of it" needs to work out a walk; a place Overpass gives none for has no `lat`/`lon` and is never paired.
"""
from __future__ import annotations

import argparse
import json
import time
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any
from urllib.parse import urlparse

from psycopg.types.json import Jsonb

from db.db import get_conn
from scrapers.link_check import settle
from scrapers.polite_fetch import PoliteFetcher, Refused

CONFIG_DIR = Path(__file__).resolve().parent.parent / "configs"
OVERPASS_ENDPOINTS = ["https://overpass-api.de/api/interpreter", "https://overpass.kumi.systems/api/interpreter"]
MIN_DAYS_BETWEEN_RUNS = 6
PAUSE_BETWEEN_TOWNS_S = 10
ATTEMPTS = 3
TIMEOUT_S = 60  # as before b224e5b3; PoliteFetcher's 25 s is no more than the query's own [timeout:25] (owner 2026-12-22)
KEEP_TAGS = ("name", "amenity", "opening_hours", "website", "contact:website", "check_date", "addr:housenumber", "addr:street")
CITY_MAX_BYTES = 6_000_000  # a whole city's answer (Chicago, 26 Dec 2026: 1.1 MB, PoliteFetcher's usual cap is 1.5)
KEEP_SHARE = 0.5  # an answer with fewer places than this share of the stored ones is a bad read


def named_places(places_file: str | None) -> list[str]:
    """OpenStreetMap ids asked for by id, opening hours or not: the reviewed places of a city's late-hour licenses (open_late.licensed_places in the
    town's config, a file as scrapers/data/chicago_late_hour_places.json)."""
    if not places_file:
        return []
    licenses = json.loads((CONFIG_DIR.parent / places_file).read_text(encoding="utf-8"))["licenses"]
    return sorted({p["id"] for lic in licenses.values() if not lic.get("leave_out") for p in lic["osm"]})


def city_query(bbox: list[float], ids: list[str]) -> str:
    by_type = {t: ",".join(i.split("/")[1] for i in ids if i.startswith(t + "/")) for t in ("node", "way", "relation")}
    named = "".join(f"{t}(id:{v});" for t, v in by_type.items() if v)
    return (
        f'[out:json][timeout:25][bbox:{",".join(str(x) for x in bbox)}];(nwr["amenity"~"^(pub|bar|nightclub|restaurant|cafe)$"]["opening_hours"]["name"];'
        f"{named});out tags center meta;"
    )


def in_city(elements: list[dict[str, Any]], town_id: str) -> list[dict[str, Any]]:
    """Only the places inside one of the city's areas (the box takes in suburbs)."""
    from scrapers.area_lookup import area_at
    return [e for e in elements if area_at(e.get("lat"), e.get("lon"), town_id)]


def overpass_query(lat: float, lon: float, radius_km: float) -> str:
    return (
        '[out:json][timeout:25];nwr["amenity"~"^(pub|bar|nightclub|restaurant|cafe)$"]["opening_hours"]["name"]'
        f"(around:{round(radius_km * 1000)},{lat},{lon});out tags center meta;"
    )


def coordinates(el: dict[str, Any]) -> dict[str, float]:
    """{'lat', 'lon'} from a node's own position or a way's/relation's center; {} when Overpass gave none (never guessed)."""
    pos = el.get("center") or el
    lat, lon = pos.get("lat"), pos.get("lon")
    if isinstance(lat, (int, float)) and isinstance(lon, (int, float)):
        return {"lat": round(float(lat), 6), "lon": round(float(lon), 6)}
    return {}


def slim_elements(elements: list[dict[str, Any]], keep_ids: frozenset[str] = frozenset()) -> list[dict[str, Any]]:
    """Only what the site reads: type, id, position, last-edit timestamp and KEEP_TAGS. Elements without a name are dropped, and those without
    opening_hours unless asked for by id (`keep_ids`)."""
    out = []
    for el in elements:
        tags = el.get("tags") or {}
        if not tags.get("name") or not (tags.get("opening_hours") or f"{el.get('type')}/{el.get('id')}" in keep_ids):
            continue
        # `timestamp` (from `out meta`) is the element's last edit in OpenStreetMap; `check_date` is the mapper's own "I checked this" tag.
        stamp = {"timestamp": el["timestamp"]} if el.get("timestamp") else {}
        out.append({"type": el.get("type"), "id": el.get("id"), **coordinates(el), **stamp, "tags": {k: tags[k] for k in KEEP_TAGS if k in tags}})
    return out


def due(last_fetched: datetime | None, now: datetime, force: bool = False) -> bool:
    return force or last_fetched is None or now - last_fetched >= timedelta(days=MIN_DAYS_BETWEEN_RUNS)


def read_snapshot_file(path: Path) -> list[dict[str, Any]]:
    return json.loads(path.read_text(encoding="utf-8"))["elements"]


def write_snapshot_file(path: Path, town_id: str, elements: list[dict[str, Any]], fetched_at: datetime) -> None:
    path.write_text(json.dumps({"town_id": town_id, "fetched_at": fetched_at.isoformat(), "elements": elements}, ensure_ascii=False, indent=1), encoding="utf-8")


def towns_with_open_late() -> list[dict[str, Any]]:
    towns = []
    for path in sorted(CONFIG_DIR.glob("*.json")):
        cfg = json.loads(path.read_text(encoding="utf-8"))
        ol, coords = cfg.get("open_late"), cfg.get("coordinates")
        if ol and coords:
            towns.append({"town_id": cfg["town_id"], "lat": coords["lat"], "lon": coords["lon"], "radius_km": ol["radius_km"], "bbox": ol.get("bbox"),
                          "licensed_places": ol.get("licensed_places")})
    return towns


def fetch(town: dict[str, Any], fetcher: PoliteFetcher | None = None, sleep=time.sleep) -> list[dict[str, Any]]:
    """Raises RuntimeError when every attempt fails; the caller leaves the previous snapshot in place.

    Every request through scrapers/polite_fetch.py (owner 2026-12-18, the Legistar pattern): the Overpass query as a GET with
    ?data= (Overpass takes both; PoliteFetcher only POSTs to its allowlist), the fetch log, one UA, the API terms' 5 s gap on
    overpass-api.de, robots.txt on the mirror, the 1.5 MB cap (a cut answer is a failed attempt, never parsed), and a
    403/challenge = Refused, link only (CLAUDE.md 13): that host is not asked again. Every attempt is printed: host, status or error,
    seconds (owner 2026-12-22: on 21 Dec only the last error was in the log)."""
    fetcher = fetcher or PoliteFetcher("source", town["town_id"])
    bbox, ids = town.get("bbox"), named_places(town.get("licensed_places"))
    params = {"data": city_query(bbox, ids) if bbox else overpass_query(town["lat"], town["lon"], town["radius_km"])}
    big = {"max_bytes": CITY_MAX_BYTES} if bbox else {}
    last = "no attempt made"
    for attempt in range(ATTEMPTS):
        endpoint = OVERPASS_ENDPOINTS[attempt % len(OVERPASS_ENDPOINTS)]
        t0 = time.monotonic()
        got = fetcher.get(endpoint, params, timeout_s=TIMEOUT_S, **big)
        seconds = time.monotonic() - t0
        outcome = f"refused: {got.reason}" if isinstance(got, Refused) else (
            f"{got.status}, {len(got.body)} bytes" if got.status else f"no answer: {got.error or 'unknown error'}")
        print(f"  [try {attempt + 1}/{ATTEMPTS}] {town['town_id']} {urlparse(endpoint).netloc}: {outcome}, {seconds:.1f} s", flush=True)
        if isinstance(got, Refused):
            last = f"{endpoint}: refused: {got.reason}"
        elif got.status == 200 and not got.cut:
            try:
                doc = json.loads(got.body)
                if "error" not in str(doc.get("remark", "")):
                    slim = slim_elements(doc.get("elements", []), frozenset(ids))
                    return in_city(slim, town["town_id"]) if bbox else slim
                last = f"{endpoint}: a partial answer ({doc['remark']})"  # Overpass answers 200 when it runs out of time
            except ValueError:
                last = f"{endpoint}: answer is not JSON ({len(got.body)} bytes)"
        else:
            last = f"{endpoint} answered {got.status if got.status else f'nothing (no answer: {got.error})'}" + (" (cut at the size cap)" if got.cut else "")
        if attempt < ATTEMPTS - 1:
            sleep(30 * (attempt + 1))
    raise RuntimeError(f"{town['town_id']}: Overpass unavailable ({last})")


def alert(conn, town_id: str, problem: str | None) -> None:
    """One alert per town (alert_state: new, daily reminder, resolved), as for the other lists read on their own (owner 26 Dec 2026)."""
    from scrapers.alert_state import reconcile
    from scrapers.alerts import send_alert
    key, title = f"osm-places|{town_id}|", f"[{town_id}] opening hours from OpenStreetMap not updated"
    active = {key: f"{town_id}: the weekly read failed, the pages keep the last good one for up to 14 days. {problem}"} if problem else {}
    if reconcile(conn, key, active, title=title) is None and active:
        send_alert(active[key], title=title)


def links_alert(town_id: str, removed: list[str], problem: str | None) -> None:
    """One message the week a link goes: next week it is no longer shown, so there is nothing to remind about."""
    from scrapers.alerts import send_alert
    lines = [*([problem] if problem else []), *removed]
    if lines:
        send_alert("\n".join(lines), title=f"[{town_id}] {len(removed)} link(s) from OpenStreetMap removed", priority="default")


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--apply", action="store_true", help="write to osm_places (default: dry run)")
    ap.add_argument("--force", action="store_true", help="ignore the one-run-per-week guard")
    ap.add_argument("--town", help="only this town_id (needed with --out and --from-file)")
    ap.add_argument("--out", type=Path, help="fetch once and write the result to this file; nothing is written to the database")
    ap.add_argument("--from-file", type=Path, help="with --apply: write this file's elements to the database instead of calling Overpass")
    args = ap.parse_args()
    if (args.out or args.from_file) and not args.town:
        ap.error("--out and --from-file need --town")
    if args.out and args.from_file:
        ap.error("--out and --from-file are separate steps")
    if args.from_file and not args.apply:
        ap.error("--from-file only makes sense with --apply")

    now = datetime.now(timezone.utc)
    failures = 0
    for i, town in enumerate(t for t in towns_with_open_late() if not args.town or t["town_id"] == args.town):
        # A connection per step: the links take minutes, and an idle one would be closed under us.
        with get_conn() as conn, conn.cursor() as cur:
            cur.execute("SELECT fetched_at, elements FROM osm_places WHERE town_id = %s", (town["town_id"],))
            row = cur.fetchone()
        if not due(row[0] if row else None, now, args.force):
            print(f"  [skip]   {town['town_id']}: snapshot from {row[0]:%Y-%m-%d} is younger than {MIN_DAYS_BETWEEN_RUNS} days")
            continue
        if i:
            time.sleep(PAUSE_BETWEEN_TOWNS_S)
        removed, links_problem = [], None
        if args.from_file:
            elements = read_snapshot_file(args.from_file)
        else:
            try:
                elements = fetch(town)
                if row and len(elements) < KEEP_SHARE * len(row[1]):
                    raise RuntimeError(f"{town['town_id']}: {len(elements)} places, {len(row[1])} stored: the last good list stays")
            except RuntimeError as e:
                print(f"  [FAILED] {e}")
                failures += 1
                if args.apply:
                    with get_conn() as conn:
                        alert(conn, town["town_id"], str(e))
                continue
            elements, removed, links_problem = settle(elements, row[1] if row else None, town["town_id"], now.date().isoformat())
        print(f"  [ok]     {town['town_id']}: {len(elements)} places with opening hours within {town['radius_km']} km")
        for line in [*removed, *([links_problem] if links_problem else [])]:
            print(f"  [link]   {line}")
        if args.out:
            write_snapshot_file(args.out, town["town_id"], elements, now)
            print(f"  [file]   {args.out}")
            continue
        if args.apply:
            with get_conn() as conn:
                with conn.cursor() as cur:
                    cur.execute(
                        "INSERT INTO osm_places (town_id, fetched_at, radius_km, elements) VALUES (%s, now(), %s, %s) "
                        "ON CONFLICT (town_id) DO UPDATE SET fetched_at = now(), radius_km = EXCLUDED.radius_km, elements = EXCLUDED.elements",
                        (town["town_id"], town["radius_km"], Jsonb(elements)),
                    )
                conn.commit()
                alert(conn, town["town_id"], None)
            links_alert(town["town_id"], removed, links_problem)
    print("written to DB" if args.apply and not args.out else "DRY RUN -- nothing written to the database, pass --apply to write")
    return 1 if failures else 0


if __name__ == "__main__":
    raise SystemExit(main())
