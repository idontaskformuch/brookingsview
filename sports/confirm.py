"""Confirm-only descriptions (models.Fetched.confirm_only): a game a source shows outside its list, in a form we will not build a row
from (clanihc's Next Game box has no month). It may only confirm a row already stored (owner 2026-12-04, S5 F1):

* the row belongs to the same program, is scheduled and starts between now - 1 day and now + HORIZON_DAYS (14);
* its local weekday, day of month, year and clock time are the description's, and so are our side (home/away) and the opponent;
* exactly one row matches. None or several: nothing is confirmed, and nothing is ever created.

A confirmed row counts as listed this run: it is not missed (sports/withdraw.py plan(confirmed=...)), and store.confirm_rows clears a
withdrawal, resets missed_runs and sets last_seen. The withdrawn row is a candidate too: that is how row 3976 comes back.
"""
from __future__ import annotations

from datetime import datetime, timedelta
from zoneinfo import ZoneInfo

from sports.dedup import normalize_name

HORIZON_DAYS = 14
_WEEKDAYS = ("mon", "tue", "wed", "thu", "fri", "sat", "sun")


def match(known: list, desc: dict, tz: str, now: datetime):
    """The one Known row `desc` confirms, or None."""
    zone = ZoneInfo(tz)
    program = desc.get("program")
    hits = []
    for k in known:
        if k.program_id != program or k.status != "scheduled":
            continue
        if not (now - timedelta(days=1) <= k.start_at <= now + timedelta(days=HORIZON_DAYS)):
            continue
        local = k.start_at.astimezone(zone)
        if (_WEEKDAYS[local.weekday()], local.day, local.year, local.hour, local.minute) != (
                desc["weekday"], desc["day"], desc["year"], desc["hour"], desc["minute"]):
            continue
        if desc["side"] == "home":
            ok = k.home_program_id == program and normalize_name(k.away_name) == normalize_name(desc["opponent"])
        else:
            ok = k.away_program_id == program and normalize_name(k.home_name) == normalize_name(desc["opponent"])
        if ok:
            hits.append(k)
    return hits[0] if len(hits) == 1 else None


def confirmed(known: list, descs: list[dict], tz: str, now: datetime) -> list:
    out = []
    for d in descs:
        k = match(known, d, tz, now)
        if k is not None and k not in out:
            out.append(k)
    return out
