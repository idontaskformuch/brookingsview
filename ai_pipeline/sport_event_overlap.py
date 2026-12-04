"""An event whose title names a team that has a game (a sport_events row) the same local day in the same town is not published:
the game is already on the site from the sport source, with the source's own time and opponent (owner 2026-12-04, S5 F2).

Found live: Visit Brookings listed the 5 Dec FCS playoff game three times (events 335522-335524) at 03:30 with "vs. TBD"; one became
story 4418 next to sport_events 5012 (SDSU v Weber State, 14:00). Matching is team + date, never venue.

Team names for a sport_events row: for each side, the program's `name` and `nickname` (sport_programs), else the side's own name (the
opponent). Never the program's `short`: Brookings' is "SDSU", which also names the university ("SDSU Choral Yuletide Concert",
events 335107/335110, the same day as sport_events 54). A name matches as a whole word, case-insensitive.

A town with `sports.overlap_requires_opponent` (Glasgow, owner 2026-12-04 S6) asks for more: the title must name the team AND either the
same game's other side or "v"/"vs"/"vs." as a word of its own. Found: the music festival Celtic Connections (glasgow event 333598 "AR Rahman
x Rushil Ranjan with Abi Sampa & Celtic Connections Orchestra") names "Celtic" without being a game and must never be stopped.

Only for a town whose sports block is enabled (configs/<town>.json sports.enabled): a town that collects games but does not show them
(Glasgow until S7) keeps its events, or the event would vanish with nothing in its place. Withdrawn rows never count.
"""
from __future__ import annotations

import re
from datetime import date, datetime, timedelta, timezone
from zoneinfo import ZoneInfo

# A game as the rule sees it: (one side's names, the other side's names), each {lower-cased name: display name}.
Game = tuple[dict[str, str], dict[str, str]]
# Index: local date -> the games of that day
Index = dict[date, list[Game]]

VERSUS = re.compile(r"(?<!\w)vs?\.?(?!\w)", re.I)  # "v", "vs", "vs." as a word of its own


def build_index(games: list[dict], programs: dict[str, dict]) -> Index:
    """`games`: sport_events rows (start_at aware, tz, home/away program ids and names). `programs`: program id -> sport_programs row."""
    out: Index = {}
    for g in games:
        if g.get("withdrawn_at") is not None:
            continue
        day = g["start_at"].astimezone(ZoneInfo(g["tz"])).date()
        sides = []
        for side in ("home", "away"):
            program = programs.get(g.get(f"{side}_program_id") or "")
            candidates = (program.get("name"), program.get("nickname")) if program else (g.get(f"{side}_name"),)
            sides.append({n.strip().lower(): n.strip() for n in candidates if n and n.strip()})
        out.setdefault(day, []).append((sides[0], sides[1]))
    return out


def _named(title: str, names: dict[str, str]) -> str | None:
    for low, shown in names.items():
        if re.search(r"(?<!\w)" + re.escape(low) + r"(?!\w)", title, re.I):
            return shown
    return None


def overlapping_team(title: str | None, starts_at: datetime | None, tz: ZoneInfo, index: Index, *,
                     require_opponent: bool = False) -> str | None:
    """The team name in `title` that has a game on the event's local day, or None. With `require_opponent` the title must also name that
    game's other side or carry "v"/"vs"/"vs." as a word."""
    if not title or starts_at is None or not index:
        return None
    if starts_at.tzinfo is None:
        starts_at = starts_at.replace(tzinfo=timezone.utc)
    for a, b in index.get(starts_at.astimezone(tz).date(), []):
        for this, other in ((a, b), (b, a)):
            team = _named(title, this)
            if team and (not require_opponent or _named(title, other) or VERSUS.search(title)):
                return team
    return None


def requires_opponent(cfg: dict) -> bool:
    return bool((cfg.get("sports") or {}).get("overlap_requires_opponent"))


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
