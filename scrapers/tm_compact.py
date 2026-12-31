"""What of a Ticketmaster event is stored (owner 31 Dec 2026): the fields the build reads, and one row for a day's many entry times.

Why: on 31 Dec 2026 Chicago's stored rows were 75 MB, above the 64 MB the database answers with, and every Chicago build failed. Two thirds was one
exhibition: the Balloon Museum, 4,711 entry times, each stored as an event of its own.

slim(raw): exactly what site/src/lib/ticketmaster.ts reads (RawTicketmasterEvent). A new field read there must be added here first, and is on the
stored rows from the next fetch; tests/test_tm_compact.py holds the two together.

fold(events): the same title, venue and local date with at least MIN_SLOTS start times that are not canceled is one row. The row is the day's first
entry with `slots`: every time, canceled ones too, as its id and what differs from the first (start, status, link); dates.end is the last entry's end,
or its start when it has none. tm_id is made of title, venue and date, so it is the same in every run. "*SOLD OUT*" stands in the title, so sold-out
times are a row of their own. start_at is the last entry's start: the build's read rule lets a run replace the day only when it covers all of it.
A day the run did not read to its end (covered_until) is not folded: half a day never takes the place of a whole one. The build unfolds the row to the same events as before (ticketmaster-store.ts unfoldSlots), so everything after it,
groupRepeatSlots and runTimes too, sees no difference.
"""
from __future__ import annotations

import hashlib
import json
from collections import defaultdict
from datetime import datetime, time, timedelta

MIN_SLOTS = 6
VENUE_FIELDS = ("id", "name", "postalCode", "location", "distance")
TOP_FIELDS = ("id", "name", "url", "info", "pleaseNote", "priceRanges")


def _pick(d: dict | None, keys) -> dict:
    return {k: d[k] for k in keys if d and d.get(k) is not None}


def _image(images: list[dict] | None) -> list[dict]:
    """The one bestImage() in ticketmaster.ts takes: the widest that is not a placeholder, the first of equals."""
    real = [i for i in images or [] if i.get("fallback") is not True]
    return [_pick(max(real, key=lambda i: i["width"]), ("url", "width", "height"))] if real else []


def _venue(v: dict) -> dict:
    return {**_pick(v, VENUE_FIELDS), **{k: _pick(v[k], (sub,)) for k, sub in
            (("address", "line1"), ("city", "name"), ("state", "stateCode"), ("country", "countryCode")) if v.get(k)}}


def slim(raw: dict) -> dict:
    out = _pick(raw, TOP_FIELDS)
    if raw.get("promoter"):
        out["promoter"] = _pick(raw["promoter"], ("id", "name"))
    if raw.get("images"):
        out["images"] = _image(raw["images"])
    if raw.get("dates"):
        out["dates"] = _pick(raw["dates"], ("start", "end", "status", "initialStartDate"))
    if (raw.get("sales") or {}).get("public"):
        out["sales"] = {"public": raw["sales"]["public"]}
    if raw.get("classifications"):
        out["classifications"] = [{**_pick(c, ("primary",)), **{k: _pick(c[k], ("name",)) for k in ("segment", "genre", "type") if c.get(k)}}
                                  for c in raw["classifications"]]
    emb = raw.get("_embedded") or {}
    if emb:
        out["_embedded"] = {**({"venues": [_venue(emb["venues"][0])]} if emb.get("venues") else {}),
                            **({"attractions": [_pick(a, ("id", "name")) for a in emb["attractions"]]} if emb.get("attractions") else {})}
    return out


def _key(raw: dict) -> tuple | None:
    start, venue = raw.get("dates", {}).get("start", {}), ((raw.get("_embedded") or {}).get("venues") or [{}])[0]
    return (raw["name"], venue["id"], start["localDate"]) if start.get("dateTime") and start.get("localDate") and venue.get("id") and raw.get("name") else None


def _canceled(raw: dict) -> bool:
    return ((raw.get("dates") or {}).get("status") or {}).get("code") == "cancelled"


def fold(events: list[dict], covered_until: datetime | None, tz) -> list[dict]:
    """`events`: {"tm_id", "start_at", "start_local_date", "raw"}, raw already slim. The same shape back, the folded days as one."""
    def whole(day: str) -> bool:
        return covered_until is not None and datetime.combine(datetime.fromisoformat(day).date() + timedelta(days=1), time(0, 0), tzinfo=tz) <= covered_until

    groups: dict[tuple, list[dict]] = defaultdict(list)
    for e in events:
        if (key := _key(e["raw"])) and whole(key[2]):
            groups[key].append(e)
    folded = {key: sorted(g, key=lambda e: (e["start_at"], e["tm_id"])) for key, g in groups.items()
              if len({e["start_at"] for e in g if not _canceled(e["raw"])}) >= MIN_SLOTS}
    out, done = [], set()
    for e in events:
        key = _key(e["raw"])
        if key not in folded:
            out.append(e)
        elif key not in done:
            done.add(key)
            day = folded[key]
            first, last = day[0]["raw"], day[-1]["raw"]
            slots = [{"id": s["tm_id"], **{k: s["raw"].get(k) for k in sorted({*first, *s["raw"]} - {"id"}) if s["raw"].get(k) != first.get(k)}} for s in day]
            tm_id = "day-" + hashlib.sha1(json.dumps(key, ensure_ascii=False).encode()).hexdigest()[:20]
            ends = (last["dates"].get("end") or {}).get("dateTime") or last["dates"]["start"]["dateTime"]
            out.append({"tm_id": tm_id, "start_at": day[-1]["start_at"], "start_local_date": day[0]["start_local_date"],
                        "raw": {**first, "id": tm_id, "dates": {**first["dates"], "end": {"dateTime": ends}}, "firstDates": first["dates"], "slots": slots}})
    return out
