"""HTML event sources for Broomfield (owner 2026-12-02): the chamber's GrowthZone calendar (public events only), 4 Noses Brewing's
Squarespace event list and the Broomfield Symphony Orchestra's concert list. Registered in scrapers/event_sources.py EVENT_SOURCE_KINDS.

Every request goes through PoliteFetcher (robots.txt first, the one ViewMediaBot UA, a 403 = link-only); every row links to the
source's own page for the event (`url`), which is the credit. Deterministic parsing only: no page text goes to a model.

* growthzone_public: the calendar month pages (never /events/search: the chamber's robots.txt disallows it), each event's details page
  for the chamber's own categories and fees, and the event's own .ics export only for an event that passes public_verdict(). The
  details page and the .ics are fetched once per run; a run is at most once a day (events refresh_minutes 1440).
* squarespace_events: the HTML list page only. Squarespace's robots.txt disallows ?format=ical and ?format=json for every agent, so
  those are never requested; the start/end come from each event's "add to Google Calendar" link (UTC) on the page itself.
* bso_concerts: the orchestra's home page, a date line ("Saturday, February 20, 2027 @ 7:30 PM", the year sometimes left out), a quoted
  title and a TICKETS link to SimpleTix per concert. The ticket link is kept as raw_data.ticket_url, never fetched.
"""
from __future__ import annotations

import html as _html
import json
import re
import time
from datetime import date, datetime, timedelta, timezone
from urllib.parse import urljoin, urlparse
from zoneinfo import ZoneInfo

from db.db import content_hash
from scrapers.text_sanity import is_suspicious

_BLOB_SEP = b"\n--HTMLEVENTITEM--\n"


def _text(fragment: str) -> str:
    """HTML -> one line of plain text (tags dropped, entities decoded, zero-width and narrow spaces normalised)."""
    t = re.sub(r"<(script|style)\b.*?</\1>", " ", fragment, flags=re.S | re.I)
    t = _html.unescape(re.sub(r"<[^>]+>", " ", t))
    return re.sub(r"\s+", " ", t.replace("​", "").replace(" ", " ").replace("\xa0", " ")).strip()


def _fetch(source_cfg: dict, headers: dict):
    from scrapers.event_sources import _fetcher, _get  # lazy: event_sources imports this module
    fetcher = _fetcher(source_cfg, headers)
    return lambda url: _get(fetcher, source_cfg, url)


# --- growthzone_public ------------------------------------------------------------------------------------------------------

# The chamber's own category ids (the <select> on members.broomfieldchamber.com/events/calendar/, 2026-12-02).
GZ_PUBLIC = {1: "Festivals & Celebrations", 2: "Arts & Culture", 3: "Community Services", 8: "Holiday", 9: "Clubs/Organizations",
             10: "Recreation & Sports"}
GZ_BUSINESS = {11: "Business Development", 12: "Chamber Business Resources", 13: "BCYP - Broomfield Chamber Young Professionals",
               19: "Leads Groups", 20: "Chamber Seminar / Workshop", 21: "Jobs"}
GZ_RIBBON = 18
GZ_OTHER = {4: "Government", 5: "Schools", 6: "Chamber Of Commerce", 7: "Continuing Education", 16: "Member Event",
            17: "Chamber Signature Event", 18: "Ribbon Cuttings"}  # neither public nor business on their own
_MEMBERS_ONLY = re.compile(r"\bmembers?[- ]only\b|\bexclusive(ly)? (to|for) (chamber )?members\b|\bfor chamber members only\b", re.I)
_B2B_TITLE = re.compile(r"\b(leads? group|networking|network|roundtable|mastermind|after hours|coffee|caffeine|conversations?|power partners|"
                        r"tabletop|lunch ?(&|and) ?learn|seminar|workshop|webinar|masterclass|board meeting|committee|ambassadors?|"
                        r"remote work|member (orientation|onboarding)|new member|b2b)\b", re.I)
_RIBBON_TITLE = re.compile(r"\b(ribbon[- ]cutting|grand opening)\b", re.I)
_PUBLIC_TEXT = re.compile(r"\b(open to the public|public is (welcome|invited)|everyone is welcome|all are welcome|free (and|&) open|"
                          r"family[- ]friendly|community is invited)\b", re.I)
_GZ_DETAILS = re.compile(r'/events/details/([^"\'?/#\s]+)', re.I)
_SLUG_DATE = re.compile(r"-(\d{2})-(\d{2})-(\d{4})-\d+$")
GZ_MAX_DETAILS = 90
GZ_DELAY_SECONDS = 1.0


def public_verdict(categories: list[int], title: str, text: str) -> tuple[bool, str]:
    """Owner 2026-12-02: only events open to the public. Member networking, members-only events, ribbon cuttings without a public part
    and business-to-business meetings are left out. Default no: an event needs one of the chamber's public categories or the words
    "open to the public" (or the like) in its own text. Returns (keep, the rule that decided)."""
    cats = set(categories)
    if _MEMBERS_ONLY.search(title) or _MEMBERS_ONLY.search(text):
        return False, "members only"
    if cats & set(GZ_BUSINESS):
        return False, "business category: " + ", ".join(GZ_BUSINESS[c] for c in sorted(cats & set(GZ_BUSINESS)))
    if _B2B_TITLE.search(title):
        return False, f"business/networking title ({_B2B_TITLE.search(title).group(0)!r})"
    public_cat = cats & set(GZ_PUBLIC)
    public_text = _PUBLIC_TEXT.search(text)
    if (GZ_RIBBON in cats or _RIBBON_TITLE.search(title)) and not (public_cat or public_text):
        return False, "ribbon cutting without a public part"
    if public_cat:
        return True, "public category: " + ", ".join(GZ_PUBLIC[c] for c in sorted(public_cat))
    if public_text:
        return True, f"says {public_text.group(0)!r}"
    return False, "no public category and no 'open to the public'"


_ICS_LOCATION = re.compile(r"^LOCATION[^:\r\n]*:(.*(?:\r?\n[ \t].*)*)", re.M)


def venue_in_broomfield(ics: str | None) -> tuple[bool, str]:
    """Owner 2026-12-02: a chamber event is kept only when its venue is in Broomfield -- the word Broomfield in the address or town
    of the event's own LOCATION. No LOCATION is a no (the chamber lists events across the metro area)."""
    m = _ICS_LOCATION.search(ics or "")
    loc = re.sub(r"\r?\n[ \t]", "", m.group(1)).replace("\\,", ",").replace("\\n", " ").strip() if m else ""
    if not loc:
        return False, "no venue address"
    if re.search(r"\bbroomfield\b", loc, re.I):
        return True, ""
    return False, f"venue outside Broomfield ({loc[:80]})"


def parse_gz_details(page: bytes) -> dict:
    t = page.decode("utf-8", errors="replace")
    box = re.search(r'class="[^"]*gz-event-details([^"]*)"', t)
    cats = sorted({int(c) for c in re.findall(r"category-(\d+)", box.group(1))}) if box else []
    title = re.search(r'<h1[^>]*class="[^"]*gz-pagetitle[^"]*"[^>]*>(.*?)</h1>', t, re.S)
    desc = re.search(r'class="[^"]*gz-event-description[^"]*"[^>]*>(.*?)<div class="[^"]*gz-event-facts', t, re.S)
    fees = re.search(r'<span[^>]*class="[^"]*gz-event-fees[^"]*"[^>]*>(.*?)</span>', t, re.S)
    return {"categories": cats, "title": _text(title.group(1)) if title else "", "description": _text(desc.group(1)) if desc else "",
            "fees": _text(fees.group(1)) if fees else ""}


def _month_pages(calendar_url: str, today: date) -> list[str]:
    nxt = (today.replace(day=1) + timedelta(days=32)).replace(day=1)
    return [calendar_url, urljoin(calendar_url, nxt.isoformat())]


def fetch_growthzone(source_cfg: dict, headers: dict, *, today: date | None = None, sleep=time.sleep) -> bytes | None:
    cal = source_cfg.get("calendar_url")
    if not cal or "/events/search" in cal.lower():
        return None
    today = today or datetime.now(timezone.utc).date()
    get = _fetch(source_cfg, headers)
    base = f"{urlparse(cal).scheme}://{urlparse(cal).netloc}"
    slugs: dict[str, None] = {}
    for page_url in _month_pages(cal, today):
        page = get(page_url)
        for slug in _GZ_DETAILS.findall((page or b"").decode("utf-8", errors="replace")):
            m = _SLUG_DATE.search(slug)
            if m and date(int(m.group(3)), int(m.group(1)), int(m.group(2))) < today - timedelta(days=1):
                continue  # the slug's own date is past: no request for it
            slugs.setdefault(slug, None)
    items = []
    for slug in list(slugs)[:GZ_MAX_DETAILS]:
        sleep(GZ_DELAY_SECONDS)
        page = get(f"{base}/events/details/{slug}")
        if page is None:
            continue
        det = parse_gz_details(page)
        keep, why = public_verdict(det["categories"], det["title"], f"{det['description']} {det['fees']}")
        item = {"slug": slug, "url": f"{base}/events/details/{slug}", **det, "keep": keep, "why": why}
        if keep:
            sleep(GZ_DELAY_SECONDS)
            ics = get(f"{base}/events/ICal/{slug}.ics")
            item["ics"] = ics.decode("utf-8", errors="replace") if ics else None
            in_town, where = venue_in_broomfield(item["ics"])
            if not in_town:
                item.update(keep=False, why=where)
        items.append(item)
    return json.dumps({"items": items}).encode()


def parse_growthzone(source_name: str, raw: bytes, tzname: str) -> list[dict]:
    from scrapers.event_sources import _parse_ical
    out: list[dict] = []
    for item in json.loads(raw)["items"]:
        if not item.get("keep") or not item.get("ics"):
            continue
        for rec in _parse_ical(source_name, item["ics"].encode("utf-8"), tzname):
            rec["url"] = rec.get("url") or item["url"]  # the chamber's own page for the event: the credit
            rec["raw_data"] = {**rec["raw_data"], "categories": [GZ_PUBLIC.get(c) or GZ_BUSINESS.get(c) or GZ_OTHER.get(c) or str(c)
                                                                for c in item["categories"]],
                               "fees": item.get("fees") or None, "kept_because": item["why"]}
            out.append(rec)
    return out


# --- squarespace_events -----------------------------------------------------------------------------------------------------

_SQ_ARTICLE = re.compile(r'<article class="eventlist-event([^"]*)"(.*?)</article>', re.S)
_SQ_GCAL = re.compile(r'google\.com/calendar/event\?action=TEMPLATE[^"]*?dates=(\d{8}T\d{6}Z)/(\d{8}T\d{6}Z)')
# Opening-hours notices in the same list ("Closed For Christmas", "Christmas Eve Hours", "Black Friday Hours", 4 Noses 2 Dec): not events.
_SQ_HOURS_NOTICE = re.compile(r"^\s*closed\b|\bhours\s*$", re.I)


def fetch_squarespace(source_cfg: dict, headers: dict) -> bytes | None:
    url = source_cfg.get("url")
    if not url or "format=" in url:
        return None  # robots.txt disallows ?format=ical / ?format=json on Squarespace
    page = _fetch(source_cfg, headers)(url)
    if page is None:
        return None
    return json.dumps({"page_url": url, "venue_label": source_cfg.get("venue_label"), "html": page.decode("utf-8", errors="replace")}).encode()


def _utc(stamp: str, tz: ZoneInfo) -> str:
    return datetime.strptime(stamp, "%Y%m%dT%H%M%SZ").replace(tzinfo=timezone.utc).astimezone(tz).isoformat()


def parse_squarespace(source_name: str, raw: bytes, tzname: str) -> list[dict]:
    blob = json.loads(raw)
    tz = ZoneInfo(tzname)
    out: list[dict] = []
    seen: set[tuple] = set()
    for classes, body in _SQ_ARTICLE.findall(blob["html"]):
        if "eventlist-event--upcoming" not in classes:
            continue
        link = re.search(r'<a href="([^"]+)" class="eventlist-title-link">(.*?)</a>', body, re.S)
        when = _SQ_GCAL.search(body)
        if not link or not when:
            continue
        title = _text(link.group(2))
        url = urljoin(blob["page_url"], _html.unescape(link.group(1)))
        if not title or is_suspicious(title) or _SQ_HOURS_NOTICE.search(title) or (url, when.group(1)) in seen:
            continue
        seen.add((url, when.group(1)))
        addr = re.search(r'class="eventlist-meta-address-maplink"[^>]*href="[^"]*\?q=([^"]+)"|href="[^"]*\?q=([^"]+)"[^>]*class="eventlist-meta-address-maplink"', body)
        address = _text(_html.unescape((addr.group(1) or addr.group(2)) if addr else ""))
        venue = ", ".join(p for p in (blob.get("venue_label"), address.replace(" United States", "")) if p) or None
        desc = re.search(r'<div class="eventlist-description">(.*)', body, re.S)
        description = _text(desc.group(1))[:2000] if desc else None
        uid = f"{urlparse(url).path}#{when.group(1)[:8]}"
        out.append({
            "title": title, "starts_at": _utc(when.group(1), tz), "ends_at": _utc(when.group(2), tz), "venue": venue,
            "source": source_name, "url": url,
            "raw_data": {"uid": uid, "description": None if is_suspicious(description) else description, "via": "squarespace_html"},
            "content_hash": content_hash("events", source_name, uid),
        })
    return out


# --- bso_concerts -----------------------------------------------------------------------------------------------------------

_MONTHS = {m: i for i, m in enumerate(("january", "february", "march", "april", "may", "june", "july", "august", "september", "october",
                                        "november", "december"), start=1)}
_BSO_DATE = re.compile(r"(?:Mon|Tues|Wednes|Thurs|Fri|Satur|Sun)day,\s+([A-Z][a-z]+)\s+(\d{1,2})(?:,\s*(\d{4}))?\s*@\s*(\d{1,2}):(\d{2})\s*([AP]M)"
                       r"([^\n]*)", re.I)
_BSO_TICKETS = re.compile(r'<a [^>]*href="(https://(?:www\.)?simpletix\.com/e/[^"]+)"[^>]*>', re.I)
_BSO_TITLE = re.compile(r"[“\"]([^”\"]{3,120})[”\"]")


def fetch_bso(source_cfg: dict, headers: dict) -> bytes | None:
    url = source_cfg.get("url")
    if not url:
        return None
    page = _fetch(source_cfg, headers)(url)
    if page is None:
        return None
    return json.dumps({"page_url": url, "venue_label": source_cfg.get("venue_label"), "html": page.decode("utf-8", errors="replace"),
                       "today": datetime.now(timezone.utc).date().isoformat()}).encode()


def _year_for(month: int, day: int, today: date) -> int:
    """A date line without a year ("Saturday, December 12 @ 7:30 PM"): the first such date from 60 days back on."""
    for year in (today.year, today.year + 1):
        if date(year, month, day) >= today - timedelta(days=60):
            return year
    return today.year + 1


def parse_bso(source_name: str, raw: bytes, tzname: str) -> list[dict]:
    blob = json.loads(raw)
    tz = ZoneInfo(tzname)
    today = date.fromisoformat(blob["today"])
    html_text = re.sub(r"<(script|style)\b.*?</\1>", " ", blob["html"], flags=re.S | re.I)
    out: list[dict] = []
    start = 0
    for tickets in _BSO_TICKETS.finditer(html_text):
        segment = html_text[start:tickets.start()]
        start = tickets.end()
        lines = [ln for ln in (_text(x) for x in re.split(r"<(?:br|/p|/h\d|/div|/li)[^>]*>", segment, flags=re.I)) if ln]
        text = "\n".join(lines)
        dates = list(_BSO_DATE.finditer(text))
        if not dates:
            continue
        quoted = _BSO_TITLE.search(text[dates[-1].end():])
        if quoted:
            title = quoted.group(1).strip()
        else:  # no quoted title (April 2027: "Beethoven – Piano Concerto No. 3"): the lines after the date up to "featuring"
            tail = text[dates[-1].end():].split("\n")
            words = []
            for ln in tail:
                if not ln or ln.lower().startswith("featuring"):
                    if words:
                        break
                    continue
                words.append(ln)
            title = re.sub(r"\s*(–|-)\s*", " – ", " ".join(words)).strip(" –") if words else ""
        if not title or is_suspicious(title):
            continue
        for d in dates:
            month = _MONTHS.get(d.group(1).lower())
            if not month:
                continue
            day = int(d.group(2))
            year = int(d.group(3)) if d.group(3) else _year_for(month, day, today)
            hour = int(d.group(4)) % 12 + (12 if d.group(6).upper() == "PM" else 0)
            starts = datetime(year, month, day, hour, int(d.group(5)), tzinfo=tz)
            rest = d.group(7) or ""
            # April 2027: "MATINEE" closes the line before the date line, not the date line itself (that line reads "TICKETS MATINEE":
            # the previous concert's ticket button text runs into it, as </a> does not break a line).
            before = text[:d.start()].rstrip("\n").rsplit("\n", 1)[-1]
            matinee = bool(re.search(r"matinee", rest, re.I) or re.search(r"\bmatinee\s*[:–-]?\s*$", before, re.I))
            uid = f"{urlparse(tickets.group(1)).path}#{starts.date().isoformat()}T{starts:%H%M}"
            out.append({
                "title": f"Broomfield Symphony Orchestra: {title}", "starts_at": starts.isoformat(), "ends_at": None,
                "venue": blob.get("venue_label"), "source": source_name, "url": blob["page_url"],
                "raw_data": {"uid": uid, "description": None, "ticket_url": _html.unescape(tickets.group(1)),
                             **({"sold_out": True} if re.search(r"sold out", rest, re.I) else {}),
                             **({"matinee": True} if matinee else {})},
                "content_hash": content_hash("events", source_name, uid),
            })
    return out
