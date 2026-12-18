"""Chicago Public Library events from the City of Chicago Data Portal (Chicago C3, second source; .claude/specs/chicago-a9-plan.md
"CPL via the data portal" + "Data Portal decision").

Source: "Chicago Public Library Events" (vsdy-d8k7), data owner Chicago Public Libraries, license "See Terms of Use" (the portal's).
"Only events that have not yet occurred are shown"; the table is rebuilt in full every night (rowsUpdatedAt 03:02Z on 17 and 18 Dec),
so the portal's :id is not stable: identity is title + location, never :id. Attribution on the site: "Chicago Public Library" (owner
18 Dec; the metadata's own attribution field says "City of Chicago", its link https://www.chipublib.org).

Why the portal: chipublib.org / chipublib.bibliocommons.com answer automated requests with a bot challenge (17 Dec, rule 13), so they
are never fetched. Every row's url is its event_page (the BiblioCommons event page), only linked.

Per row, the Park District rules (scrapers/chicago_park_events.py): area by the branch's point (scrapers/area_lookup.area_at), no point
-> city-wide; cancelled rows (cancelled true) are left out; the same title at the same location is ONE record with a date range and
every occurrence (TM rule, owner 17 Dec), starts_at/ends_at the next occurrence's. Rows whose event_types is "Library Closures" ("All CPL
Locations Closed Friday, December 25") are left out: a closure is not an event (they belong with branch hours, C3 facilities).
Deterministic: no text goes to a model.
Gone from source (owner 18 Dec, the same removal): listed_from + scrapers/events_gone.py.
"""
from __future__ import annotations

import html as _html
import json
from datetime import date, datetime
from zoneinfo import ZoneInfo

from db.db import content_hash
from scrapers.area_lookup import area_at
from scrapers.chicago_park_events import _clean, _float, _local, _slug

TOWN_ID = "chicago_il"
# 3,746 rows on 17 Dec for 13 months ahead, ~1.5-4 KB each (HTML descriptions): one reply passes polite_fetch's MAX_BYTES (1.5 MB),
# so the table is read in pages in a stable order (start, event_id, :id). A page cut at the size cap is asked again at half the size
# (down to MIN_PAGE_ROWS); a cut page is never parsed (source_body), since "gone from source" would read missing rows as removals.
# More than MAX_ROWS rows = error.
PAGE_ROWS = 400
MIN_PAGE_ROWS = 25
MAX_ROWS = 20000
CLOSURE_TYPE = "Library Closures"


def fetch_cpl_events(source_cfg: dict, headers: dict, *, today: date | None = None) -> bytes | None:
    from scrapers.event_sources import _fetcher  # lazy: event_sources imports this module
    from scrapers.polite_fetch import Refused, source_body
    today = today or datetime.now(ZoneInfo("America/Chicago")).date()
    fetcher = _fetcher(source_cfg, headers)
    what = f"events:{source_cfg.get('name')}"
    rows: list[dict] = []
    size = PAGE_ROWS
    while len(rows) < MAX_ROWS:
        params = {"$where": f"`end` >= '{today.isoformat()}T00:00:00'", "$order": "start,event_id,:id",
                  "$limit": str(size), "$offset": str(len(rows))}
        got = fetcher.get(source_cfg["url"], params=params)
        if isinstance(got, Refused) and not rows:
            print(f"    [{what}] {got.reason} -- hämtas inte")
            return None
        if not isinstance(got, Refused) and got.status == 200 and got.cut and size > MIN_PAGE_ROWS:
            size = max(MIN_PAGE_ROWS, size // 2)  # the same offset again, smaller
            continue
        batch = json.loads(source_body(got, f"{what} offset {len(rows)}"))  # refused mid-way, not 200, or cut at MIN_PAGE_ROWS: error
        rows.extend(batch)
        if len(batch) < size:
            return json.dumps({"today": today.isoformat(), "rows": rows}, ensure_ascii=False).encode("utf-8")
    raise RuntimeError(f"{source_cfg['url']}: more than {MAX_ROWS} rows, the reply may be cut")


def listed_from(raw: bytes) -> date:
    """The reply holds every row with end >= its own `today` (fetch_cpl_events' $where): complete from that day on."""
    return date.fromisoformat(json.loads(raw)["today"])


def _true(value) -> bool:
    return value is True or str(value).strip().lower() in ("true", "1", "y", "yes")


def _point(row: dict) -> tuple[float | None, float | None]:
    coords = (row.get("location") or {}).get("coordinates") or []
    if len(coords) != 2:
        return None, None
    return _float(coords[1]), _float(coords[0])


def _split(value) -> list[str]:
    return [p.strip() for p in str(value or "").split("|") if p.strip()]


def parse_cpl_events(source_name: str, raw: bytes, tzname: str) -> list[dict]:
    blob = json.loads(raw)
    tz = ZoneInfo(tzname)
    today = date.fromisoformat(blob["today"])
    groups: dict[tuple[str, str], list[dict]] = {}
    for row in blob["rows"]:
        if _true(row.get("cancelled")) or CLOSURE_TYPE in _split(row.get("event_types")):
            continue
        title = _clean(row.get("title"))
        starts, ends = _local(row.get("start"), tz), _local(row.get("end"), tz)
        if not title or starts is None or (ends or starts).date() < today:
            continue
        place = _clean(row.get("location_name"))
        groups.setdefault((title.casefold(), place.casefold()), []).append({**row, "_title": title, "_place": place,
                                                                            "_starts": starts, "_ends": ends})
    out: list[dict] = []
    for (title_key, place_key), rows in groups.items():
        rows.sort(key=lambda r: (r["_starts"], str(r.get("event_id"))))
        nxt = rows[0]
        lat, lon = _point(nxt)
        area = area_at(lat, lon, TOWN_ID)
        uid = f"cpl:{_slug(title_key)}@{_slug(place_key) or 'no-place'}"
        zip_ = _clean(nxt.get("location_zip"))
        address = ", ".join(x for x in (_clean(nxt.get("location_address")), f"Chicago, IL {zip_}" if zip_ else "") if x)
        raw_data = {
            "uid": uid,
            "event_ids": [r.get("event_id") for r in rows],
            "description": _html.unescape(nxt.get("description") or "").strip() or None,
            "address": address or None,
            "location_notes": _clean(nxt.get("location_details")) or None,
            "lat": lat, "lon": lon,
            "area": area["slug"] if area else None,
            "area_name": area["name"] if area else None,
            "citywide": area is None,
            "categories": _split(nxt.get("event_types")),
            "audiences": _split(nxt.get("event_audiences")),
            "languages": _split(nxt.get("event_languages")),
            "registration_status": nxt.get("registration_status"),
            "attribution": "Chicago Public Library, via the City of Chicago Data Portal",
        }
        if len(rows) > 1:
            raw_data["grouped"] = len(rows)
            raw_data["date_range"] = {"first": rows[0]["_starts"].date().isoformat(),
                                      "last": max(r["_ends"] or r["_starts"] for r in rows).date().isoformat()}
            raw_data["occurrences"] = [[r["_starts"].isoformat(), r["_ends"].isoformat() if r["_ends"] else None,
                                        (r.get("event_page") or {}).get("url")] for r in rows]
        out.append({
            "title": nxt["_title"], "starts_at": nxt["_starts"].isoformat(),
            "ends_at": nxt["_ends"].isoformat() if nxt["_ends"] else None,
            "venue": nxt["_place"] or None, "source": source_name,
            "url": (nxt.get("event_page") or {}).get("url"),
            "raw_data": raw_data,
            "content_hash": content_hash("events", source_name, uid),
        })
    out.sort(key=lambda r: (r["starts_at"], r["title"]))
    return out
