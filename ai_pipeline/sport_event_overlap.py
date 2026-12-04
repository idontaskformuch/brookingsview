"""An event whose title names a team that has a game (a sport_events row) the same local day in the same town is not published:
the game is already on the site from the sport source, with the source's own time and opponent (owner 2026-12-04, S5 F2).

Found live: Visit Brookings listed the 5 Dec FCS playoff game three times (events 335522-335524) at 03:30 with "vs. TBD"; one became
story 4418 next to sport_events 5012 (SDSU v Weber State, 14:00). Matching is team + date, never venue.

Team names for a sport_events row: for each side, the program's `name` and `nickname` (sport_programs), else the side's own name (the
opponent). Never the program's `short`: Brookings' is "SDSU", which also names the university ("SDSU Choral Yuletide Concert",
events 335107/335110, the same day as sport_events 54). A name matches as a whole word, case-insensitive.

Only for a town whose sports block is enabled (configs/<town>.json sports.enabled): a town that collects games but does not show them
(Glasgow until S7) keeps its events, or the event would vanish with nothing in its place. Withdrawn rows never count.
"""
from __future__ import annotations

import re
from datetime import date, datetime, timedelta, timezone
from zoneinfo import ZoneInfo

# Index: local date -> {lower-cased team name: the display name (for the log line)}
Index = dict[date, dict[str, str]]


def build_index(games: list[dict], programs: dict[str, dict]) -> Index:
    """`games`: sport_events rows (start_at aware, tz, home/away program ids and names). `programs`: program id -> sport_programs row."""
    out: Index = {}
    for g in games:
        if g.get("withdrawn_at") is not None:
            continue
        day = g["start_at"].astimezone(ZoneInfo(g["tz"])).date()
        names = out.setdefault(day, {})
        for side in ("home", "away"):
            program = programs.get(g.get(f"{side}_program_id") or "")
            candidates = (program.get("name"), program.get("nickname")) if program else (g.get(f"{side}_name"),)
            for name in candidates:
                if name and name.strip():
                    names.setdefault(name.strip().lower(), name.strip())
    return out


def overlapping_team(title: str | None, starts_at: datetime | None, tz: ZoneInfo, index: Index) -> str | None:
    """The team name in `title` that has a game on the event's local day, or None."""
    if not title or starts_at is None or not index:
        return None
    if starts_at.tzinfo is None:
        starts_at = starts_at.replace(tzinfo=timezone.utc)
    for low, shown in index.get(starts_at.astimezone(tz).date(), {}).items():
        if re.search(r"(?<!\w)" + re.escape(low) + r"(?!\w)", title, re.I):
            return shown
    return None


def enabled(cfg: dict) -> bool:
    return bool((cfg.get("sports") or {}).get("enabled"))


def load_index(conn, cfg: dict, now: datetime | None = None) -> Index:
    """The town's games from yesterday on (an event older than that is not current anyway). Empty when the town's sports are off."""
    if not enabled(cfg):
        return {}
    now = now or datetime.now(timezone.utc)
    town_id = cfg["town_id"]
    with conn.cursor() as cur:
        cur.execute("SELECT id, name, nickname FROM sport_programs WHERE town_id = %s", (town_id,))
        programs = {r[0]: {"name": r[1], "nickname": r[2]} for r in cur.fetchall()}
        cur.execute("SELECT start_at, tz, home_program_id, home_name, away_program_id, away_name, withdrawn_at FROM sport_events "
                    "WHERE town_id = %s AND withdrawn_at IS NULL AND start_at >= %s", (town_id, now - timedelta(days=1)))
        cols = ("start_at", "tz", "home_program_id", "home_name", "away_program_id", "away_name", "withdrawn_at")
        games = [dict(zip(cols, r)) for r in cur.fetchall()]
    return build_index(games, programs)
