"""/help/ step 1b (owner 2026-11-27): deterministic parsers, one per confirmed source (spec .claude/specs/help-resources.md, sources
in help-resources-phase0-report.md). No language model reads these pages: jacks-cupboard (sdstate.edu) is llm_excluded, and the rest
follow the same path so the freshness job (1c) can re-run them unchanged.

Each parser reads the page bytes (as PoliteFetcher returned them) and returns Parsed rows: a HelpEntry (db/help_places.py) plus the
schedule split the way place_hours stores it. A page whose layout no longer matches raises ParseError (1c: status `changed`).

    weekly  (day_of_week 0 = Sunday, "HH:MM", "HH:MM")      a plain week
    dates   (date, opens | None, closes | None)               dated open days, today .. today + WINDOW_DAYS (decision 3); a source
                                                              that gives days but no clock time keeps None (never a guessed time)
    closed  (date, reason)                                    -> place_hours_exceptions, from today on

parse() adds the publish / queue / reject decision (help_places.publish_decision, the town rule included) against the source
page's own text. Nothing here writes to a database.

    python -m scrapers.help_sources --dry-run            # every source from its 2026-11-27 fixture; DB read-only; prints per town
"""
from __future__ import annotations

import argparse
import calendar
import codecs
import functools
import html as _html
import json
import re
import sys
from dataclasses import dataclass, field, replace
from datetime import date, datetime, timedelta
from pathlib import Path
from typing import Callable

from db import help_places as hp
from scrapers.parsers.sdsu_events_v1 import resolve_year

ROOT = Path(__file__).resolve().parent.parent
FIXTURES = ROOT / "tests" / "fixtures" / "help_sources_2026-11-27"
CHICAGO_FIXTURES = "../help_sources_chicago_2026-12-26/"   # under FIXTURES; the pages' text and tags only (scripts/save_help_page.py)
WINDOW_DAYS = 56   # decision 3: dated rows 8 weeks ahead
DAYS = ("sun", "mon", "tue", "wed", "thu", "fri", "sat")
_ORDINALS = {"1st": 1, "2nd": 2, "3rd": 3, "4th": 4, "5th": 5}


class ParseError(Exception):
    """The page no longer has the layout the parser was written for."""


@dataclass(frozen=True)
class Parsed:
    entry: hp.HelpEntry
    weekly: tuple = ()
    dates: tuple = ()
    closed: tuple = ()
    hours_text: str | None = None   # the schedule lines verbatim, for the card's fallback and the owner's review
    review: str | None = None       # set -> queued for the owner, never published
    role: str | None = None         # 'warm_space' on a place we may already have (decision 2)
    page_text: str = ""
    decision: str = ""
    why: str = ""


@dataclass(frozen=True)
class Source:
    id: str
    town_id: str
    url: str
    kind: str
    parser: Callable
    fixtures: dict = field(default_factory=dict)   # url -> file name in FIXTURES (the page as fetched 2026-11-27)
    waits: str | None = None   # the terms that say no: the source is in WAITING, not in SOURCES, until the owner says the place has said yes


# --- text ------------------------------------------------------------------------------------------------------------------------
def _cp1252(err: UnicodeDecodeError):
    return err.object[err.start:err.end].decode("cp1252", errors="replace"), err.end


codecs.register_error("help_cp1252", _cp1252)


def decode(body: bytes) -> str:
    """UTF-8, with stray cp1252 bytes (moval.gov's en dashes) read as cp1252 instead of U+FFFD."""
    return body.decode("utf-8", errors="help_cp1252")


def _strip(fragment: str) -> str:
    text = _html.unescape(re.sub(r"(?s)<[^>]+>", " ", fragment)).replace("\xa0", " ").replace("​", "")
    return re.sub(r"\s+", " ", text).strip()


def lines(html: str) -> list[str]:
    """The page's visible text, one line per block. Unlike watch_sources.page_text it keeps <header>/<footer>: an operator's
    street address is often only in the footer."""
    raw = re.sub(r"(?is)<(script|style|noscript)\b[^>]*>.*?</\1>", " ", html)
    raw = re.sub(r"(?i)<br\s*/?>|</(p|div|li|tr|h\d|td|th|section|ul)>", "\n", raw)
    text = _html.unescape(re.sub(r"(?s)<[^>]+>", " ", raw)).replace("\xa0", " ").replace("​", "")
    return [ln for ln in (re.sub(r"[ \t\r\f\v]+", " ", x).strip() for x in text.split("\n")) if ln]


def source_text(body: bytes) -> str:
    return "\n".join(lines(decode(body)))


def slugify(text: str) -> str:
    return re.sub(r"[^a-z0-9]+", "-", text.casefold().replace("’", "").replace("'", "")).strip("-")


# --- times, days, dates ----------------------------------------------------------------------------------------------------------
_T = r"(?:noon|\d{1,2}(?:[:.]\s?\d{2})?\s*(?:[ap]\.?\s?m\b\.?)?)"
_RANGE = re.compile(rf"({_T})\s*(?:[-–—]|to)\s*({_T})", re.I)


def _clock(text: str) -> tuple[int, int, str | None]:
    t = text.strip().casefold()
    if t == "noon":
        return 12, 0, "p"
    m = re.fullmatch(r"(\d{1,2})(?:[:.]\s?(\d{2}))?\s*(?:([ap])\.?\s?m\.?)?", t)
    if not m:
        raise ParseError(f"not a time: {text!r}")
    return int(m.group(1)), int(m.group(2) or 0), m.group(3)


def _to24(h: int, mi: int, ap: str | None) -> tuple[int, int]:
    if ap == "p":
        return h % 12 + 12, mi
    if ap == "a":
        return h % 12, mi
    return h, mi


def parse_time(text: str) -> str:
    h, mi = _to24(*_clock(text))
    return f"{h:02d}:{mi:02d}"


def parse_range(text: str) -> tuple[str, str] | None:
    """The first "opens - closes" in `text`. A start without am/pm takes the end's ("3-6 p.m." = 15:00-18:00) unless that puts it
    after the end ("11-1 pm")."""
    m = _RANGE.search(text)
    if not m:
        return None
    (h1, m1, a1), (h2, m2, a2) = _clock(m.group(1)), _clock(m.group(2))
    end = _to24(h2, m2, a2)
    start = _to24(h1, m1, a1 or a2)
    if a1 is None and a2 is not None and start > end:
        start = _to24(h1, m1, "a")
    return f"{start[0]:02d}:{start[1]:02d}", f"{end[0]:02d}:{end[1]:02d}"


def _day(token: str) -> int | None:
    t = token.casefold()[:3]
    return DAYS.index(t) if t in DAYS else None


_DAY_WORD = (r"\b(?:sun(?:days?)?|mon(?:days?)?|tue(?:s(?:days?)?)?|wed(?:nesdays?)?|thu(?:r(?:s(?:days?)?)?)?|fri(?:days?)?"
             r"|sat(?:urdays?)?)\b\.?")   # not "month"


def days_in(text: str, *, dash_is_list: bool = False) -> list[int]:
    """Days named in `text`. "Mon. - Fri." / "Monday – Wednesday" / "Sat. - Sun." are ranges (wrapping past Saturday);
    "Tuesdays and Wednesdays" / "Monday & Tuesday" are lists. dash_is_list: the page joins a list with dashes
    ("Monday - Wednesday - Friday", Brookings County Food Pantry)."""
    found = [(m.start(), m.end(), _day(m.group(0))) for m in re.finditer(_DAY_WORD, text, re.I)]
    out: list[int] = []
    i = 0
    while i < len(found):
        s, e, d = found[i]
        if (not dash_is_list and i + 1 < len(found)
                and re.fullmatch(r"\s*(?:[-–—]|to|through)\s*", text[e:found[i + 1][0]], re.I)):
            end = found[i + 1][2]
            k = d
            while True:
                out.append(k)
                if k == end:
                    break
                k = (k + 1) % 7
            i += 2
            continue
        out.append(d)
        i += 1
    return list(dict.fromkeys(out))


def _nth_weekday(year: int, month: int, weekday: int, n: int) -> date | None:
    """n-th weekday (0 = Sunday) of the month, None when the month has no such day (a 5th)."""
    py = (weekday - 1) % 7  # Python: Monday = 0
    first = date(year, month, 1)
    d = first + timedelta(days=(py - first.weekday()) % 7 + 7 * (n - 1))
    return d if d.month == month else None


def monthly_dates(rule: str, start: date, days: int = WINDOW_DAYS) -> list[date] | None:
    """Dates of a monthly pattern ("Every 2nd and 4th Saturday", "the 2nd Thursday of the month") in [start, start + days).
    None when the rule cannot be placed: "every other Monday" has no anchor on the page."""
    if re.search(r"every other", rule, re.I):
        return None
    ords = [_ORDINALS[o] for o in re.findall(r"\b(1st|2nd|3rd|4th|5th)\b", rule)]
    wd = days_in(rule)
    if not ords or len(wd) != 1:
        return None
    end = start + timedelta(days=days)
    out = []
    y, m = start.year, start.month
    while date(y, m, 1) < end:
        for n in ords:
            d = _nth_weekday(y, m, wd[0], n)
            if d and start <= d < end:
                out.append(d)
        y, m = (y + 1, 1) if m == 12 else (y, m + 1)
    return sorted(out)


_MONTHS = {name.casefold(): i for i, name in enumerate(calendar.month_name) if name}


def resolve_date(month: int, day: int, weekday: str, today: date) -> date | None:
    """A date the page gives without a year ("Thursday, November 26th"): the year, nearest today, whose date falls on the
    weekday the page names. None when no year in today.year-1 .. today.year+1 fits (the page contradicts itself)."""
    want = _day(weekday)
    fits = []
    for y in (today.year - 1, today.year, today.year + 1):
        try:
            d = date(y, month, day)
        except ValueError:
            continue
        if (d.weekday() + 1) % 7 == want:
            fits.append(d)
    return min(fits, key=lambda d: abs((d - today).days)) if fits else None


def _in_window(d: date, today: date) -> bool:
    return today <= d < today + timedelta(days=WINDOW_DAYS)


def _week(days: list[int], opens: str, closes: str) -> list[tuple]:
    return [(d, opens, closes) for d in days]


def _sorted_week(rows) -> tuple:
    return tuple(sorted(set(rows), key=lambda r: (r[0], r[1])))


def _find(pattern: str, text: str, what: str, flags=0) -> re.Match:
    m = re.search(pattern, text, flags)
    if not m:
        raise ParseError(f"{what} not found")
    return m


def _entry(src: Source, name: str, category: str, requirements=(), zips: str | None = None, **kw) -> hp.HelpEntry:
    """The address is the street only (owner 2026-11-27). `requirements`: the source text about who can come / what to bring; the
    card shows only the labels it matches (hp.REQUIREMENT_LABELS), the matched text is kept as evidence."""
    sources = tuple(s for s in requirements if s)
    labels, evidence = hp.requirement_labels(sources)
    if zips:   # the page's sentence that limits who can come by ZIP code: first on the card
        labels = (hp.zip_label(re.findall(r"\b\d{5}\b", zips)), *labels)
        evidence = (zips, *(e for e in evidence if e != zips))
    return hp.HelpEntry(town_id=src.town_id, slug=kw.pop("slug", None) or slugify(name), name=name, category=category,
                        source_url=src.url, source_kind=src.kind, address=kw.get("street_address"),
                        requirements_note="; ".join(labels) or None, requirements_evidence="\n".join(evidence) or None,
                        requirement_sources=sources, **kw)


def _sentence_with(pattern: str, text: str) -> str | None:
    """The sentence of `text` that matches `pattern`, verbatim; None when there is none."""
    return next((s for s in re.split(r"(?<=[.!?])\s+", text) if re.search(pattern, s, re.I)), None)


# --- Trussell Trust foodbank template (Glasgow SW, NE, NW) ------------------------------------------------------------------------
_POSTCODE = re.compile(r"^G\d{1,2}\s?\d[A-Z]{2}$")


def _trussell(src: Source, pages: dict, today: date) -> list[Parsed]:
    html = decode(pages[src.url])
    org = _strip(_find(r"<title>[^|<]*\|\s*([^<]+?)\s*</title>", html, "title").group(1))
    notice = _strip(_find(r'block--notice__description">(.*?)</div>', html, "referral notice", re.S).group(1))
    voucher = [s for s in re.split(r"(?<=\.)\s+", notice) if "voucher" in s.casefold()]
    requirement = next((s for s in voucher if re.search(r"\bneed\b", s)), voucher[0] if voucher else None)
    if requirement:
        requirement = re.sub(r"^(?:Yes|No)\s*-\s*", "", requirement).strip()
    blocks = re.split(r'<div class="\[ location\s+location--\w+ \][^"]*"', html)[1:]   # --small (SW, NE), --hero (NW)
    if not blocks:
        raise ParseError("no location blocks")
    out, seen = [], set()
    for b in blocks:
        heading = _strip(_find(r'location__heading[^>]*>(.*?)</h\d>', b, "centre heading", re.S).group(1))
        centre = re.sub(rf"\s*-\s*{re.escape(org)}$", "", heading)
        name = f"{org} – {centre}"
        if slugify(name) in seen:
            continue
        seen.add(slugify(name))
        table = _find(r"location__opening-times.*?</table>", b, f"{centre}: opening times", re.S).group(0)
        cells = re.findall(r"<td>\s*(\w{3})\s*</td>\s*<td>(.*?)</td>", table, re.S)
        if len(cells) != 7:
            raise ParseError(f"{centre}: {len(cells)} days in the opening times, not 7")
        weekly, hours = [], []
        for day, cell in cells:
            value = _strip(cell)
            hours.append(f"{day} {value}")
            if value.casefold() != "closed":
                rng = parse_range(value)
                if not rng:
                    raise ParseError(f"{centre}: {day} {value!r}")
                weekly.append((_day(day), *rng))
        addr_html = _find(r"<strong>Address</strong>\s*</p>\s*<p>(.*?)</p>", b, f"{centre}: address", re.S).group(1)
        addr = [_strip(x) for x in re.split(r"<br\s*/?>", addr_html) if _strip(x)]
        street_i = next((i for i, ln in enumerate(addr) if re.match(r"\d", ln)), None)
        post = next((ln for ln in addr if _POSTCODE.match(ln)), None)
        if street_i is None or post is None or "Glasgow" not in addr:
            raise ParseError(f"{centre}: address {addr}")
        area = [ln for ln in addr[street_i + 1:] if ln not in ("Glasgow", post)]
        phone_p = re.search(r"location__heading.*?</h\d>\s*<p>(.*?)</p>", b, re.S)
        phone = re.search(r"0\d[\d ]{8,12}\d", _strip(phone_p.group(1))) if phone_p else None
        out.append(Parsed(
            entry=_entry(src, name, "food_pantry", street_address=addr[street_i], postal_code=post,
                         location_note=", ".join(addr[:street_i]) or None,   # the building line(s) before the street
                         phone=phone.group(0) if phone else None, requirements=[requirement],
                         area_name=area[0] if len(area) == 1 else None, town_evidence=" ".join(addr[street_i:])),
            weekly=_sorted_week(weekly), hours_text="; ".join(hours)))
    return out


# --- Social Bite Glasgow (meal_program) ------------------------------------------------------------------------------------------
def _social_bite(src: Source, pages: dict, today: date) -> list[Parsed]:
    ls = lines(decode(pages[src.url]))
    try:
        t = ls.index("Takeaway free food service times")
        s = ls.index("Sit-in free food service times")
        shop = next(i for i, ln in enumerate(ls) if ln.endswith("COFFEE SHOP"))
    except (ValueError, StopIteration) as exc:
        raise ParseError(f"Social Bite layout: {exc}") from None
    weekly, text = [], []
    take = ls[t + 1:ls.index("Learn more", t)]
    days = days_in(take[0])
    if not days:
        raise ParseError(f"takeaway days {take[0]!r}")
    text.append("Takeaway free food: " + take[0])
    for ln in take[1:]:
        weekly += _week(days, *(parse_range(ln) or _bad(ln)))
        text.append(ln)
    sit = ls[s + 1:ls.index("Learn more", s)]
    text.append("Sit-in free food:")
    for label, ln in zip(sit[::2], sit[1::2]):
        text.append(f"{label} {ln}")
        if "women" in label.casefold():
            continue   # women only: in hours_text, not in the week everyone sees
        weekly += _week(days_in(ln.split(":")[0]), *(parse_range(ln) or _bad(ln)))
    street, town, post = ls[shop + 1:shop + 4]
    if town != "Glasgow" or not _POSTCODE.match(post):
        raise ParseError(f"Social Bite address {ls[shop:shop + 4]}")
    return [Parsed(entry=_entry(src, "Social Bite Sauchiehall Street", "meal_program", street_address=street, postal_code=post,
                                town_evidence=f"{street} Glasgow {post}", open_evidence=ls[t]),   # "Takeaway free food service times"
                   weekly=_sorted_week(weekly), hours_text="; ".join(text))]


def _bad(text: str):
    raise ParseError(f"no time range in {text!r}")


# --- Moreno Valley: city pantry list (official) ----------------------------------------------------------------------------------
def _moval_pantries(src: Source, pages: dict, today: date) -> list[Parsed]:
    html = decode(pages[src.url])
    serves = _strip(_find(r"(The pantries below serve residents across Moreno Valley\.)", html, "serves sentence").group(1))
    cards = html.split('<li class="ps-pantry-card">')[1:]
    if len(cards) < 10:
        raise ParseError(f"{len(cards)} pantry cards")
    out = []
    for card in cards:
        name = _strip(_find(r'ps-pantry-name">(.*?)</h3>', card, "pantry name", re.S).group(1))
        items = re.findall(r"<li>(.*?)</li>", card, re.S)
        address = next((_strip(x) for x in items if "fa-location-dot" in x), None)
        phone = next((_strip(x) for x in items if "fa-phone" in x), None)
        clock = [_strip(x) for x in items if "fa-clock" in x]
        other = [_strip(x) for x in items if "fa-" not in x]
        if not clock:
            raise ParseError(f"{name}: no schedule")
        street = postal = where = None
        evidence = serves
        if address:
            loc = re.search(r"Moreno Valley, CA(?: (\d{5}))?", address)
            if loc:
                evidence = loc.group(0)
                postal = loc.group(1)
                street = address[:loc.start()].rstrip(", ") or None
                # running text after the locality ("- Located at the ... (VFW) building.", "(call for location)")
                rest = address[loc.end():].strip(" -–").strip()
                rest = rest[1:-1] if rest.startswith("(") and rest.endswith(")") else rest
                where = rest[:1].upper() + rest[1:] if rest else None
            else:
                where = address   # a building without a street ("Moreno Valley Conference & Recreation Center")
        first = clock[0]
        requirement, review, rule, weekly, dates = None, None, None, [], []
        card_text = " ".join(clock)
        if "Summer Hours" in card_text and "School Year Hours" in card_text:
            review = "two schedules (Summer Hours, School Year Hours) and no dates for either: which one runs now is not on the page"
        else:
            rng = parse_range(first)
            if not rng:
                raise ParseError(f"{name}: {first!r}")
            m = _RANGE.search(first)
            prefix = re.sub(r"[\s,]*(?:from)?\s*$", "", first[:m.start()])
            suffix = first[m.end():].strip(" –-")
            if re.match(r"Must\b", suffix):
                requirement = re.split(r"\s*\*", suffix)[0].strip()
            if re.search(r"every other", prefix, re.I):
                review = f"{prefix!r}: no start date on the page, the weeks cannot be placed"
            elif re.search(r"\b(1st|2nd|3rd|4th|5th)\b", prefix):
                rule = re.sub(r"^Distribution takes place\s+", "", prefix)
                ds = monthly_dates(rule, today)
                if ds is None:
                    raise ParseError(f"{name}: rule {rule!r}")
                dates = [(d, *rng) for d in ds]
                rule = prefix if prefix.startswith("Every") else rule
                listed = re.search(r"dates include (.+)\.", card_text)
                if listed:   # the page's own dates must agree with the rule
                    for mon, dd in re.findall(r"([A-Z][a-z]+) (\d{1,2})(?:st|nd|rd|th)", listed.group(1)):
                        # year-less: resolve_year()'s next occurrence (owner 12 Dec), so "January 8th" read in December is next
                        # January, not a past date that silently leaves the window
                        month, day = _MONTHS[mon.casefold()], int(dd)
                        d = date(resolve_year(month, day, today), month, day)
                        if _in_window(d, today) and d not in ds:
                            review = f"listed date {d} is not on the rule {rule!r}"
            else:
                days = days_in(prefix)
                if not days:
                    raise ParseError(f"{name}: days in {prefix!r}")
                weekly = _week(days, *rng)
        for x in other:
            m = re.match(r"ELIGIBILITY:\s*(.+?)\.", x)
            if m:
                requirement = m.group(1)
        out.append(Parsed(
            entry=_entry(src, name, "food_pantry", street_address=street, postal_code=postal, location_note=where,
                         phone=phone, requirements=[requirement], schedule_rule=rule, town_evidence=evidence),
            weekly=_sorted_week(weekly), dates=tuple(dates), hours_text=" / ".join(clock), review=review))
    return out


# --- Moreno Valley: warm centers (official, undated page) ------------------------------------------------------------------------
_MOVAL_WARM_STALE = ("the page has no date or season and still says masks will be required for all staff, volunteers, and visitors "
                     "(CDC era): it must be confirmed as this winter's list before a warm center is shown")


def _moval_warm(src: Source, pages: dict, today: date) -> list[Parsed]:
    html = decode(pages[src.url])
    ls = lines(html)
    flat = " ".join(ls)
    sentences = [s for ln in ls for s in re.split(r"(?<=\.)\s+", ln)]
    serves = next((s for s in sentences if re.search(r"residents may seek refuge at the City of Moreno Valley", s)), None)
    if serves is None:
        raise ParseError("serves sentence")
    stale = "masks will be required" in flat
    starts = [i for i, ln in enumerate(ls) if ln == "Location"]
    if len(starts) < 2:
        raise ParseError("no warm center blocks")
    end_all = next((i for i, ln in enumerate(ls) if ln.startswith("Precautions")), len(ls))
    out = []
    for n, i in enumerate(starts):
        name, address = ls[i - 1], ls[i + 1]
        stop = starts[n + 1] - 2 if n + 1 < len(starts) else end_all
        try:
            h = ls.index("Hours:", i, stop)
        except ValueError:
            raise ParseError(f"{name}: no Hours:") from None
        hours = [ln for ln in ls[h + 1:stop] if parse_range(ln)]
        weekly = []
        for ln in hours:
            m = _RANGE.search(ln)
            days = days_in(ln[:m.start()])
            closed = re.search(rf"closed ({_DAY_WORD})", ln, re.I)
            if not days:
                days = [d for d in range(7) if not closed or d != _day(closed.group(1))]
            weekly += _week(days, *parse_range(ln))
        senior = "Seniors 50 and older only" in ls[i - 2]
        street = re.sub(r",\s*Moreno Valley$", "", address)
        out.append(Parsed(
            entry=_entry(src, name, "warm_space", street_address=street,
                         requirements=["Seniors 50 and older only"] if senior else [],
                         audience_tags=("seniors",) if senior else (), town_evidence=serves),
            weekly=_sorted_week(weekly), hours_text="; ".join(hours), role="warm_space",
            review=_MOVAL_WARM_STALE if stale else None))
    return out


# --- Brookings ------------------------------------------------------------------------------------------------------------------
def _bcfp(src: Source, pages: dict, today: date) -> list[Parsed]:
    text = source_text(pages[src.url])
    flat = re.sub(r"\s+", " ", text)
    m = _find(rf"now located at (\d+ [A-Z][\w ]+?), is open for Public Assistance ((?:{_DAY_WORD}\s*-?\s*)+)\s*({_RANGE.pattern})",
              flat, "hours", re.I)
    street, days, span = m.group(1), days_in(m.group(2), dash_is_list=True), m.group(3)
    closed, review = [], None
    block = _find(r"closed for the following holidays in \d{4}(.*?)We apologize", flat, "holiday list").group(1)
    for wd, mon, dd, yy, why in re.findall(r"(\w+day), (\w+) (\d{1,2}), (\d{4}), (.+?)(?=\s*\w+day, \w+ \d|\s*\*|$)", block):
        d = date(int(yy), _MONTHS[mon.casefold()], int(dd))
        if (d.weekday() + 1) % 7 != _day(wd):
            review = f"{wd}, {mon} {dd}, {yy} is not a {wd}"
        if d >= today:
            closed.append((d, why.strip()))
    evidence = _find(r"EMERGENCY food needs of Brookings County families", flat, "serves phrase").group(0)
    phone = _find(r"directly: (\d{3}-\d{3}-\d{4})", flat, "phone").group(1)
    bring = [p for p in ("Proof of your physical address", "Current picture identification") if p in flat]
    return [Parsed(entry=_entry(src, "Brookings County Food Pantry", "food_pantry", street_address=street,
                                phone=phone, requirements=bring, town_evidence=evidence),
                   weekly=_sorted_week(_week(days, *parse_range(span))), closed=tuple(closed),
                   hours_text=f"{m.group(2).strip()} {span}", review=review)]


def _feeding_brookings(src: Source, pages: dict, today: date) -> list[Parsed]:
    flat = re.sub(r"\s+", " ", source_text(pages[src.url]))
    m = _find(rf"every ({_DAY_WORD}) from ({_RANGE.pattern})", flat, "hours", re.I)
    where = _find(r"Ascension Lutheran Church in Brookings\. (\d+ [\w ]+?St\.)", flat, "street")
    evidence = _find(r"Ascension Lutheran Church in Brookings, SD", flat, "locality").group(0)
    phone = re.search(r"information phone line: (\d{3} \d{3} \d{4})", flat)
    return [Parsed(entry=_entry(src, "Feeding Brookings", "food_pantry", street_address=where.group(1),
                                location_note="Ascension Lutheran Church",
                                phone=phone.group(1) if phone else None,
                                requirements=["There is no residency requirement"] if "There is no residency requirement" in flat
                                else [],
                                audience_tags=("everyone",) if "All in need are welcome" in flat else (), town_evidence=evidence),
                   weekly=_sorted_week(_week(days_in(m.group(1)), *parse_range(m.group(2)))), hours_text=m.group(0))]


def _jacks(src: Source, pages: dict, today: date) -> list[Parsed]:
    """llm_excluded page (sdstate.edu): regex only, nothing from it reaches a model."""
    ls = lines(decode(pages[src.url]))
    flat = " ".join(ls)
    # "Fall 2026 Hours", or between the terms "Winter Break 2026 Hours: Tuesdays from 2-5 p.m. Dec. 15-Jan. 12" (issue #34): the break's
    # own dates are the row's season, so it is gone from /help/ the day after the last one.
    m = _find(rf"((?:Fall|Spring|Summer|Winter Break) \d{{4}}) Hours\s*:\s*((?:{_DAY_WORD}\s*(?:and|,)?\s*)+)from ({_RANGE.pattern})", flat,
              "hours", re.I)
    season = {}
    if m.group(1).casefold().startswith("winter break"):
        d = re.match(r"\s*([A-Z][a-z]{2})[a-z]*\.? (\d{1,2})\s*[-–]\s*([A-Z][a-z]{2})[a-z]*\.? (\d{1,2})\b", flat[m.end():])
        if not d:
            raise ParseError("winter break dates")
        start = datetime.strptime(f"{d.group(1)} {d.group(2)} {m.group(1)[-4:]}", "%b %d %Y").date()
        end = datetime.strptime(f"{d.group(3)} {d.group(4)} {start.year}", "%b %d %Y").date()
        season = {"valid_from": start, "valid_to": end if end >= start else end.replace(year=end.year + 1)}
    bring = re.search(r"[^.]*\bbring\b[^.]*\bstudent ID\b", flat, re.I)
    where = next((ln.split(":", 1)[1].strip() for ln in ls if ln.startswith("Location:")), None)
    if not where:
        raise ParseError("Location:")
    who = _find(r"(Currently enrolled SDSU students)", flat, "eligibility").group(1)
    p = ls.index("Physical Address") if "Physical Address" in ls else None
    if p is None:
        raise ParseError("Physical Address")
    evidence = " ".join(ls[p + 2:p + 5])
    return [Parsed(entry=_entry(src, "Jack’s Cupboard", "food_pantry", slug="jacks-cupboard", location_note=where,
                                requirements=[who, bring.group(0).strip() if bring else None], audience_tags=("students",),
                                town_evidence=evidence, **season),
                   weekly=_sorted_week(_week(days_in(m.group(2)), *parse_range(m.group(3)))),
                   hours_text=f"{m.group(1)} Hours: {m.group(2).strip()} from {m.group(3)}")]


_HARVEST_SCHEDULE = "https://sites.google.com/view/brookingsharvesttable/serving-schedule"


def _harvest_table(src: Source, pages: dict, today: date) -> list[Parsed]:
    ls = lines(decode(pages[_HARVEST_SCHEDULE]))
    year, dates, closed = None, [], []
    for ln in ls[ls.index("Serving Schedule", ls.index("Serving Schedule") + 1):]:
        if re.fullmatch(r"20\d\d", ln):
            year = int(ln)
            continue
        m = re.fullmatch(r"([A-Z][a-z]+) (\d{1,2})--\s*(.*)", ln)
        if not m or year is None:
            continue
        d = date(year, _MONTHS[m.group(1).casefold()], int(m.group(2)))
        host = m.group(3).strip()
        if not _in_window(d, today) or not host:
            continue   # an empty host line says nothing about whether a meal is served
        if "No Meal Served" in host:
            closed.append((d, "No Meal Served"))
        else:
            dates.append((d, None, None))
    if year is None:
        raise ParseError("no schedule years")
    # Town rule: neither page gives Brookings as the meal's locality or says the meal serves Brookings ("organizations around the
    # Brookings Community to serve" is about who hosts). No town_evidence -> rejected until a page of the operator says it.
    # The home page does say the meal is free ("To provide to anyone in the community a no cost meal, ..."): the town rule alone rejects.
    home = next((ln for ln in source_text(pages[src.url]).split("\n") if hp.OPEN_TO_ALL.search(ln)), None)
    return [Parsed(entry=_entry(src, "Harvest Table", "meal_program", open_evidence=home), dates=tuple(dates), closed=tuple(closed),
                   hours_text="Mondays per the Serving Schedule; no time or address on the page")]


# --- Broomfield -----------------------------------------------------------------------------------------------------------------
def _fish(src: Source, pages: dict, today: date) -> list[Parsed]:
    ls = lines(decode(pages[src.url]))
    try:
        a = next(i for i, ln in enumerate(ls) if ln.startswith("The Broomfield FISH marketplace is open"))
        c = ls.index("Upcoming Marketplace Closures:", a)
        g = ls.index("GET IN TOUCH")
    except (StopIteration, ValueError) as exc:
        raise ParseError(f"FISH layout: {exc}") from None
    weekly, hours = [], []
    for ln in ls[a + 1:c]:
        hours.append(ln)
        if "CLOSED" in ln.upper():
            continue
        weekly += _week(days_in(ln.split(":")[0]), *(parse_range(ln) or _bad(ln)))
    closed, review = [], None
    for ln in ls[c + 1:]:
        m = re.fullmatch(r"(\w+day), (\w+) (\d{1,2})(?:st|nd|rd|th)? \((.+)\)", ln)
        if not m:
            break
        d = resolve_date(_MONTHS[m.group(2).casefold()], int(m.group(3)), m.group(1), today)
        if d is None:
            review = f"closure {ln!r}: no year puts that date on a {m.group(1)}"
        elif d >= today:
            closed.append((d, m.group(4)))
    if ls[g + 1] != "Broomfield FISH" or not re.fullmatch(r"Broomfield, CO \d{5}", ls[g + 3]):
        raise ParseError(f"FISH address {ls[g:g + 4]}")
    street, locality = ls[g + 2], ls[g + 3]
    phone = re.fullmatch(r"\d{3}-\d{3}-\d{4}", ls[g + 5])
    return [Parsed(entry=_entry(src, "Broomfield FISH", "food_pantry", street_address=street, postal_code=locality[-5:], phone=phone.group(0) if phone else None,
                                town_evidence=f"{street} {locality}"),
                   weekly=_sorted_week(weekly), closed=tuple(closed), hours_text="; ".join(hours), review=review)]


def _north_denver_cares(src: Source, pages: dict, today: date) -> list[Parsed]:
    html = decode(pages[src.url])
    sect = _find(r"Please Bring:(.*?)<p[^>]*>\*(.*?)</p>", html, "hours table", re.S)
    cells = [_strip(x) for x in re.findall(r"<h4[^>]*>(.*?)</h4>", sect.group(1), re.S)]
    if len(cells) % 3 or not cells:
        raise ParseError(f"hours table has {len(cells)} cells")
    weekly, hours, bring = [], [], []
    for when, need, _zips in zip(cells[::3], cells[1::3], cells[2::3]):
        hours.append(when)
        weekly += _week(days_in(when.split(":")[0]), *(parse_range(when) or _bad(when)))
        bring.append(need)
    flat = re.sub(r"\s+", " ", source_text(pages[src.url]))
    addr = _find(r"(\d+ W\. \d+\w* Ave, #\w+) (Broomfield, CO (\d{5}))", flat, "address")
    phone = re.search(r"contact us at (\d{3}-\d{3}-\d{4})", flat)
    return [Parsed(entry=_entry(src, "North Denver Cares", "food_pantry", street_address=addr.group(1), postal_code=addr.group(3),
                                phone=phone.group(1) if phone else None, requirements=bring,
                                town_evidence=addr.group(0)),
                   weekly=_sorted_week(weekly), hours_text="; ".join(hours) + " (*" + _strip(sect.group(2)) + ")")]


def _cross_of_christ(src: Source, pages: dict, today: date) -> list[Parsed]:
    flat = re.sub(r"\s+", " ", source_text(pages[src.url]))
    m = _find(r"Community Meals\s*[–-]\s*(On the (?:\d(?:st|nd|rd|th)(?: and )?)+ \w+ of the month)", flat, "meal rule")
    rule = m.group(1)
    ds = monthly_dates(rule, today)
    if ds is None:
        raise ParseError(f"rule {rule!r}")
    addr = _find(r"(\d+ [A-Z][A-Za-z ]+?) (Broomfield, CO (\d{5}))", flat, "address")
    # The meal's own paragraph must say it is free or open to all (hp.OPEN_TO_ALL); none -> the row is rejected, not guessed.
    para = next((ln for ln in source_text(pages[src.url]).split("\n") if ln.startswith("Community Meals")), None)
    if para is None:
        raise ParseError("meal paragraph")
    welcome = _sentence_with(r"\ball are welcome\b|\bfree\b|\bno (?:cost|charge)\b", para)
    return [Parsed(entry=_entry(src, "Cross of Christ Community Meals", "meal_program", street_address=addr.group(1),
                                location_note="Cross of Christ Lutheran Church",
                                postal_code=addr.group(3), schedule_rule=rule, open_evidence=welcome,
                                audience_tags=("everyone",) if welcome else (), town_evidence=addr.group(0)),
                   dates=tuple((d, None, None) for d in ds), hours_text=rule)]


# --- Chicago (owner 26 Dec 2026) -------------------------------------------------------------------------------------------------
# Hours, address and terms only from the place's own site; chicagosfoodbank.org was used to find places, never for a fact. Every parser reads
# the visible lines, so it works on the live page and on the stripped fixture alike. `area_name` is the community area of the address
# (tests/test_help_sources_chicago.py checks it against the city's boundaries). A closure notice that cannot be read is a ParseError: the row
# is hidden rather than shown open on a day the place says it is closed.


def _day_hours(text: str) -> list[tuple]:
    """[(day, opens, closes)] of a running text: every time range belongs to the days named since the last range ("Tuesdays from 3-6pm,
    Wednesdays from 9am-12pm"; "Wednesdays from 1 to 4 p.m. and 6 to 8 p.m." = two ranges, one day)."""
    text = re.sub(r"\s*\buntil\b\s*", " to ", text)
    out, days, pos = [], [], 0
    for m in _RANGE.finditer(text):
        named = days_in(text[pos:m.start()])
        days, pos = named or days, m.end()
        opens, closes = parse_range(m.group(0))
        if not days or opens >= closes:
            raise ParseError(f"hours {text!r}")
        out += _week(days, opens, closes)
    if not out or days_in(text[pos:]):   # a day named after the last range has no time: not guessed
        raise ParseError(f"hours {text!r}")
    return out


_DATE_TOKEN = re.compile(r"(?P<month>\b(?:jan|feb|mar|apr|may|june?|july?|aug|sept?|oct|nov|dec)[a-z]*\b\.?)|(?P<year>\b20\d\d\b)"
                         r"|(?P<day>\b\d{1,2})(?:st|nd|rd|th)?\b|(?P<to>\bthrough\b|\bto\b|[-–—])", re.I)
_MONTH3 = {name[:3]: i for name, i in _MONTHS.items()}


def closed_dates(text: str, today: date, year: int | None = None) -> list[date]:
    """Every day of a closure notice: "December 24, 25, 31", "Dec. 24–26, and Thursday–Saturday, Dec. 31–Jan. 2", "December 24, 2026 through
    January 15, 2027". A year the text (or `year`) does not give is the one that puts the first date nearest today."""
    text = re.sub(_DAY_WORD + r"(?:\s*[-–]\s*" + _DAY_WORD + r")?,?", " ", text, flags=re.I)
    found: list[list] = []   # [month, day, year, continues a range]
    month, ranged = None, False
    for m in _DATE_TOKEN.finditer(text):
        if m["month"]:
            month = _MONTH3[m["month"][:3].casefold()]
        elif m["year"]:
            if found:
                found[-1][2] = int(m["year"])
        elif m["to"]:
            ranged = bool(found)
        elif month:
            found.append([month, int(m["day"]), None, ranged])
            ranged = False
    out: list[date] = []
    for mo, d, y, cont in found:
        try:
            if y or year:
                day = date(y or year, mo, d)
            elif out:   # after the date before it
                day = date(out[-1].year + ((mo, d) < (out[-1].month, out[-1].day)), mo, d)
            else:
                day = min((date(yy, mo, d) for yy in (today.year - 1, today.year, today.year + 1)), key=lambda x: abs((x - today).days))
        except ValueError:
            raise ParseError(f"closure {text!r}") from None
        if cont:
            if not 0 < (day - out[-1]).days < 60:
                raise ParseError(f"closure {text!r}")
            out += [out[-1] + timedelta(days=i) for i in range(1, (day - out[-1]).days)]
        out.append(day)
    if not out:
        raise ParseError(f"closure {text!r}")
    return sorted(set(out))


def _closures(days, today: date) -> tuple:
    return tuple((d, "closed per the place's own page") for d in sorted(set(days)) if d >= today)


def _all_lines(src: Source, pages: dict) -> list[str]:
    return [ln for u in src.fixtures for ln in lines(decode(pages[u]))]


def _line(ls: list[str], pattern: str, after: int = 0) -> int:
    i = next((i for i in range(after, len(ls)) if re.search(pattern, ls[i])), None)
    if i is None:
        raise ParseError(f"line {pattern!r} not found")
    return i


def _place(src: Source, name: str, area: str, ls: list[str], street: str, town: str | None, hours: str, today: date, *,
           category: str = "food_pantry", phone: str | None = None, closed=(), dates=(), review: str | None = None, **kw) -> Parsed:
    """One Chicago row. street / town / phone are patterns that must be found in the page's text (group 1 of street = the street address);
    town = the "Chicago, IL 606xx" that belongs to it. town=None: the page gives no ZIP for this address; the page's own Chicago line is the
    town evidence and the row has no postal code."""
    flat = " ".join(ls)
    m = _find(street, flat, f"{name}: address")
    t = _find(town or r"Chicago,? (?:IL|Illinois)\b", flat, f"{name}: town")
    zip_ = re.search(r"\b606\d{2}\b", t.group(0))
    ph = _find(phone, flat, f"{name}: phone").group(0) if phone else None
    digits = re.sub(r"\D", "", ph or "")
    return Parsed(entry=_entry(src, name, category, street_address=m.group(1), postal_code=zip_.group(0) if zip_ else None, area_name=area,
                               phone=f"{digits[-10:-7]}-{digits[-7:-4]}-{digits[-4:]}" if digits else None, town_evidence=t.group(0), **kw),
                  weekly=_sorted_week(_day_hours(hours)), dates=tuple(dates), closed=_closures(closed, today), hours_text=hours, review=review)


def _care_for_real(src: Source, pages: dict, today: date) -> list[Parsed]:
    ls = _all_lines(src, pages)
    notice = next((ln for ln in ls if re.search(r"\bwill be closed\b", ln)), None)
    closed = closed_dates(_sentence_with(r"\bwill be closed\b", notice), today) if notice else []
    who = _sentence_with(r"\bwelcomes neighbors residing\b", ls[_line(ls, r"welcomes neighbors residing")])
    bring = _sentence_with(r"photo identification", ls[_line(ls, r"photo identification")])
    often = ls[_line(ls, r"once a week")]
    out = []
    for heading, area, town in (("Edgewater Food Pantry", "Edgewater", "Chicago, IL 60660"), ("Rogers Park Food Pantry", "Rogers Park", "Chicago, IL 60626")):
        i = _line(ls, rf"^{heading}$")
        out.append(_place(src, f"Care for Real, {area}", area, ls[i:i + 3] + ls, r"Food Pantry (\d+ [NW]\.? \w+) Chicago", re.escape(town), ls[i + 2],
                          today, phone=r"773\.769\.6182", closed=closed, zips=who, requirements=[bring, often]))
    return out


def _nourishing_hope(src: Source, pages: dict, today: date) -> list[Parsed]:
    ls = _all_lines(src, pages)
    notice = next((ln for ln in ls if re.search(r"\bwill be closed\b", ln)), None)
    out = []
    for name, part_of_url, area, street, zip_, phone in (
            ("Sheridan Market", "sheridan-market", "Lake View", r"(3945 N\. Sheridan Rd\.) Chicago", "60613", r"\(773\) 525-1777"),
            ("El Mercadito", "elmercadito", "Humboldt Park", r"(3533 W\. North Ave\.) Chicago", "60647", r"\(773\) 276-4900")):
        page = lines(decode(pages[next(u for u in src.fixtures if part_of_url in u)]))
        i = _line(page, r"^Food Distribution Hours$")
        j = next(k for k in range(i + 1, len(page)) if page[k].startswith("*") or not (days_in(page[k]) or _RANGE.search(page[k])))
        said = re.search(rf"{name} will be closed (.*?)(?:,? and \w[\w ]+? will be closed|\. Both|$)", notice) if notice else None
        if notice and not said:
            raise ParseError(f"closure {notice!r}")
        need = [ln for ln in page if re.search(r"may close early if we|monthly pick-ups|food once a month|anyone living in the City", ln)]
        need += [ln for ln in ls if "sign a form that states" in ln]
        out.append(_place(src, f"Nourishing Hope, {name}", area, ls, street, rf"Chicago, IL {zip_}", " ".join(page[i + 1:j]), today, phone=phone,
                          closed=closed_dates(said.group(1), today) if said else [], requirements=need))
    return out


def _common_pantry(src: Source, pages: dict, today: date) -> list[Parsed]:
    ls = _all_lines(src, pages)
    flat = " ".join(ls)
    m = re.search(r"Common Pantry will be closed (on \w+ \d+, 20\d\d(?: and \w+ \d+, 20\d\d(?: through \w+ \d+, 20\d\d)?)?)", flat)
    if not m and re.search(r"Common Pantry will be closed", flat):
        raise ParseError("closure notice")
    hours = _find(r"We distribute food on (.*?p\.m\.)(?= Clients)", flat, "hours").group(1)
    need = [ln for ln in ls if re.search(r"self-certify|groceries once per month|lottery process to|^Common Pantry may close early", ln)]
    return [_place(src, "Common Pantry", "North Center", ls, r"(3908 N Lincoln Ave), Chicago", r"Chicago, IL\. 60613", hours, today, phone=r"\(773\) 327-0553",
                   closed=closed_dates(m.group(1), today) if m else [], requirements=need)]


def _friendship_center(src: Source, pages: dict, today: date) -> list[Parsed]:
    ls = _all_lines(src, pages)
    a, r = _line(ls, r"^OUR HOURS$"), _line(ls, r"^REQUIREMENTS$")
    c = next((i for i, ln in enumerate(ls) if ln == "CLOSED DATES"), None)
    closed, year = [], None
    for ln in ls[c + 1:] if c else []:
        if re.fullmatch(r"20\d\d", ln):
            year = int(ln)
        elif year and _DATE_TOKEN.match(ln):
            closed += closed_dates(ln, today, year)
        else:
            break
    if c and not closed:
        raise ParseError("CLOSED DATES without dates")
    return [_place(src, "The Friendship Center", "Lincoln Square", ls, r"(2711 W\. Lawrence Ave\.) Chicago", r"Chicago, IL 60625",
                   " ".join(ln for ln in ls[a + 1:r] if days_in(ln)), today, closed=closed, requirements=[ls[r + 1]])]


def _irving_park(src: Source, pages: dict, today: date) -> list[Parsed]:
    ls = _all_lines(src, pages)
    h = _line(ls, r"^Hours of Operation:$")
    evening = re.fullmatch(r"Second Tuesday of every month (.*)", ls[h + 2])
    if not evening:
        raise ParseError(f"evening {ls[h + 2]!r}")
    d = _line(ls, r"^20\d\d DATES FOR TUESDAY EVENING")
    dates = [(x, *parse_range(evening.group(1))) for x in closed_dates(ls[d + 1], today) if _in_window(x, today)]
    if any(x.weekday() != 1 for x, _, _ in dates):
        raise ParseError(f"evening dates {ls[d + 1]!r}")
    c = next((i for i, ln in enumerate(ls) if re.fullmatch(r"20\d\d HOLIDAY CLOSURES", ln)), None)
    closed = closed_dates(ls[c + 1].split("We will reopen")[0], today, int(ls[c][:4])) if c else []
    need = [ln for ln in ls if re.search(r"^Anyone in the Chicago area|income guidelines|^Proof of name|once a calendar month|own reusable bags", ln)]
    return [_place(src, "Irving Park Community Food Pantry", "Irving Park", ls, r"(4256 N\. Ridgeway Avenue) Chicago", r"Chicago, IL 60618", ls[h + 1], today,
                   phone=r"\(773\) 283-6296", dates=dates, closed=closed, requirements=need, location_note="Emanuel United Methodist Church")]


def _ravenswood(src: Source, pages: dict, today: date) -> list[Parsed]:
    ls = _all_lines(src, pages)
    return [_place(src, "Ravenswood Community Services", "Uptown", ls, r"(4550 N\. Hermitage Ave\.) Chicago", r"Chicago, IL 60640",
                   ls[_line(ls, r"^Tuesdays, .* distribution$")], today, phone=r"773-769-0282")]


def _just_harvest(src: Source, pages: dict, today: date) -> list[Parsed]:
    ls = _all_lines(src, pages)
    meal, pantry = ls[_line(ls, r"^The Community Kitchen is serving")], ls[_line(ls, r"handing out bags of groceries")]
    daily = _find(r"to-go meals everyday for lunch from (\d+-\d+pm)", meal, "meal hours").group(1)
    at = dict(street=r"(7649 N\. Paulina St\.) Chicago", town=r"Chicago, IL 60626", phone=r"\(773\) 262-2297")
    return [
        _place(src, "A Just Harvest hot meals to go", "Rogers Park", ls, hours=f"Sunday - Saturday {daily}", today=today, category="meal_program",
               open_evidence=_sentence_with(r"completely free", meal), requirements=[_sentence_with(r"no documentation", meal)], **at),
        _place(src, "A Just Harvest food pantry", "Rogers Park", ls, hours=_find(r"Every (Wednesday from \d+-\d+pm)", pantry, "pantry hours").group(1),
               today=today, requirements=[_sentence_with(r"no documentation", pantry)], **at)]


def _care_for_friends(src: Source, pages: dict, today: date) -> list[Parsed]:
    """The food pantry hours only: the page does not say in words that the hot meals are free or open to all (help_places.OPEN_TO_ALL)."""
    ls = _all_lines(src, pages)
    out = []
    for area, town, pantry in (("Lincoln Park", None, r"^\W*Food Pantry: "), ("Edgewater", r"Chicago, IL 60660", r"^\W*Hot Meals & Food Pantry: ")):
        i = _line(ls, rf"^\W*{area}$", _line(ls, r"^Weekly Service Schedule$"))
        street = _find(r"^Address: (.+)$", ls[i + 1], f"{area}: address").group(1)
        hours = ls[_line(ls, pantry, i)].split(": ", 1)[1]
        out.append(_place(src, f"Care for Friends, {area}", area, ls, rf"Address: ({re.escape(street)})", town,
                          f"{ls[i + 2].split(': ', 1)[1]} {hours}", today, phone=r"773[- ]932[- ]1010"))
    return out


def _harvest_hub(src: Source, pages: dict, today: date) -> list[Parsed]:
    ls = _all_lines(src, pages)
    out = []
    for heading, name, area in (("East Garfield Park (West Side)", "Jackson Boulevard", "East Garfield Park"), ("Lincoln Park (North Side)", "Halsted Street", "Lincoln Park")):
        i = _line(ls, rf"^{re.escape(heading)}$")
        part = ls[i:i + 5]
        out.append(_place(src, f"Marillac St. Vincent Harvest Hub, {name}", area, part, r"Address: (.+?), Chicago", r"Chicago, IL \d{5}",
                          _find(r"^Hours: (.+)$", part[3], "hours").group(1), today, phone=r"\d{3}-\d{3}-\d{4}", location_note=part[4]))
    return out


def _circle(src: Source, pages: dict, today: date) -> list[Parsed]:
    ls = _all_lines(src, pages)
    i = _line(ls, r"^Pantry hours$")
    return [_place(src, "Our Daily Bread Food Pantry, Circle Urban Ministries", "Austin", ls, r"(118 N\. Central Ave) Chicago", r"Chicago, IL 60644",
                   " ".join(ls[i + 2:_line(ls, r"^Where to find us$", i)]), today, phone=r"773-921-1446")]


def _breakthrough(src: Source, pages: dict, today: date) -> list[Parsed]:
    ls = _all_lines(src, pages)
    i = _line(ls, r"^3334 W Carroll Ave,$")
    who = _sentence_with(r"60624", ls[_line(ls, r"^Residents who live in")])
    return [_place(src, "Breakthrough Fresh Market", "East Garfield Park", ls, r"(3334 W Carroll Ave), Chicago", r"Chicago, IL 60624",
                   " ".join(ls[i + 2:_line(ls, r"^Get Food$", i)]), today, phone=r"\(872\) 444-8260", zips=who,
                   requirements=[who, "Ages 18+" if "Ages 18+" in ls else None])]


def _safe_haven(src: Source, pages: dict, today: date) -> list[Parsed]:
    ls = _all_lines(src, pages)
    hours = ls[_line(ls, r"^Pantry Hours: ")]
    return [_place(src, "A Safe Haven Food Pantry", "North Lawndale", ls, r"(2750 West Roosevelt Road) Chicago", r"Chicago, IL 60608", hours, today,
                   phone=r"\(773\) 435-8300", zips=ls[_line(ls, r"^Residents in ZIP codes")],
                   location_note=_find(r"Access via .*? entrance\.", hours, "entrance").group(0))]


def _harmony(src: Source, pages: dict, today: date) -> list[Parsed]:
    ls = _all_lines(src, pages)
    return [_place(src, "Harmony Food Pantry", "North Lawndale", ls, r"(1908 South Millard Avenue), Chicago", r"Chicago, IL 60623",
                   ls[_line(ls, r"^Pantry Hours:$") + 1], today, phone=r"\(773\) 762-9673")]


def _pilsen_wellness(src: Source, pages: dict, today: date) -> list[Parsed]:
    ls = _all_lines(src, pages)
    who = ls[_line(ls, r"living in the following zipcodes")]
    out = []
    for heading, name, area in (("PILSEN PANTRY", "Pilsen", "Lower West Side"), ("SOUTH CHICAGO PANTRY", "South Chicago", "South Chicago")):
        i = _line(ls, rf"^{heading} SCHEDULE AND LOCATION:$")
        part = ls[i + 1:i + 4]
        out.append(_place(src, f"Pilsen Wellness Center food pantry, {name}", area, part, r": (\d+ (?:South|East) .+?), Chicago", r"Chicago, Illinois \d{5}",
                          " ".join(part[:2]), today, zips=who))
    return out


def _salvation_army(name: str, area: str, street: str, zip_: str, phone: str) -> Callable:
    def parser(src: Source, pages: dict, today: date) -> list[Parsed]:
        ls = _all_lines(src, pages)
        i = _line(ls, r"^Food Pantry Hours ?:$")
        hours = re.sub(r"\( Starting [A-Z]\w+ \d+\w\w 20\d\d \)", "", " ".join(ls[i + 1:_line(ls, r"^Mobile feeding", i)]))
        return [_place(src, f"Salvation Army, {name}", area, ls, rf"({street}), CHICAGO", rf"CHICAGO, Illinois {zip_}", hours, today, phone=phone)]
    return parser


def _first_church(src: Source, pages: dict, today: date) -> list[Parsed]:
    ls = _all_lines(src, pages)
    line = ls[_line(ls, r"^The Free Food Market at First Church is open")]
    return [_place(src, "Free Food Market at First Church", "Woodlawn", ls, r"(6400 S Kimbark Ave) Chicago", r"Chicago, IL 60637",
                   _find(r"is open (.*?)\.", line, "hours").group(1), today, phone=r"\(773\) 363-0505",
                   requirements=[ls[_line(ls, r"totally free and open to everyone")]])]


def _st_moses(src: Source, pages: dict, today: date) -> list[Parsed]:
    ls = _all_lines(src, pages)
    line = ls[_line(ls, r"^The Food Pantry provides food every")]
    return [_place(src, "St. Moses the Black Food Pantry", "Greater Grand Crossing", ls, r"(331 E\. 71st Street) Chicago", r"Chicago, IL 60619",
                   re.sub(r"[()]", " ", line.split(" for residents of")[0]), today, phone=r"\(773\) 224-1022", zips=line)]


def _st_james(src: Source, pages: dict, today: date) -> list[Parsed]:
    ls = _all_lines(src, pages)
    i = _line(ls, r"^Regular Pantry Hours$")
    return [_place(src, "St. James Food Pantry", "Douglas", ls, r"(2907 S\. Wabash Ave\.), Chicago", r"Chicago,? IL 60616", " ".join(ls[i + 1:i + 3]), today,
                   phone=r"\(312\) 842-1919", zips=_sentence_with(r"reside in the \d{5}", ls[_line(ls, r"reside in the \d{5}")]))]


def _shepherds_hope(src: Source, pages: dict, today: date) -> list[Parsed]:
    ls = _all_lines(src, pages)
    return [_place(src, "Shepherd's Hope Food Pantry", "Englewood", ls, r"(838 W\. Marquette Road)", r"Chicago, IL 60621",
                   _find(r"^The Food Pantry is open (.*?pm)", ls[_line(ls, r"^The Food Pantry is open")], "hours").group(1), today,
                   phone=r"\(773\) 756-3535")]


def _chosen_bethel(src: Source, pages: dict, today: date) -> list[Parsed]:
    ls = _all_lines(src, pages)
    i = _line(ls, r"^Bread of Life Food Pantry distributes:$")
    return [_place(src, "Bread of Life Food Pantry", "Englewood", ls, r"(6201 South Sangamon Street), Chicago", r"Chicago, Illinois 60621",
                   " ".join(ls[i + 1:i + 3]), today, phone=r"773\.966\.4324", location_note="Chosen Bethel Family Ministries")]


def _sankofa(src: Source, pages: dict, today: date) -> list[Parsed]:
    ls = _all_lines(src, pages)
    line = ls[_line(ls, r"^Sankofa Food Market$") + 1]
    notice = next((ln for ln in ls if re.search(r"Trinity UCC will be closed", ln)), None)
    return [_place(src, "Sankofa Food Market, Trinity United Church of Christ", "Pullman", [line, *ls], r"at (901 E\. 95th Street)", None,
                   line.split(" at 901")[0], today, phone=r"\(773\) 962-5650", closed=closed_dates(notice, today) if notice else [],
                   location_note="Enter from Cottage Grove")]


def _roseland(src: Source, pages: dict, today: date) -> list[Parsed]:
    ls = _all_lines(src, pages)
    i = _line(ls, r"^The food pantry, which operates")
    return [_place(src, "Roseland Christian Ministries food pantry", "Roseland", ls, r"(10858 S\. Michigan Avenue)", r"Chicago, IL 60628", ls[i + 2], today,
                   phone=r"773-264-5665", zips=_sentence_with(r"60628 zip code", ls[i]), requirements=[ls[i]])]


def _chicago_sources() -> tuple:
    def s(id_, parser, *pages, waits=None):
        """pages: (url, fixture); the first is the page the card links to."""
        return Source(id_, "chicago_il", pages[0][0], "operator", parser, {u: f"{CHICAGO_FIXTURES}{f}.html" for u, f in pages}, waits)
    sa_terms = "https://www.salvationarmyusa.org/usa-southern-territory/our-privacy-policy/ (Restrictions on Use of Materials)"
    nh, sa = "https://nourishinghopechi.org/", "https://www.salvationarmyusa.org/il/chicago/"
    return (
        s("care-for-real", _care_for_real, ("https://careforreal.org/get-help/", "careforreal_get_help"), ("https://careforreal.org/", "careforreal_home"),
          ("https://careforreal.org/get-help/food-pantry-information/", "careforreal_pantry_info")),
        s("nourishing-hope", _nourishing_hope, (nh + "sheridan-market/", "nourishing_sheridan"), (nh + "elmercadito/", "nourishing_mercadito"), (nh + "faq/", "nourishing_faq"),
          waits=nh + "terms-of-use/"),
        s("common-pantry", _common_pantry, ("https://www.commonpantry.org/emergency-food/", "common_get_food"), ("https://www.commonpantry.org/", "common_home")),
        s("friendship-center", _friendship_center, ("https://www.friendshipcenterchicago.org/", "friendship_home")),
        s("irving-park-pantry", _irving_park, ("https://www.irvingparkfoodpantry.org/", "irving_home"), ("https://www.irvingparkfoodpantry.org/services", "irving_services")),
        s("ravenswood-community-services", _ravenswood, ("https://ravenswoodcommunityservices.org/food-pantry-community-kitchen/", "ravenswood"),
          waits="https://ravenswoodcommunityservices.org/terms-of-use/"),
        s("a-just-harvest", _just_harvest, ("https://ajustharvest.org/2017/09/28/get-food/", "just_harvest")),
        s("care-for-friends", _care_for_friends, ("https://careforfriends.org/", "careforfriends")),
        s("marillac-harvest-hub", _harvest_hub, ("https://msvchicago.org/the-harvest-hub/", "harvest_hub")),
        s("circle-urban", _circle, ("https://www.circleurban.org/programs/food-pantry", "circle")),
        s("breakthrough-fresh-market", _breakthrough, ("https://breakthrough.org/programs/fresh-market/", "breakthrough")),
        s("a-safe-haven", _safe_haven, ("https://www.asafehaven.org/foodpantryandnutrition/", "safe_haven")),
        s("harmony-community-cares", _harmony, ("https://www.harmonycommunitycares.net/food-pantry", "harmony"), ("https://www.harmonycommunitycares.net/contact", "harmony_contact")),
        s("pilsen-wellness-center", _pilsen_wellness, ("https://www.pilsenwellnesscenter.org/en/services/wellnessPantry", "pilsen_wellness"),
          waits="https://www.pilsenwellnesscenter.org/en/privacy (Terms of Service)"),
        s("salvation-army-la-villita", _salvation_army("La Villita", "South Lawndale", "3621 West 24th Street", "60623", "773-257-0700"),
          (sa + "west-24th-street-corps/hunger/", "sa_villita"), (sa, "sa_list"), waits=sa_terms),
        s("salvation-army-midwest", _salvation_army("Midwest", "Near West Side", "20 South Campbell Avenue", "60612", "312-733-4801"),
          (sa + "south-campbell-avenue-corps/hunger/", "sa_midwest"), (sa, "sa_list"), waits=sa_terms),
        s("salvation-army-chicago-lawn", _salvation_army("Chicago Lawn", "Chicago Lawn", "5950 South Spaulding", "60629", r"\(773\) 434-0488"),
          (sa + "south-spaulding-corps/hunger/", "sa_lawn"), (sa, "sa_list"), waits=sa_terms),
        s("first-church-food-market", _first_church, ("https://www.chicagofirstchurch.org/food", "first_church")),
        s("st-moses-the-black", _st_moses, ("https://www.stmosesparish.org/food-pantry", "st_moses")),
        s("st-james-food-pantry", _st_james, ("https://www.stjameswabash.org/food-pantry/", "st_james")),
        s("shepherds-hope", _shepherds_hope, ("https://shepherdshopechicago.org/programs/food-pantry/", "shepherds_hope"), ("https://shepherdshopechicago.org/contact/", "shepherds_contact")),
        s("chosen-bethel-bread-of-life", _chosen_bethel, ("https://chosentabernacle.com/", "chosen")),
        s("sankofa-food-market", _sankofa, ("https://www.trinitychicago.org/", "trinity")),
        s("roseland-christian-ministries", _roseland, ("https://roselandchristianministries.org/programs/", "roseland")),
    )


# --- registry -------------------------------------------------------------------------------------------------------------------
def _src(id_, town, url, kind, parser, fixture, **more):
    return Source(id_, town, url, kind, parser, {url: fixture, **more})


SOURCES = (
    _src("glasgow-sw-foodbank", "glasgow", "https://glasgowsw.foodbank.org.uk/locations/", "operator", _trussell,
         "glasgowsw_locations.html"),
    _src("glasgow-ne-foodbank", "glasgow", "https://glasgowne.foodbank.org.uk/locations/", "operator", _trussell,
         "glasgowne_locations.html"),
    _src("glasgow-nw-foodbank", "glasgow", "https://glasgownw.foodbank.org.uk/locations/", "operator", _trussell,
         "glasgownw_locations.html"),
    _src("social-bite-glasgow", "glasgow", "https://www.social-bite.co.uk/coffee-shops/glasgow/", "operator", _social_bite,
         "social_bite_glasgow.html"),
    _src("moval-food-pantries", "moreno_valley_ca", "https://moval.org/mymoval/food-pantries.html", "official", _moval_pantries,
         "moval_food_pantries.html"),
    _src("moval-warm", "moreno_valley_ca", "https://moval.org/warm/", "official", _moval_warm, "moval_warm.html"),
    _src("brookings-county-food-pantry", "brookings_sd", "https://brookingscountyfoodpantry.weebly.com/", "operator", _bcfp,
         "brookings_county_food_pantry.html"),
    _src("feeding-brookings", "brookings_sd", "https://www.feedingbrookings.org/", "operator", _feeding_brookings,
         "feedingbrookings.html"),
    _src("jacks-cupboard", "brookings_sd",
         "https://www.sdstate.edu/student-life/division-student-affairs-enrollment-management/jacks-cupboard", "operator", _jacks,
         "jacks_cupboard.html"),
    _src("harvest-table", "brookings_sd", "https://sites.google.com/view/brookingsharvesttable/home", "operator", _harvest_table,
         "harvesttable_home.html", **{_HARVEST_SCHEDULE: "harvesttable_schedule.html"}),
    _src("broomfield-fish", "broomfield_co", "https://www.broomfieldfish.org/", "operator", _fish, "broomfieldfish.html"),
    _src("north-denver-cares", "broomfield_co", "https://crossroadsabc.com/north-denver-cares/", "operator", _north_denver_cares,
         "north_denver_cares.html"),
    _src("cross-of-christ-meals", "broomfield_co", "https://cross-of-christ.org/serve/outreach-support/", "operator",
         _cross_of_christ, "cross_of_christ_outreach.html"),
    *(s for s in _chicago_sources() if not s.waits),
)
# Places whose site does not allow its content on another website (owner 27 Dec 2026): never fetched by the weekly check, never written, no
# page of theirs in this (public) repository. When the owner says a place has said yes: take its `waits` away and save its pages with
# scripts/save_help_page.py.
WAITING = tuple(s for s in _chicago_sources() if s.waits)
SOURCE_BY_ID = {s.id: s for s in SOURCES}


def parse(src: Source, pages: dict, today: date) -> list[Parsed]:
    """The source's rows with their decision. The page text every check runs against is all of the source's pages together."""
    text = "\n".join(source_text(pages[u]) for u in src.fixtures if u in pages)
    out = []
    for row in src.parser(src, pages, today):
        decision, why = hp.publish_decision(row.entry, text, row.review)
        out.append(replace(row, page_text=text, decision=decision, why=why))
    return out


# --- dry run --------------------------------------------------------------------------------------------------------------------
_DOW = ("Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat")


_MON = ("Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec")


def _hm(hhmm: str) -> tuple[int, int, bool]:
    h, m = (int(x) for x in hhmm[:5].split(":"))
    return h % 12 or 12, m, h >= 12


def _num(h: int, m: int) -> str:
    return f"{h}:{m:02d}" if m else str(h)


def clock_range(opens: str, closes: str, country: str) -> str:
    """The sites' own formats (owner 2026-11-27). us = timesCompact in site/src/lib/answer-facility.ts ("1–4:30 PM", "8 AM–5 PM",
    noon/midnight by name, "24 hours"); gb = the facility pages' formatClock(gb) on both ends ("12pm–2pm", "8:30am–9:30am")."""
    a, b = _hm(opens), _hm(closes)
    if country == "gb":
        return "–".join(f"{_num(h, m)}{'pm' if pm else 'am'}" for h, m, pm in (a, b))
    if opens[:5] == "00:00" and closes[:5] in ("23:59", "24:00", "00:00"):
        return "24 hours"
    named = lambda c: ("noon" if c[2] else "midnight") if c[0] == 12 and c[1] == 0 else None   # noqa: E731
    one = lambda c: named(c) or f"{_num(c[0], c[1])} {'PM' if c[2] else 'AM'}"   # noqa: E731
    past_midnight = closes[:5] <= opens[:5]
    if not named(a) and not named(b) and a[2] == b[2] and not past_midnight:
        return f"{_num(a[0], a[1])}–{_num(b[0], b[1])} {'PM' if b[2] else 'AM'}"
    return f"{one(a)}–{one(b)}"


def _days(days: list[int]) -> str:
    """daysCompact (answer-facility.ts): Monday first, a run of days as a range ("Mon–Fri"), "daily" for all seven."""
    order = sorted(set(days), key=lambda d: (d - 1) % 7)
    if len(order) == 7:
        return "daily"
    runs: list[list[int]] = []
    for d in order:
        if runs and (d - 1) % 7 == (runs[-1][-1] - 1) % 7 + 1:
            runs[-1].append(d)
        else:
            runs.append([d])
    return ", ".join(f"{_DOW[r[0]]}–{_DOW[r[-1]]}" if len(r) > 1 else _DOW[r[0]] for r in runs)


def week_line(weekly, country: str) -> str:
    """Rows grouped by identical times in the order they first appear Monday-first, as the facility meta does (groupHours):
    "Mon, Wed, Fri 1–4:30 PM; Sat 9 AM–noon"."""
    groups: dict = {}
    for d, o, c in sorted(weekly, key=lambda r: ((r[0] - 1) % 7, r[1])):
        groups.setdefault((o, c), []).append(d)
    return "; ".join(f"{_days(ds)} {clock_range(o, c, country)}" for (o, c), ds in groups.items())


def short_date(d: date, country: str) -> str:
    """shortDate (answer-facility.ts): "Tue Dec 1" (us), "Tue 1 Dec" (gb)."""
    mon = _MON[d.month - 1]
    return f"{_DOW[(d.weekday() + 1) % 7]} {d.day} {mon}" if country == "gb" else f"{_DOW[(d.weekday() + 1) % 7]} {mon} {d.day}"


@functools.cache
def town_country(town_id: str) -> str:
    """The town's country ("us"/"gb") from configs/<town>.json, not a town-id check (multi-authority A5d)."""
    return json.loads((ROOT / "configs" / f"{town_id}.json").read_text(encoding="utf-8"))["country"]


def card(row: Parsed, today: date) -> str:
    """The card as /help/ would show it (step 1d builds it in the site with the same rules; this is the content): name, area (area
    name + postal code), street address, location note, times in the site's format, requirement labels, source."""
    e = row.entry
    country = town_country(e.town_id)
    if row.weekly:
        when = week_line(row.weekly, country)
    elif row.dates:
        upcoming = [r for r in row.dates if r[0] >= today]
        shown = [short_date(d, country) + (f" {clock_range(o, c, country)}" if o and c else "") for d, o, c in upcoming[:4]]
        when = ", ".join(shown) + (" …" if len(upcoming) > 4 else "")
    else:
        when = ""
    closed = hp.upcoming_closures(row.closed, today)
    out = [f"  {e.name}"]
    area = " ".join(x for x in (e.area_name, e.postal_code) if x)
    for label, value in (("Area", area), ("Address", e.street_address), ("Where", e.location_note), ("When", when),
                         ("Closed", ", ".join(short_date(d, country) for d, _ in closed)), ("Needs", e.requirements_note),
                         ("For", ", ".join(e.audience_tags))):
        if value:
            out.append(f"    {label + ':':<9} {value}")
    out.append(f"    Source:   {e.source_url}  (Checked <date of write>)")
    return "\n".join(out)


def _existing(town_id: str) -> tuple[set, list]:
    """Read-only: slugs in the town (a help slug must not collide with a venue) and (name, category, address) for warm roles."""
    try:
        from db.db import connect
        conn = connect()
    except Exception as exc:   # no DB: the dry run still shows the parse
        print(f"  (no DB read: {exc.__class__.__name__})")
        return set(), []
    with conn, conn.cursor() as cur:
        cur.execute("SELECT slug, name, category, coalesce(address, '') FROM places WHERE town_id = %s", (town_id,))
        rows = cur.fetchall()
    conn.close()
    return {r[0] for r in rows}, rows


def dry_run(today: date, town: str | None = None) -> int:
    towns: dict = {}
    for src in (s for s in SOURCES if town in (None, s.town_id)):
        pages = {u: (FIXTURES / n).read_bytes() for u, n in src.fixtures.items()}
        try:
            rows = parse(src, pages, today)
        except ParseError as exc:
            towns.setdefault(src.town_id, []).append((src, None, str(exc)))
            continue
        for r in rows:
            towns.setdefault(src.town_id, []).append((src, r, None))
    for town in ("brookings_sd", "broomfield_co", "moreno_valley_ca", "glasgow", "chicago_il") if town is None else (town,):
        items = towns.get(town, [])
        slugs, places = _existing(town)
        counts = {k: sum(1 for _, r, _ in items if r and r.decision == k) for k in ("publish", "queue", "reject")}
        print(f"\n=== {town}: publish {counts['publish']}, queue {counts['queue']}, reject {counts['reject']}"
              f" -> /help/ {'shown' if hp.page_has_enough(counts['publish']) else f'hidden (under {hp.MIN_ENTRIES})'}")
        for src, r, err in items:
            if r is None:
                print(f"  PARSE ERROR {src.id}: {err}")
                continue
            note = f"  [{hp.town_kind(town, r.entry.town_evidence) or 'no town'}]"
            clash = "  SLUG IN USE" if r.entry.slug in slugs else ""
            role = ""
            if r.role and r.entry.street_address:
                num = r.entry.street_address.split()[0]
                hit = [f"{n} ({c})" for _, n, c, a in places if num in a]
                role = f"  role on: {hit[0]}" if hit else "  role: no existing place (new warm_space row)"
            print(f"  {r.decision.upper():7} {r.entry.name}{note}{clash}{role}" + (f"\n           why: {r.why}" if r.why else ""))
            unlabelled = [s for s in r.entry.requirement_sources if not hp.requirement_labels([s])[0]]
            if unlabelled:   # requirement text that matches no label: no line on the card; shown here for the owner
                print(f"           no label: {unlabelled}")
        published = [(s, r) for s, r, _ in items if r and r.decision == "publish"]
        firsts = list({s.id: r for s, r in reversed(published)}.values())[::-1]   # one per source first
        shown = (firsts + [r for _, r in published if r not in firsts])[:3]
        if shown:
            print("  -- example cards --")
            for r in shown:
                print(card(r, today))
    return 0


def parse_all(today: date, town: str | None = None) -> list[tuple[Source, Parsed]]:
    """Every source (of one town, when given) from its fixture, as the dry run reads them. A ParseError stops everything."""
    out = []
    for src in (s for s in SOURCES if town in (None, s.town_id)):
        pages = {u: (FIXTURES / n).read_bytes() for u, n in src.fixtures.items()}
        out += [(src, r) for r in parse(src, pages, today)]
    return out


def site_rows(town: str, today: date, fetcher=None) -> dict:
    """The town's published rows from the fixtures in the shape site/src/lib/db.ts getHelpEntries returns, for a local build before anything
    is stored (HELP_ROWS_FILE; set in no workflow). Coordinates through help_geocode when a fetcher is given. Queued rows are left out."""
    from scrapers import help_geocode
    entries, hours, closed = [], [], []
    for i, (src, r) in enumerate(((s, r) for s, r in parse_all(today, town) if r.decision == "publish" and not r.role), start=1):
        e = r.entry
        at = fetcher and help_geocode.locate({"town_id": town, "street_address": e.street_address, "postal_code": e.postal_code}, fetcher)
        entries.append({"key": f"place:{e.slug}", "place_id": i, "slug": e.slug, "name": e.name, "category": e.category, "role": None, "services": None,
                        "source_kind": e.source_kind, "verification_status": "verified", "verified_date": today.isoformat(), "valid_from": None,
                        "valid_to": None, "address": e.street_address, "location_note": e.location_note, "postal_code": e.postal_code,
                        "area_name": e.area_name, "lat": at[0] if at else None, "lon": at[1] if at else None, "phone": e.phone, "website": e.website,
                        "source_url": e.source_url, "requirements_note": e.requirements_note, "schedule_text": None, "audience_tags": None})
        row = {"place_id": i, "valid_from": None, "valid_to": None, "time_unknown": False}
        hours += [{**row, "day_of_week": d, "opens": f"{o}:00", "closes": f"{c}:00"} for d, o, c in r.weekly]
        hours += [{**row, "day_of_week": (d.weekday() + 1) % 7, "opens": o and f"{o}:00", "closes": c and f"{c}:00", "valid_from": d.isoformat(),
                   "valid_to": d.isoformat(), "time_unknown": o is None} for d, o, c in r.dates]
        closed += [{"place_id": i, "date": d.isoformat()} for d, _ in hp.upcoming_closures(r.closed, today)]
    return {"town_id": town, "entries": entries, "hours": hours, "closed": sorted(closed, key=lambda x: x["date"])}


def role_target(row: Parsed, places) -> tuple:
    """The one existing non-help place a role row belongs on: same street number in its address (the dry run's match).
    places = (id, slug, name, category, address). Zero or several hits raise: never a guess."""
    num = (row.entry.street_address or "").split()[0] if row.entry.street_address else ""
    hits = [p for p in places if num and p[3] not in hp.HELP_CATEGORIES and re.search(rf"(?<!\d){re.escape(num)}(?!\d)", p[4] or "")]
    if len(hits) != 1:
        raise ValueError(f"role {row.entry.name}: {len(hits)} places match street number {num!r}: {[h[1] for h in hits]}")
    return hits[0]


def write(cur, today: date, town: str | None = None) -> dict:
    """Step 1c (owner 2026-11-27): the dry run's rows into places / place_hours / place_hours_exceptions / place_roles.
    publish -> verified; queue -> 'queued' (stored, hidden); reject -> nothing. Returns per town counts + lines for the report."""
    report: dict = {}
    places_by_town: dict = {}
    for src, row in parse_all(today, town):
        e = row.entry
        t = report.setdefault(e.town_id, {"publish": 0, "queue": 0, "reject": 0, "lines": []})
        t[row.decision] += 1
        if row.decision == "reject":
            t["lines"].append(f"REJECT {e.name}: {row.why}")
            continue
        status = "verified" if row.decision == "publish" else "queued"
        if row.role:
            if e.town_id not in places_by_town:
                cur.execute("SELECT id, slug, name, category, coalesce(address, '') FROM places WHERE town_id = %s", (e.town_id,))
                places_by_town[e.town_id] = cur.fetchall()
            pid, slug, name, *_ = role_target(row, places_by_town[e.town_id])
            hp.write_role(cur, pid, row.role, e, today, status=status, schedule_text=row.hours_text)
            t["lines"].append(f"{status.upper()} role {row.role} on {slug} (id {pid}) <- {e.name}" + (f"  why: {row.why}" if row.why else ""))
            continue
        action = hp.write_entry(cur, e, today, status=status)
        cur.execute("SELECT id FROM places WHERE town_id = %s AND slug = %s", (e.town_id, e.slug))
        pid = cur.fetchone()[0]
        n_hours, n_exc = hp.write_schedule(cur, pid, row.weekly, row.dates, row.closed, e.source_url, today)
        t["lines"].append(f"{status.upper()} {action} {e.slug} (id {pid}) hours {n_hours} exceptions {n_exc}"
                          + (f"  why: {row.why}" if row.why else ""))
    return report


def main(argv: list[str]) -> int:
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    mode = ap.add_mutually_exclusive_group(required=True)
    mode.add_argument("--dry-run", action="store_true")
    mode.add_argument("--write", action="store_true", help="1c: write to the DB (live needs --prod + ALLOW_PROD_WRITE=help_sources)")
    mode.add_argument("--site-json", metavar="FILE", help="the town's rows as the site reads them, for a local build (HELP_ROWS_FILE); needs --town")
    ap.add_argument("--town", help="only this town's sources")
    ap.add_argument("--today", type=date.fromisoformat, default=date.today())
    from db.db import connect   # reads --prod from sys.argv (the write guard); argv here is a copy that still holds it
    args = ap.parse_args([a for a in argv if a != "--prod"])
    if args.town and args.town not in hp.TOWN_NAMES:
        ap.error(f"no help sources for {args.town!r}")
    if args.dry_run:
        return dry_run(args.today, args.town)
    if args.site_json:
        if not args.town:
            ap.error("--site-json needs --town")
        from scrapers import help_geocode
        rows = site_rows(args.town, args.today, help_geocode._fetcher_for(args.town))
        Path(args.site_json).write_text(json.dumps(rows, ensure_ascii=False, indent=1), encoding="utf-8", newline="\n")
        print(f"{args.town}: {len(rows['entries'])} rows, {sum(e['lat'] is None for e in rows['entries'])} without coordinates -> {args.site_json}")
        return 0
    if not args.town:   # the other towns' rows are kept by the weekly check since 27 Nov 2026; their fixtures are older than the rows
        ap.error("--write needs --town: it writes from the saved pages, which are older than the other towns' rows")
    conn = connect()
    try:
        with conn.cursor() as cur:
            report = write(cur, args.today, args.town)
            from scrapers import help_geocode   # lat/lon for the new rows (owner 2026-11-28); fills only NULL coordinates
            geo = help_geocode.fill(cur, help_geocode._fetcher_for, args.town)
            print(f"coordinates: {len(geo.found)} found, {len(geo.missed)} left empty")
        conn.commit()
    finally:
        conn.close()
    for town, t in report.items():
        print(f"=== {town}: publish {t['publish']}, queue {t['queue']}, reject {t['reject']}")
        for line in t["lines"]:
            print("  " + line)
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
