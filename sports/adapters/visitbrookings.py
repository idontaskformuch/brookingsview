"""`internal` provider `visitbrookings`: club teams that Visit Brookings (visitbrookingssd.com) lists in its public events feed.

Feed: https://visitbrookingssd.com/events/?ical=1 (The Events Calendar, iCal). Which events are sport is decided by the feed's own
CATEGORIES -- the event must carry the configured category (default "Sports"), never a guess from the title. The title is used only to say
WHICH configured team plays and who the opponent is ("Jacks Club Hockey vs Augustana"); a Sports event whose title names no configured
team is left alone. That is also the dedup against internal:sdsu: "SDSU Football vs Indiana State" carries the Sports category too, but
no team here is called "SDSU Football", so the varsity schedule from gojacks.com stays the one source for it.

params: provider, url (the feed), program (sport_programs id), level, category (default "Sports"), tz (default America/Chicago),
        teams: [{"name": "Jacks Club Hockey", "sport": "hockey", "gender": null}]

"X vs Y" is a home game for X (Visit Brookings lists what happens in Brookings); "X at Y" / "X @ Y" is away. The feed carries no scores, so a
row stays 'scheduled'; a game that is over without a result shows as "Result pending" / "No result listed" like every other row.
Facts plus a link back: opponent, local date and time, the venue's name (first line of LOCATION) and the event's own page on Visit Brookings.

Robots: through sports.http.PoliteHttp (standard mode: our user-agent group, else `*`). visitbrookingssd.com `*` disallows only
/events/*/page/, /?eventDate= and /?paged=, Crawl-delay 2 (honoured in full); /events/?ical=1 is allowed (checked 2026-11-08, fixtures in
tests/fixtures/robots/visitbrookings.txt). ToS: none published -- only a privacy policy, footer "All Rights Reserved" -- so the same
facts-and-link rule applies as for the other sources; see .claude/state.md (2026-11-08).

Empty feed (200, empty body): params.jsonld_fallback_url, /events/ page 1's JSON-LD, read once that run; see fetch() and parse_jsonld().
"""
from __future__ import annotations

import re
from datetime import date, datetime
from zoneinfo import ZoneInfo

from sports.models import Fetched, NormalizedEvent

SOURCE_PREFIX = "visitbrookings"
_UID_ID = re.compile(r"^(\d+)-")


def _categories(component) -> list[str]:
    raw = component.get("CATEGORIES")
    out: list[str] = []
    for prop in (raw if isinstance(raw, list) else [raw]) if raw is not None else []:
        out += [str(c).strip().lower() for c in getattr(prop, "cats", None) or []]
    return out


def _title_matcher(name: str) -> re.Pattern:
    return re.compile(rf"^\s*{re.escape(name)}\s+(vs\.?|at|@)\s+(.+?)\s*$", re.I)


def parse_feed(ics_text: str, params: dict) -> list[NormalizedEvent]:
    from icalendar import Calendar

    tz = params.get("tz", "America/Chicago")
    zone = ZoneInfo(tz)
    category = params.get("category", "Sports").strip().lower()
    teams = [(_title_matcher(t["name"]), t) for t in params["teams"]]
    program = params["program"]
    out: list[NormalizedEvent] = []
    for comp in Calendar.from_ical(ics_text).walk("VEVENT"):
        if category not in _categories(comp):
            continue
        title = str(comp.get("SUMMARY", "")).strip()
        hit = next(((m, t) for rx, t in teams if (m := rx.match(title))), None)
        start = comp.get("DTSTART")
        if hit is None or start is None or isinstance(start.dt, date) and not isinstance(start.dt, datetime):
            continue
        match, team = hit
        when = start.dt.astimezone(zone) if start.dt.tzinfo else start.dt.replace(tzinfo=zone)
        away = match.group(1) in ("at", "@")
        opponent = match.group(2).strip()
        uid = str(comp.get("UID", ""))
        ident = _UID_ID.match(uid)
        if not ident:
            continue
        location = str(comp.get("LOCATION", "")).strip()
        venue = location.split(",")[0].strip() or None if location else None
        us = {"away_program_id": program} if away else {"home_program_id": program}
        them = {"home_name": opponent} if away else {"away_name": opponent}
        out.append(NormalizedEvent(
            source="internal", source_uid=f"{SOURCE_PREFIX}:{ident.group(1)}:{when.date().isoformat()}",
            sport=team["sport"], level=params.get("level", "amateur"), gender=team.get("gender"),
            start_at=when, tz=tz, program_id=program, venue=venue, url=(str(comp.get("URL", "")).strip() or None), **us, **them))
    return out


def parse_jsonld(page: str, params: dict) -> list[NormalizedEvent]:
    from scrapers.event_sources import _jsonld_nodes
    return parse_jsonld_nodes(_jsonld_nodes(page.encode("utf-8")), params)


def parse_jsonld_nodes(nodes: list[dict], params: dict) -> list[NormalizedEvent]:
    """The schema.org Event JSON-LD on /events/ page 1 -> the same rows parse_feed gives, read the same deterministic way as the events
    parser (scrapers/event_sources.py: same node reader, one node per (url, startDate), same occurrence-url rule). The page carries no
    CATEGORIES and no post id, so here the configured team's "X vs/at/@ Y" title alone selects a game (SDSU Football still never matches),
    and the uid is "visitbrookings:jsonld:<url without occurrence date>#<local day>"; sports/store.py adopt_stored_uids gives it the feed
    row's uid when that game is already stored. A node without a url, a name or a start time is skipped."""
    from scrapers.event_sources import html_text, occurrence_url

    tz = params.get("tz", "America/Chicago")
    zone = ZoneInfo(tz)
    teams = [(_title_matcher(t["name"]), t) for t in params["teams"]]
    program = params["program"]
    out: list[NormalizedEvent] = []
    seen: set[tuple] = set()
    for n in nodes:
        if n.get("@type") != "Event" or (n.get("url"), n.get("startDate")) in seen:
            continue
        seen.add((n.get("url"), n.get("startDate")))
        title, url, start = html_text(n.get("name")), str(n.get("url") or "").strip(), str(n.get("startDate") or "")
        hit = next(((m, t) for rx, t in teams if (m := rx.match(title))), None)
        if hit is None or not url or "T" not in start:
            continue
        try:
            when = datetime.fromisoformat(start)
        except ValueError:
            continue
        when = when.astimezone(zone) if when.tzinfo else when.replace(tzinfo=zone)
        match, team = hit
        away = match.group(1).lower() in ("at", "@")
        opponent = match.group(2).strip()
        loc = n.get("location") if isinstance(n.get("location"), dict) else {}
        venue = html_text(loc.get("name")) or None
        us = {"away_program_id": program} if away else {"home_program_id": program}
        them = {"home_name": opponent} if away else {"away_name": opponent}
        out.append(NormalizedEvent(
            source="internal", source_uid=f"{SOURCE_PREFIX}:jsonld:{occurrence_url(url)}#{when.date().isoformat()}",
            sport=team["sport"], level=params.get("level", "amateur"), gender=team.get("gender"),
            start_at=when, tz=tz, program_id=program, venue=venue, url=url, **us, **them))
    return out


def fetch_pages(params: dict, http, *, today=None) -> Fetched:
    """params.format "jsonld_page" (owner 2026-12-18, scrapers/jsonld_pages.py): the listing's pages up to horizon_days ahead, the same
    reader as the events parser's kind jsonld_page, jsonld_offset_is_local included. A refusal or failure on page 1 is the source's
    SourceSkipped/error; a later page keeps what was read. `read_until`: games from the last start day on are not judged missing (the
    list goes on past what was read), unless the whole list was read."""
    from scrapers import jsonld_pages

    tz = params.get("tz", "America/Chicago")
    zone = ZoneInfo(tz)
    log = params.get("_log") or (lambda line: None)
    got = jsonld_pages.read_pages(params["url"], lambda u: http.get_text(u).encode("utf-8"),
                                  horizon_days=int(params.get("horizon_days", jsonld_pages.HORIZON_DAYS)),
                                  max_pages=int(params.get("max_pages", jsonld_pages.MAX_PAGES)), today=today, log=log)
    log(f"{got.pages} page(s) read, last start {got.last_day}{' (whole list)' if got.complete else ''}")
    nodes = jsonld_pages.localize(got.nodes(), tz, bool(params.get("jsonld_offset_is_local")))
    until = None if got.complete or got.last_day is None else datetime.combine(got.last_day, datetime.min.time(), tzinfo=zone)
    return Fetched(parse_jsonld_nodes(nodes, params), identity_by_url=True, read_until=until)


def fetch(params: dict, http) -> list[NormalizedEvent]:
    """A 200 with an empty body (2026-11-26, Thanksgiving) is transient, not an error: every configured team counts as not read, so the
    runner keeps their rows as they are and records a success with a warning (sports/runner.py). Any other body that does not parse still raises.

    Then, and only then, `jsonld_fallback_url` (owner 2026-12-02, same rule as the events parser's 2026-12-01): /events/ page 1, same host,
    never a /page/ address or ?eventDate=/?paged= (scrapers/event_sources.py _fallback_ok). Its games are written, but the teams still
    count as not read: page 1 covers only the next days, so a game it does not list is never missed or withdrawn on its account. A refusal
    or failure on the page leaves just the empty-feed warning (no second try)."""
    from scrapers.event_sources import _fallback_ok

    if params.get("format") == "jsonld_page":
        return fetch_pages(params, http)
    text = http.get_text(params["url"])
    if text.strip():
        return Fetched(parse_feed(text, params), identity_by_url=True)
    reason = "the feed answered with an empty body (transient; tried again next run)"
    events: list[NormalizedEvent] = []
    alt = params.get("jsonld_fallback_url")
    log = params.get("_log") or (lambda line: None)
    if alt and not _fallback_ok(alt, params["url"]):
        log(f"jsonld_fallback_url {alt!r} refused (other host, /page/ or ?eventDate=/?paged=)")
    elif alt:
        try:
            page = http.get_text(alt)
        except Exception as exc:  # noqa: BLE001 -- SourceSkipped (403/robots) or a failure: the page is a no this run
            reason += f"; JSON-LD page not read ({str(exc)[:80]})"
        else:
            if page.strip():
                events = parse_jsonld(page, params)  # the runner cuts a reason at 120 characters: this one stays under it
                reason = f"the feed answered with an empty body; {len(events)} game(s) read from the JSON-LD on page 1 instead"
    return Fetched(events, unread=[{"program": params["program"], "sport": t["sport"], "gender": t.get("gender"), "slug": t["name"],
                                    "reason": reason} for t in params["teams"]], identity_by_url=True)
