"""Is a program's building open when the program is listed? (owner 25 Dec 2026)

Glasgow Life lists "every Monday" without leaving out the holidays, while its own festive hours page has the libraries closed on
25-28 Dec and 1-4 Jan and shut from 1:30pm on 31 Dec. The dates are in site/src/config/venue-closures/<town>.json, the file the site
reads too (site/src/lib/venue-closures.ts, the same rule), so a series' next date and the lists cannot disagree.
"""
from __future__ import annotations

import json
from datetime import datetime
from functools import lru_cache
from pathlib import Path
from zoneinfo import ZoneInfo

_DIR = Path(__file__).resolve().parent.parent / "site" / "src" / "config" / "venue-closures"


@lru_cache(maxsize=None)
def _venues(town_id: str) -> dict[str, dict]:
    path = _DIR / f"{town_id}.json"
    if not path.is_file():
        return {}
    return {name.lower(): days for name, days in json.loads(path.read_text(encoding="utf-8"))["venues"].items()}


def closed_at(town_id: str, venue: str | None, starts_at, tz: ZoneInfo) -> bool:
    """True when the venue is closed that day, or the start is outside the hours it keeps that day. A date-only row (local
    midnight) is judged by the day alone. An unknown venue or a day not in the file is never called closed."""
    days = _venues(town_id).get((venue or "").strip().lower())
    if not days or not isinstance(starts_at, datetime):
        return False
    local = starts_at.astimezone(tz)
    iso = local.date().isoformat()
    if iso not in days:
        return False
    hours = days[iso]
    if hours is None:
        return True
    clock = local.strftime("%H:%M")
    return clock != "00:00" and not hours[0] <= clock < hours[1]
