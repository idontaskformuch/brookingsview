"""Readers of Chicago clubs' own calendars for the evening register (owner 26 Dec 2026): Green Mill, Buddy Guy's Legends, Andy's Jazz Club,
Rosa's Lounge, and Schubas and Lincoln Hall (one calendar); round two: Hideout, Martyrs', Metro, Beat Kitchen and Subterranean. Run by scripts/refresh_club_calendars.py. The pages carry their programme as structured markup, so no model reads them; otherwise as
in Glasgow (scrapers/evening_register.py): PoliteFetcher, robots.txt, the venue's name on the page before every reading.

Kept: name, date, start times, venue, link, sold out. Never a description or an image.
 - the same artist several times one evening is one row with all start times; a set by another artist is its own row;
 - a set after midnight belongs to the evening before, as the club lists it: "24:30" on Saturday = 12:30 AM Sunday (site: lib/local-day.ts
   localInstantIso gives Sunday's instant);
 - no artist in the title (TBA, "New Years Eve 1st Seating"): the event's own page is read; an artist named there gives the row, at the time after
   "Showtimes" (the calendar has the time the tables open). Still none, or no start time: no row, and the reader says so (Calendar.left_out);
 - sold out only where the source says so. That tickets are left is never said."""
from __future__ import annotations

import html
import json
import re
from dataclasses import dataclass, field, replace
from datetime import date, datetime, timedelta, timezone
from typing import Callable
from urllib.parse import parse_qs, parse_qsl, urljoin, urlparse
from zoneinfo import ZoneInfo

from bs4 import BeautifulSoup

from scrapers.evening_register import HORIZON_DAYS, identity_check, parse_page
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
    why_not: str = ""  # why the row cannot be shown ("doors 21:00, no start time"); it has no times then


@dataclass
class Calendar:
    shows: list[Show] = field(default_factory=list)
    left_out: list[str] = field(default_factory=list)  # "2027-01-03 TBA: no artist"
    status: str = "ok"  # ok | flagged | skipped, as the register's venues
    reason: str = ""
    until: date | None = None  # the last day the pages list


_CLOSED = re.compile(r"\bclosed\b|\bopen for special events only\b|\bprivate (?:event|party)\b|\bcancell?ed\b|\bpostponed\b", re.I)
_NO_ARTIST = re.compile(r"^(?:tba|tbd|to be announced)\b|^new year'?s?'? eve (?:\d\w\w )?seating$|^late night holiday hangover$|\bkick-?off party$", re.I)


DAYS_NEEDED = 18  # the pages show 14 days, and the calendars are read every third or fourth day
ANDYS_FEED = "https://andysjazzclub.com/events/feed/"
ANDYS_FRONT = "https://andysjazzclub.com/"
ANDYS_MORE = "https://andysjazzclub.com/wp-admin/admin-ajax.php"
MAX_MORE = 30  # presses of "Load More" in one reading


class ReadFailed(Exception):
    def __init__(self, reason: str, status: str = "skipped"):
        super().__init__(reason)
        self.status = status


def _with(title: str) -> str:
    """'BUDDY GUY w/BOBBY RUSH', 'Andy Brown w/Special Guest'."""
    return re.sub(r"\bw/\s*", "with ", title, flags=re.I)


def _one_case(title: str) -> str:
    """The Green Mill and Legends write names in capitals with small words between ("HAPPY HOUR with CHRIS FOREMAN", "BUDDY GUY w/BOBBY RUSH"). Whole
    in capitals here, so the site's own rule (lib/evening-names.ts displayTitle) cases every word."""
    title = _with(title)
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


def on_event_page(text: str) -> tuple[str | None, str | None]:
    """(artist, start) in an event's own text: "... of the evening featuring Mario Abney & The Abney Effect." and "Showtimes: 8:30pm-9:45pm"."""
    _, plain = parse_page(text, None)
    who = next((m[1].strip() for m in re.finditer(r"(?:\bfeaturing|\bheadliner):?\s+([^.\n–]{2,70})", plain, re.I)
                if m[1][:1].isupper() and not _NO_ARTIST.search(m[1].strip())), None)
    at = re.search(r"\bshow\s?times?:\s*(.{4,9})", plain, re.I)
    return who, clock(at[1]) if at else None


def _collect(rows: list[Show], page_of: Callable[[str], str | None] = lambda url: None) -> Calendar:
    """One row per artist, venue and evening; what has no artist is left out and named. `page_of`: the text of an event's own page."""
    cal = Calendar(until=max((r.day for r in rows), default=None))
    by_key: dict[tuple, list[Show]] = {}
    for r in rows:
        if _NO_ARTIST.search(r.title) and (text := page_of(r.url)):
            who, at = on_event_page(text)
            r = replace(r, title=who or r.title, times=[_late(at)] if who and at else r.times)
        why = "closed" if _CLOSED.search(r.title) else "no artist" if _NO_ARTIST.search(r.title) else None if r.times and not r.why_not else r.why_not or "no start time"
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


def _andys_row(url: str, title: str, occurrence: str, time: str, venue: str) -> Show:
    start = clock(time)
    return Show(_with(_ANDYS_SET.sub("", _clean(title))), date.fromisoformat(occurrence), [_late(start)] if start else [], venue, url)


def andys(pages: list[tuple[str, str]], venue: str) -> list[Show]:
    """The feed (mec:startDate, mec:startHour), then what "Load More" on the front page answers. One entry per set: "Hans Luchs 1st Set", "Hans Luchs
    2nd Set", "Hans Luchs The Late Set"."""
    out, seen = [], set()
    for url, text in pages:
        if "<rss" in text[:500]:
            for item in re.findall(r"(?s)<item>(.*?)</item>", text):
                g = {k: (m[1].strip() if (m := re.search(rf"(?s)<{k}>(.*?)</{k}>", item)) else "") for k in ("title", "link", "mec:startDate", "mec:startHour")}
                link = html.unescape(g["link"])
                if re.fullmatch(r"\d{4}-\d\d-\d\d", g["mec:startDate"]) and link not in seen:
                    seen.add(link)
                    out.append(_andys_row(link, g["title"], g["mec:startDate"], g["mec:startHour"], venue))
            continue
        for art in _soup(text).select("article.mec-event-article"):
            a, t = art.select_one(".mec-event-title a[href]"), art.select_one(".mec-event-time")
            occ = parse_qs(urlparse(a["href"]).query).get("occurrence", [""])[0] if a else ""
            if not re.fullmatch(r"\d{4}-\d\d-\d\d", occ) or a["href"] in seen:
                continue
            seen.add(a["href"])
            out.append(_andys_row(urljoin(url, a["href"]), a.get_text(" "), occ, (t or art).get_text(" ").split("-")[0], venue))
    return out


def _andys_pages(venue: dict, fetcher: PoliteFetcher, today: date) -> list[tuple[str, str]]:
    """The feed has the next ten sets (three or four days). The rest is asked for as the front page's own "Load More" button does, three sets at a
    time from where the feed ends, until DAYS_NEEDED days are read; 30 seconds between requests, as its robots.txt asks (PoliteFetcher)."""
    front = _get(fetcher, ANDYS_FRONT)
    ident = identity_check(venue["name"], front, tuple(venue.get("aliases", ())))
    if not ident.ok:
        raise ReadFailed(ident.reason, "flagged")
    pages = [(ANDYS_FEED, _get(fetcher, ANDYS_FEED))]
    at = front.find("mecListView(")
    atts = re.search(r'\batts:\s*"([^"]*)"', front[at:]) if at >= 0 else None
    rows = andys(pages, venue["name"])
    if not atts or not rows:
        raise ReadFailed("the feed or the front page's list has changed")
    last = max(r.day for r in rows)
    end, offset = last.isoformat(), sum(r.day == last for r in rows)
    form = dict(parse_qsl(atts[1], keep_blank_values=True))
    for _ in range(MAX_MORE):
        if date.fromisoformat(end) > today + timedelta(days=DAYS_NEEDED):
            return pages
        got = fetcher.post(ANDYS_MORE, {**form, "action": "mec_list_load_more", "mec_start_date": end, "mec_offset": str(offset),
                                        "current_month_divider": "0", "apply_sf_date": "0"})
        if isinstance(got, Refused) or got.status != 200:
            raise ReadFailed(f"Load More: {got.reason if isinstance(got, Refused) else got.status}")
        answer = json.loads(got.text)
        if not answer.get("count"):
            return pages
        pages.append((ANDYS_FRONT, answer["html"]))
        end, offset = answer["end_date"], answer["offset"]
        if not answer.get("has_more_event"):
            return pages
    raise ReadFailed(f"Load More pressed {MAX_MORE} times and still short of {DAYS_NEEDED} days")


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
            start = clock(part(".tessera-showTime"))
            title = ", ".join(_clean(h.get_text(" ")) for h in c.select(".card-title"))  # every headliner: "Stuck, Cel Ray"
            sold = bool(re.search(r"sold.?out", part(".card-body") + part(".card-header"), re.I))
            out.append(Show(title, date(int(m[3]), int(m[1]), int(m[2])), [_late(start)] if start else [], c.get("data-venue") or venue,
                            urljoin(url, link["href"]), sold, _lh_group(title, part(".event-header"), c.get("data-tags", ""))))
    return out


# --- round two: Hideout, Martyrs', Metro, Beat Kitchen ------------------------------------------------------------------------------

_COMEDY = re.compile(r"\bcomedy\b|\bcomedians?\b|\bstand-?up\b|\bjokes\b", re.I)
_THEME_NIGHT = re.compile(r"\bdance party\b|\bnite\b|\bat the disco\b|\bdj (?:night|set)\b", re.I)
CLUB_DOORS_FROM = "20:30"  # doors and "show" at one time this late: people come to dance, nobody goes on stage then


def _group(title: str, doors: str | None, start: str | None) -> str:
    if _COMEDY.search(title):
        return COMEDY
    late = doors is not None and doors >= CLUB_DOORS_FROM and start in (None, doors)
    return CLUBS if late or _THEME_NIGHT.search(title) else MUSIC


def _dated(weekday: str | None, month: str, day: str, today: date) -> tuple[date | None, str]:
    """The next such date, for a list without years; and what is wrong when the weekday the source prints is not that date's."""
    for year in range(today.year, today.year + 5):  # 5: February 29
        try:
            d = datetime.strptime(f"{month[:3]} {day} {year}", "%b %d %Y").date()
        except ValueError:
            continue
        if d >= today:
            wrong = weekday and d.strftime("%a").lower() != weekday[:3].lower()
            return d, f"the source says {weekday}, {d:%b} {d.day} is a {d:%A}" if wrong else ""
    return None, ""


def _show(title: str, day: date, doors: str | None, start: str | None, venue: str, url: str, wrong: str = "", sold: bool = False, group: str | None = None) -> Show:
    why = wrong or ("" if start else f"doors {doors}, no start time" if doors else "")
    return Show(title, day, [_late(start)] if start and not why else [], venue, url, sold, group or _group(title, doors, start), why)


def hideout(pages: list[tuple[str, str]], venue: str, today: date) -> list[Show]:
    """The grid: each card has its date twice, with the show's start in the landscape half and the doors in the poster half (the half a visitor sees).
    The later one is the start, as "Doors: 7:00 pm / Show: 8:00 pm" on the event's page. "[Night 1]" and "[Late Show]" are not part of the name."""
    out = []
    for url, text in pages:
        for c in _soup(text).select(".uui-layout88_item"):
            head, link = c.select_one("h3"), c.select_one("a[href^='/shows/']")
            part = lambda name: _clean(e.get_text(" ")) if (e := c.select_one(name)) else ""  # noqa: B023, E731
            day, wrong = _dated(part(".event-day-name"), part(".event-month"), part(".event-day"), today) if part(".event-month") else (None, "")
            if not head or not link or day is None:
                continue
            clocks = sorted(t for e in c.select(".event-time-new") if (t := clock(e.get_text(" "))))
            start = clocks[-1] if len(clocks) == 2 else None  # one clock alone could be the doors
            title = re.sub(r"\s*\[(?:(?:night|day) \d+|late show|matinee)\]", "", _clean(head.get_text(" ")), flags=re.I)
            out.append(_show(title, day, clocks[0] if clocks else None, start, venue, urljoin(url, link["href"]), wrong,
                             bool(re.search(r"sold.?out", c.get_text(" "), re.I))))
    return out


_NOT_A_BAND = re.compile(r"^(?:click here|tickets on sale|featuring)\b", re.I)


def martyrs(pages: list[tuple[str, str]], venue: str, today: date) -> list[Show]:
    """"Sat, Dec 26th - Doors 8PM - Show 9PM - $25", "Sun, Dec 27 - 7pm - Tip the Band", "Jan, 3rd - Doors 2PM - Show 3PM": one clock without a word is the
    start; doors alone are not. The bands are links, to their own sites: the row links to its place in the calendar."""
    out = []
    for url, text in pages:
        for row in _soup(text).select(".views-row"):
            line = _clean(e.get_text(" ")) if (e := row.select_one(".views-field-field-show-schedule-value")) else ""
            m = re.match(r"(?:(Mon|Tue|Wed|Thu|Fri|Sat|Sun)\w*,\s*)?([A-Z][a-z]{2,8})\.?,?\s+(\d{1,2})(?:st|nd|rd|th)?\b", line)
            day, wrong = _dated(m[1], m[2], m[3], today) if m else (None, "")
            title = ""
            for a in row.select(".views-field-field-show-bands-nid td"):
                name = re.sub(r"\s*\(\d+ sets!?\)", "", _with(_clean(a.get_text(" "))), flags=re.I)
                if name and not _NOT_A_BAND.search(name):  # "Julia Morrison" + "plays Joni Mitchell ..." is one name
                    title += (" " if name[0].islower() else ", ") * bool(title) + name
            if day is None or not title:
                continue
            rest = line[m.end():]
            doors, show = re.search(r"\bdoors\b\D{0,8}([\d:]+\s*[ap]m)", rest, re.I), re.search(r"\bshow\s+([\d:]+\s*[ap]m)", rest, re.I)
            start = clock(show[1]) if show else None if doors else clock(rest)
            anchor = row.select_one("[id^=teaser-line-]")
            out.append(_show(title, day, clock(doors[1]) if doors else None, start, venue, f"{url}#{anchor['id']}" if anchor else url, wrong,
                             bool(re.search(r"sold.?out", line, re.I))))
    return out


def metro(pages: list[tuple[str, str]], venue: str, today: date) -> list[Show]:
    """The same list as Legends', with the room on every card: Metro's own, and shows it puts on elsewhere (config `rooms`, `rooms_elsewhere`)."""
    out = []
    for url, text in pages:
        for w in _soup(text).select(".rhpSingleEvent"):
            part = lambda sel: _clean(e.get_text(" ")) if (e := w.select_one(sel)) else ""  # noqa: B023, E731
            m, link = re.match(r"(\w{3}), (\w{3}) (\d{1,2})$", part("#eventDate")), w.select_one("a.url[href]")
            day, wrong = _dated(m[1], m[2], m[3], today) if m else (None, "")
            if day is None or not link or not part("h2"):
                continue
            times = part(".rhp-event__time--list")
            clocks = {k.lower(): clock(v) for k, v in re.findall(r"(doors|show):\s*([\d:]+\s*[ap]m)", times, re.I)}
            room, doors, start = part(".rhpVenueContent") or venue, clocks.get("doors"), clocks.get("show")
            cta = w.select_one(".rhp-event-cta")
            group = CLUBS if re.search(r"^all-building event$|^smart ?bar$", room, re.I) else None
            out.append(_show(part("h2"), day, doors, start, room, urljoin(url, link["href"]), wrong,
                             bool(cta and re.search(r"sold.?out", cta.get_text(" ") + " ".join(cta.get("class", [])), re.I)), group))
    return out


def _opendate_event(plain: str) -> tuple[str | None, str | None]:
    """(doors, start) in the text of an event's own page: "Doors 6:30 PM", "Show 7:30 PM"."""
    at = {k: clock(m[1]) for k in ("Doors", "Show") if (m := re.search(rf"\b{k} (\d{{1,2}}:\d\d [AP]M)", plain))}
    return at.get("Doors"), at.get("Show")


def opendate(pages: list[tuple[str, str]], venue: str) -> list[Show]:
    """Beat Kitchen and Subterranean, one kind of site. The list's clock is the doors, under no word; the start stands on each event's own page, read in
    _pages for the days we need. A page with the doors only: the start is the same time (owner 26 Dec 2026; the front pages print both then, "Doors:
    11:00 AM / Show: 11:00 AM"). An event without its page here (later than that) is not returned."""
    by_url, out = dict(pages[1:]), []
    for url, text in pages[:1]:
        for a in _soup(text).select('a[href^="/shows/"]'):
            link = urljoin(url, a["href"])
            if link not in by_url:
                continue
            page = _soup(by_url.pop(link))
            plain = " ".join(page.get_text(" ").split())
            m = re.search(r"\bDate (\w+day), (\w+) (\d{1,2}), (\d{4})", plain)
            if not m or not page.select_one("h1"):
                continue
            day = datetime.strptime(f"{m[2]} {m[3]} {m[4]}", "%B %d %Y").date()
            wrong = "" if f"{day:%A}" == m[1] else f"the source says {m[1]}, {day:%b} {day.day} is a {day:%A}"
            doors, start = _opendate_event(plain)
            out.append(_show(_clean(page.select_one("h1").get_text(" ")), day, doors, start or doors, venue, link, wrong,
                             bool(re.search(r"\bsold.?out\b", plain, re.I))))
    return out


_OPENDATE_LINK = re.compile(r"-([a-z]+-\d\d-\d{4})-\d+/$")


def _opendate_pages(venue: dict, fetcher: PoliteFetcher, today: date) -> list[tuple[str, str]]:
    front = _get(fetcher, venue["url"])
    ident = identity_check(venue["name"], front, tuple(venue.get("aliases", ())))
    if not ident.ok:
        raise ReadFailed(ident.reason, "flagged")
    pages = [(venue["url"], front)]
    for href in dict.fromkeys(a["href"] for a in _soup(front).select('a[href^="/shows/"]')):
        m = _OPENDATE_LINK.search(href)
        if m and today <= datetime.strptime(m[1], "%B-%d-%Y").date() <= today + timedelta(days=DAYS_NEEDED):
            pages.append((urljoin(venue["url"], href), _get(fetcher, urljoin(venue["url"], href))))
    return pages


READERS: dict[str, Callable] = {"green_mill": green_mill, "legends": legends, "andys": andys, "rosas": rosas, "lincoln_hall": lincoln_hall,
                                "hideout": hideout, "martyrs": martyrs, "metro": metro, "opendate": opendate}
NEEDS_TODAY = ("legends", "hideout", "martyrs", "metro")  # lists without a year


def _get(fetcher: PoliteFetcher, url: str) -> str:
    got = fetcher.get(url)
    if isinstance(got, Refused):
        raise ReadFailed(got.reason, "flagged" if got.redirected_to else "skipped")
    if got.status != 200 or got.cut:
        raise ReadFailed("page larger than the size cap" if got.cut else f"page answered {got.status or 'nothing'}")
    if got.llm_excluded:
        raise ReadFailed("robots.txt names an AI crawler")
    return got.text


def _pages(venue: dict, fetcher: PoliteFetcher, today: date) -> list[tuple[str, str]]:
    if venue["reader"] == "andys":
        return _andys_pages(venue, fetcher, today)
    if venue["reader"] == "opendate":
        return _opendate_pages(venue, fetcher, today)
    pages: list[tuple[str, str]] = []
    url: str | None = venue["url"]
    while url:
        text = _get(fetcher, url)
        ident = identity_check(venue["name"], text, tuple(venue.get("aliases", ())))
        if not ident.ok:
            raise ReadFailed(ident.reason, "flagged")
        pages.append((url, text))
        url = green_mill_next(text, url) if venue["reader"] == "green_mill" and len(pages) < 2 else None
    return pages


def read_calendar(venue: dict, fetcher: PoliteFetcher, today: date) -> Calendar:
    """robots -> fetch -> the venue's name on the page -> read. A page that answers without a single entry is 'skipped' (the markup changed), so an
    empty reading never looks like a club without shows. `rooms`: the rooms of a shared calendar that are this venue's."""
    try:
        pages = _pages(venue, fetcher, today)
    except ReadFailed as exc:
        return Calendar(status=exc.status, reason=str(exc))
    rows = READERS[venue["reader"]](pages, venue["name"], *((today,) if venue["reader"] in NEEDS_TODAY else ()))
    if not rows:
        return Calendar(status="skipped", reason="no entries found: the page's markup has changed")
    unknown: list[str] = []
    if rooms := venue.get("rooms"):
        if "rooms_elsewhere" in venue:  # a room nobody has placed yet is named, never dropped in silence
            unknown = [f"{r.day} {r.title}: at {r.venue}, a place we have no address for" for r in rows if r.venue not in [*rooms, *venue["rooms_elsewhere"]]]
        rows = [replace(r, venue=venue["name"]) for r in rows if r.venue in rooms]
    near = {r.url for r in rows if today <= r.day <= today + timedelta(days=DAYS_NEEDED)}

    def page_of(url: str) -> str | None:
        got = fetcher.get(url) if url in near else None
        return got.text if got and not isinstance(got, Refused) and got.status == 200 and not got.llm_excluded else None

    cal = _collect([r for r in rows if today <= r.day <= today + timedelta(days=HORIZON_DAYS)], page_of)
    cal.left_out += unknown
    fixes, groups, hidden = venue.get("title_fixes", {}), venue.get("groups", {}), venue.get("not_shown", {})
    for s in cal.shows:
        s.group = groups.get(s.title, s.group)
        if s.title in hidden:
            cal.left_out.append(f"{s.day} {s.title}: {hidden[s.title]}")
    cal.shows = [s for s in cal.shows if s.title not in hidden]
    for s in cal.shows:
        s.title = fixes.get(s.title, s.title)
    return cal


def chicago_today(now: datetime | None = None) -> date:
    return (now or datetime.now(timezone.utc)).astimezone(TZ).date()
