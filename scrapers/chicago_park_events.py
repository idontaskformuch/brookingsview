"""Chicago Park District events from the City of Chicago Data Portal (Chicago C3, first source; .claude/specs/chicago-a9-plan.md).

Source: "Chicago Park District Activities" (tn7v-6rnw), data owner Chicago Park District, attribution "Chicago Park District",
license "See Terms of Use" (the portal's, same as the boundaries and CPL). "Only activities that have not yet ended are shown"; the
table is refreshed daily (rowsUpdatedAt 2026-12-18 11:18Z). Only rows with type 'Event' are read (278 on 18 Dec); the 9,106
'Program' rows are classes and camps with registration, not events.

Why the portal and not www.chicagoparkdistrict.com/events (owner's first plan, C0 "allowed"): the site's Terms of Use (read 18 Dec,
evidence/chicago-c3/cpd-terms-use.html) forbid copying, publicly displaying or retaining any content, "information relating to
events" named, without written permission. The owner's US rule (17 Dec) is portal first; the portal carries the same events with
coordinates. The site is only linked: every row's url is the event's own page there (information_link), never fetched.

Per row: area by the park's coordinates (scrapers/area_lookup.area_at, the site's areaAt rule); no point -> city-wide (raw_data.area
None, citywide True), never a guess. Cancelled rows (event_cancelled 'Y') are left out. Grouping (owner 17 Dec, the TM rule): rows
with the same title at the same park collapse into ONE record with a date range and every occurrence in raw_data.occurrences;
starts_at/ends_at are the next occurrence's, so tonight/this-weekend lists see the next slot. Identity is title + park, so a one-off
that gains a second date stays the same row. Deterministic: no text goes to a model.
Gone from source (owner 18 Dec): a stored row still current that a later reply no longer lists, or lists as cancelled, is removed on
that run (listed_from + scrapers/events_gone.py).
"""
from __future__ import annotations

import html as _html
import json
import re
from datetime import date, datetime
from zoneinfo import ZoneInfo

from db.db import content_hash
from scrapers.area_lookup import area_at

TOWN_ID = "chicago_il"
ROW_LIMIT = 5000  # one request; a reply this long means the filter or the dataset changed -> error, never a silent cut


def fetch_cpd_events(source_cfg: dict, headers: dict, *, today: date | None = None) -> bytes | None:
    from scrapers.event_sources import _fetcher, _get  # lazy: event_sources imports this module
    today = today or datetime.now(ZoneInfo("America/Chicago")).date()
    params = {"$where": f"type='Event' AND end_date >= '{today.isoformat()}T00:00:00'", "$order": "start_date,activity_id",
              "$limit": str(ROW_LIMIT)}
    body = _get(_fetcher(source_cfg, headers), source_cfg, source_cfg["url"], params=params)
    if body is None:
        return None
    rows = json.loads(body)
    if len(rows) >= ROW_LIMIT:
        raise RuntimeError(f"{source_cfg['url']}: {len(rows)} rows = the limit, the reply may be cut")
    return json.dumps({"today": today.isoformat(), "rows": rows}, ensure_ascii=False).encode("utf-8")


def listed_from(raw: bytes) -> date:
    """The reply holds every Event row with end_date >= its own `today` (fetch_cpd_events' $where): complete from that day on, so a
    stored row still current then and missing here is gone from the source (scrapers/events_gone.py, owner 2026-12-18)."""
    return date.fromisoformat(json.loads(raw)["today"])


def _clean(value) -> str:
    return re.sub(r"\s+", " ", _html.unescape(str(value or ""))).strip()


def _slug(text: str) -> str:
    return re.sub(r"[^a-z0-9]+", "-", text.casefold()).strip("-")


def _float(value) -> float | None:
    try:
        return float(value)
    except (TypeError, ValueError):
        return None


def _local(stamp: str | None, tz: ZoneInfo) -> datetime | None:
    """The portal's floating local time ('2026-12-18T19:00:00.000') read as Chicago time."""
    return datetime.fromisoformat(stamp).replace(tzinfo=tz) if stamp else None


def parse_cpd_events(source_name: str, raw: bytes, tzname: str) -> list[dict]:
    blob = json.loads(raw)
    tz = ZoneInfo(tzname)
    today = date.fromisoformat(blob["today"])
    groups: dict[tuple[str, str], list[dict]] = {}
    for row in blob["rows"]:
        if row.get("type") != "Event" or str(row.get("event_cancelled", "")).upper() == "Y":
            continue
        title = _clean(row.get("title"))
        starts, ends = _local(row.get("start_date"), tz), _local(row.get("end_date"), tz)
        if not title or starts is None or (ends or starts).date() < today:
            continue
        place = _clean(row.get("location_facility")) or _clean(row.get("address"))
        groups.setdefault((title.casefold(), place.casefold()), []).append({**row, "_title": title, "_place": place,
                                                                            "_starts": starts, "_ends": ends})
    out: list[dict] = []
    for (title_key, place_key), rows in groups.items():
        rows.sort(key=lambda r: (r["_starts"], r["activity_id"]))
        nxt = rows[0]
        lat, lon = _float(nxt.get("latitude")), _float(nxt.get("longitude"))
        area = area_at(lat, lon, TOWN_ID)
        uid = f"cpd:{_slug(title_key)}@{_slug(place_key) or 'no-place'}"
        address = ", ".join(x for x in (_clean(nxt.get("address")), "Chicago, IL " + _clean(nxt.get("zip")) if nxt.get("zip") else "") if x)
        raw_data = {
            "uid": uid,
            "activity_ids": [r["activity_id"] for r in rows],
            "description": _html.unescape(nxt.get("description") or "").strip() or None,
            "address": address or None,
            "location_notes": _clean(nxt.get("location_notes")) or None,
            "lat": lat, "lon": lon,
            "area": area["slug"] if area else None,
            "area_name": area["name"] if area else None,
            "citywide": area is None,
            "categories": [c.strip() for c in (nxt.get("category") or "").split(",") if c.strip()],
            "age_range": nxt.get("age_range"),
            "fee": _float(nxt.get("fee")),
            "registration_url": (nxt.get("registration_link") or {}).get("url"),
            "season": nxt.get("season"),
            "attribution": "Chicago Park District, via the City of Chicago Data Portal",
        }
        if len(rows) > 1:
            raw_data["grouped"] = len(rows)
            raw_data["date_range"] = {"first": rows[0]["_starts"].date().isoformat(),
                                      "last": max(r["_ends"] or r["_starts"] for r in rows).date().isoformat()}
            raw_data["occurrences"] = [[r["_starts"].isoformat(), r["_ends"].isoformat() if r["_ends"] else None,
                                        (r.get("information_link") or {}).get("url")] for r in rows]
        out.append({
            "title": nxt["_title"], "starts_at": nxt["_starts"].isoformat(),
            "ends_at": nxt["_ends"].isoformat() if nxt["_ends"] else None,
            "venue": nxt["_place"] or None, "source": source_name,
            "url": (nxt.get("information_link") or {}).get("url"),
            "raw_data": raw_data,
            "content_hash": content_hash("events", source_name, uid),
        })
    out.sort(key=lambda r: (r["starts_at"], r["title"]))
    return out
