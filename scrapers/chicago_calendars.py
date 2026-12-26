"""Readers of five Chicago clubs' own calendars for the evening register (owner 26 Dec 2026): Green Mill, Buddy Guy's Legends, Andy's Jazz Club,
Rosa's Lounge, Schubas and Lincoln Hall (one calendar). The pages carry their programme as structured markup, so no model reads them; otherwise as
in Glasgow (scrapers/evening_register.py): PoliteFetcher, robots.txt, the venue's name on the page before every reading.

Kept: name, date, start times, venue, link, sold out. Never a description or an image.
 - the same artist several times one evening is one row with all start times; a set by another artist is its own row;
 - a set after midnight belongs to the evening before, as the club lists it: "24:30" on Saturday = 12:30 AM Sunday (site: lib/local-day.ts
   localInstantIso gives Sunday's instant);
 - no artist (TBA, "New Years Eve 1st Seating") or no start time: no row, and the reader says so (Calendar.left_out)."""
from __future__ import annotations

import html
import json
import re
from dataclasses import dataclass, field
from datetime import date, datetime, timedelta, timezone
from typing import Callable
from urllib.parse import parse_qs, urljoin, urlparse
from zoneinfo import ZoneInfo

from bs4 import BeautifulSoup

from scrapers.evening_register import HORIZON_DAYS, identity_check
from scrapers.polite_fetch import PoliteFetcher, Refused

TZ = ZoneInfo("America/Chicago")
MUSIC, ARTS, COMEDY, CLUBS, FAMILY = "Live music", "Arts", "Comedy & shows", "Clubs & late", "Family"


@dataclass
class Show:
    title: str
    day: date  # the evening it belongs to
    times: list[str]  # HH:MM ascending; 24:00-28:59 = after midnight, the same evening
    venue: str
    url: str
    sold_out: bool = False
    group: str = MUSIC


@dataclass
class Calendar:
    shows: list[Show] = field(default_factory=list)
    left_out: list[str] = field(default_factory=list)  # "2027-01-03 TBA: no artist"
    status: str = "ok"  # ok | flagged | skipped, as the register's venues
    reason: str = ""
    until: date | None = None  # the last day the pages list


_CLOSED = re.compile(r"\bclosed\b|\bopen for special events only\b|\bprivate (?:event|party)\b", re.I)
_NO_ARTIST = re.compile(r"^(?:tba|tbd|to be announced)\b|^new year'?s?'? eve (?:\d\w\w )?seating$|^late night holiday hangover$|\bkick-?off party$", re.I)


def _one_case(title: str) -> str:
    """The Green Mill and Legends write names in capitals with small words between ("HAPPY HOUR with CHRIS FOREMAN", "BUDDY GUY w/BOBBY RUSH"). Whole
    in capitals here, so the site's own rule (lib/evening-names.ts displayTitle) cases every word."""
    title = re.sub(r"\bw/\s*", "with ", title, flags=re.I)
    title = re.sub(r"\bnew years eve\b", "NEW YEAR'S EVE", title, flags=re.I)
    return title.upper() if re.search(r"\b[A-Z]{3,} [A-Z&]{1,}\b", title) else title


def _soup(text: str) -> BeautifulSoup:
    return BeautifulSoup(text, "lxml")


def _clean(s: str) -> str:
    return " ".join(html.unescape(s).split())


def clock(text: str) -> str | None:
    """'9 pm', '8:00PM', '12:30am' -> 'HH:MM'; None when there is no am/pm."""
    m = re.search(r"\b(\d{1,2})(?::(\d\d))?\s*([ap])\.?m\b", text, re.I)
    if not m or not 1 <= int(m[1]) <= 12:
        return None
    return f"{int(m[1]) % 12 + (12 if m[3].lower() == 'p' else 0):02d}:{m[2] or '00'}"


def _late(hhmm: str) -> str:
    """An hour before 5 AM in a club's evening is after midnight: 00:30 -> 24:30."""
    return f"{int(hhmm[:2]) + 24}{hhmm[2:]}" if int(hhmm[:2]) < 5 else hhmm


def _collect(rows: list[Show]) -> Calendar:
    """One row per artist, venue and evening; what has no artist is left out and named."""
    cal = Calendar(until=max((r.day for r in rows), default=None))
    by_key: dict[tuple, list[Show]] = {}
    for r in rows:
        why = "closed" if _CLOSED.search(r.title) else "no artist" if _NO_ARTIST.search(r.title) else None if r.times else "no start time"
        if why:
            cal.left_out.append(f"{r.day} {r.title}: {why}")
        else:
            by_key.setdefault((r.day, r.venue, r.title.casefold()), []).append(r)
    for same in by_key.values():
        first = min(same, key=lambda r: r.times[0])
        cal.shows.append(Show(first.title, first.day, sorted({t for r in same for t in r.times}), first.venue, first.url,
                              all(r.sold_out for r in same), first.group))
    cal.shows.sort(key=lambda s: (s.day, s.times[0], s.title))
    return cal


# --- one reader per calendar ---------------------------------------------------------------------------------------------------

_GM_TIME = re.compile(r"^\(([^)]*)\)\s*")


def green_mill(pages: list[tuple[str, str]], venue: str) -> list[Show]:
    """The start stands in the title, "(12:30am - 4 am) RIGHTEOUS ROOSTER ORGAN TRIO"; the calendar's own field says 11:59pm for every set after
    midnight. The date is the calendar link's (dates=20261226T...): a day's cell links to its date only when it has several shows."""
    out, seen = [], set()
    for _, text in pages:
        for li in _soup(text).select("td[class^=eventful] li"):
            a, cal = li.find("a", href=True), li.select_one('a[href*="google.com/calendar"]')
            m = re.search(r"dates=(\d{8})T", cal["href"]) if cal else None
            if not a or not m or (a["href"], m[1]) in seen:
                continue
            seen.add((a["href"], m[1]))
            raw, field_time = _clean(a.get_text(" ")), clock(li.select_one("#caltime").get_text(" ") if li.select_one("#caltime") else "")
            span = _GM_TIME.match(raw)
            title = _GM_TIME.sub("", raw)
            start = clock(span[1].split("-")[0]) if span else None
            if start is None and field_time != "23:59":  # "(8-12:30)" has no am/pm: the calendar's own field, but not its 11:59pm
                start = field_time
            group = ARTS if re.search(r"\bpaper machete\b|\bpoetry\b", title, re.I) else MUSIC
            out.append(Show(_one_case(title), datetime.strptime(m[1], "%Y%m%d").date(), [_late(start)] if start else [], venue, a["href"], False, group))
    return out


def green_mill_next(page: str, url: str) -> str | None:
    """The calendar shows one month; the link to the next one."""
    a = _soup(page).select_one("a.em-calnav-next[href]")
    return urljoin(url, a["href"]) if a else None


def legends(pages: list[tuple[str, str]], venue: str, today: date) -> list[Show]:
    """"Sat, Jan 02" without a year: the next such date, and the weekday must fit."""
    out = []
    for url, text in pages:
        for w in _soup(text).select(".rhpSingleEvent"):
            head, link, when = w.select_one("h2"), w.select_one("a.url[href]"), w.select_one("#eventDate")
            m = re.match(r"(\w{3}), (\w{3}) (\d{1,2})$", _clean(when.get_text(" ")) if when else "")
            if not head or not link or not m:
                continue
            day = next((d for y in (today.year, today.year + 1) if (d := datetime.strptime(f"{m[2]} {m[3]} {y}", "%b %d %Y").date()) >= today
                        and d.strftime("%a") == m[1]), None)
            if day is None:
                continue
            # "Doors: 5 pm / Show: 9 pm": the show; without the word there is no start time
            t = w.select_one(".rhp-event__time--list")
            show = re.search(r"show:?\s*(.*)", _clean(t.get_text(" ")), re.I) if t else None
            start = clock(show[1]) if show else None
            cta = w.select_one(".rhp-event-cta")
            out.append(Show(_one_case(_clean(head.get_text(" "))), day, [start] if start else [], venue, urljoin(url, link["href"]),
                            bool(cta and re.search(r"sold.?out", cta.get_text(" ") + " ".join(cta.get("class", [])), re.I))))
    return out


_ANDYS_SET = re.compile(r"^(?:1st|2nd|3rd) set with |[\s,–-]+(?:1st|2nd|3rd|the late|late)\s+set$", re.I)


def andys(pages: list[tuple[str, str]], venue: str) -> list[Show]:
    """One entry per set: "Hans Luchs 1st Set", "Hans Luchs 2nd Set", "Hans Luchs The Late Set"."""
    out, seen = [], set()
    for url, text in pages:
        for art in _soup(text).select("article.mec-event-article"):
            a, t = art.select_one(".mec-event-title a[href]"), art.select_one(".mec-event-time")
            occ = parse_qs(urlparse(a["href"]).query).get("occurrence", [""])[0] if a else ""
            if not re.fullmatch(r"\d{4}-\d\d-\d\d", occ) or a["href"] in seen:
                continue
            seen.add(a["href"])
            start = clock(t.get_text(" ").split("-")[0]) if t else None
            title = _ANDYS_SET.sub("", _clean(a.get_text(" ")))
            out.append(Show(title, date.fromisoformat(occ), [_late(start)] if start else [], venue, urljoin(url, a["href"])))
    return out


def rosas(pages: list[tuple[str, str]], venue: str) -> list[Show]:
    """The page's JSON-LD, one entry per seating. 11:59 PM is the calendar's mark for a night without a show."""
    out = []
    for url, text in pages:
        soup = _soup(text)
        gone = {a["href"].rsplit("/", 1)[-1] for a in soup.select('a[href*="/shows/"]') if re.search(r"sold.?out", a.get_text(" "), re.I)}
        # one seating listed twice (31 Dec 2026, 9:30 PM): the one whose button still sells
        off = {a["href"].rsplit("/", 1)[-1] for a in soup.select('a.inactive[href*="/shows/"]')}
        block_rows: list[tuple[bool, Show]] = []
        for block in soup.find_all("script", type="application/ld+json"):
            for e in json.loads(block.string or "{}", strict=False).get("Events", []):
                at = datetime.fromisoformat(e["startDate"].replace("Z", "+00:00")).astimezone(TZ)
                title = re.sub(r"\s*[–-]\s*\d{1,2}(?::\d\d)?\s*[AP]M$", "", _clean(e["name"]))
                start = None if (at.hour, at.minute) == (23, 59) else f"{at:%H:%M}"
                day = at.date() - timedelta(days=1) if at.hour < 5 else at.date()
                sid = e["url"].rsplit("/", 1)[-1]
                block_rows.append((sid in off, Show(title, day, [_late(start)] if start else [], venue, urljoin(url, e["url"]), sid in gone)))
        out += [s for _, s in sorted(block_rows, key=lambda x: x[0])]
    return out


def _lh_group(title: str, header: str, tags: str) -> str:
    if re.search(r"\bcomedy\b", f"{header} {tags}", re.I) or re.search(r"\bpodcast\b", title, re.I):
        return COMEDY
    if re.search(r"\bbaby rave\b", title, re.I):
        return FAMILY
    if re.search(r"meetmeupstairs", tags, re.I) or re.search(r"\blistening bar\b|^dj\b", title, re.I):
        return CLUBS  # DJ nights in the room upstairs, records, no band
    return MUSIC


def lincoln_hall(pages: list[tuple[str, str]], venue: str) -> list[Show]:
    """Three rooms in one list; each card names its room: "Schubas", "Schubas (Upstairs)", "Lincoln Hall"."""
    out = []
    for url, text in pages:
        soup = _soup(text)
        when = {m[1]: m[2] for m in re.finditer(r'"id": (\d+),\s*"eventDate": "([^"]*)"', text)}
        for c in soup.select(".tessera-show-card"):
            part = lambda sel: _clean(e.get_text(" ")) if (e := c.select_one(sel)) else ""  # noqa: B023, E731
            m = re.match(r"(\d\d)/(\d\d)/(\d{4})", when.get(c.get("id", ""), ""))
            link = c.select_one("a[href*='/shows/']")
            if not m or not link:
                continue
            start, title = clock(part(".tessera-showTime")), part(".card-title")
            sold = bool(re.search(r"sold.?out", part(".card-body") + part(".card-header"), re.I))
            out.append(Show(title, date(int(m[3]), int(m[1]), int(m[2])), [_late(start)] if start else [], c.get("data-venue") or venue,
                            urljoin(url, link["href"]), sold, _lh_group(title, part(".event-header"), c.get("data-tags", ""))))
    return out


READERS: dict[str, Callable] = {"green_mill": green_mill, "legends": legends, "andys": andys, "rosas": rosas, "lincoln_hall": lincoln_hall}


def read_calendar(venue: dict, fetcher: PoliteFetcher, today: date) -> Calendar:
    """robots -> fetch -> the venue's name on the page -> read. A page that answers without a single entry is 'skipped' (the markup changed), so an
    empty reading never looks like a club without shows."""
    pages: list[tuple[str, str]] = []
    url: str | None = venue["url"]
    while url:
        got = fetcher.get(url)
        if isinstance(got, Refused):
            return Calendar(status="flagged" if got.redirected_to else "skipped", reason=got.reason)
        if got.status != 200 or got.cut:
            return Calendar(status="skipped", reason="page larger than the size cap" if got.cut else f"page answered {got.status or 'nothing'}")
        if got.llm_excluded:
            return Calendar(status="skipped", reason="robots.txt names an AI crawler")
        ident = identity_check(venue["name"], got.text, tuple(venue.get("aliases", ())))
        if not ident.ok:
            return Calendar(status="flagged", reason=ident.reason)
        pages.append((got.final_url, got.text))
        url = green_mill_next(got.text, url) if venue["reader"] == "green_mill" and len(pages) < 2 else None
    args = (today,) if venue["reader"] == "legends" else ()
    rows = READERS[venue["reader"]](pages, venue["name"], *args)
    if not rows:
        return Calendar(status="skipped", reason="no entries found: the page's markup has changed")
    cal = _collect([r for r in rows if today <= r.day <= today + timedelta(days=HORIZON_DAYS)])
    fixes = venue.get("title_fixes", {})
    for s in cal.shows:
        s.title = fixes.get(s.title, s.title)
    return cal


def chicago_today(now: datetime | None = None) -> date:
    return (now or datetime.now(timezone.utc)).astimezone(TZ).date()
