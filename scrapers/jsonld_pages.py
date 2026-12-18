"""An event listing read through the schema.org Event JSON-LD on its own pages (kind jsonld_page, owner 2026-12-18).

First user: Brookings Regional Growth Alliance (growthalliance.org/events/, The Events Calendar), where Visit Brookings moved in Dec 2026;
its ?ical=1 answers 410 on both domains. Used by the events parser (scrapers/event_sources.py, source "chamber") and by the sports
provider visitbrookings (sports/adapters/visitbrookings.py, SDSU Club Hockey).

Paging: page 1 is the configured url; each next page is the page's own rel="next" link, only on the same host, a /page/N/ path under the
first url's path, no query. Reading stops at the first of: no next link (the whole list was read), the last start on a page is
`horizon_days` or more ahead, `max_pages` pages, a page with no events, a refused or failed later page (page 1 failing still raises).
The horizon is judged on the JSON-LD's own date (startDate[:10]) against today's UTC date: at most a day out, on a 30-day window.

jsonld_offset_is_local: the site's WordPress is set to UTC+0 while organisers type local time, so its JSON-LD labels the local wall clock
"+00:00" (growthalliance.org, 24/24 event times on pages 1-2 checked against the visible page, 18 Dec 2026). With the flag, a +00:00
offset is replaced by the town zone's offset FOR THAT DATE (America/Chicago: CST -06:00 in winter, CDT -05:00 in summer), the clock kept.
Any other offset, or none, takes the normal path. The Events Calendar's all-day form (00:00:00 - 23:59:59 local) ends at the next local
midnight, the shape the iCal export gave (site/src/lib/local-day.ts isAllDay).
"""
from __future__ import annotations

import html
import re
from dataclasses import dataclass, field
from datetime import date, datetime, time, timedelta, timezone
from typing import Callable
from urllib.parse import urlparse
from zoneinfo import ZoneInfo

HORIZON_DAYS = 30
MAX_PAGES = 4
_A_TAG = re.compile(rb"<a\b[^>]*>", re.S | re.I)
_HREF = re.compile(rb'\bhref="([^"]+)"', re.I)
_REL_NEXT = re.compile(rb'\brel="next"', re.I)
_PAGE_PATH = re.compile(r"/(?:.+/)?page/\d+/")


def next_page_url(page: bytes, first_url: str) -> str | None:
    """The page's own rel="next" link, when it is on the first url's host, a /page/N/ path under the first url's path, and has no query."""
    first = urlparse(first_url)
    for tag in _A_TAG.findall(page):
        href = _HREF.search(tag)
        if not _REL_NEXT.search(tag) or not href:
            continue
        url = html.unescape(href.group(1).decode("utf-8", "replace"))
        u = urlparse(url)
        if (u.scheme == "https" and u.netloc.lower() == first.netloc.lower() and not u.query and not u.fragment
                and _PAGE_PATH.fullmatch(u.path) and u.path.startswith(first.path or "/")):
            return url
    return None


def _event_days(nodes: list[dict]) -> list[date]:
    out = []
    for n in nodes:
        if n.get("@type") == "Event":
            try:
                out.append(date.fromisoformat(str(n.get("startDate") or "")[:10]))
            except ValueError:
                continue
    return out


@dataclass
class PagesRead:
    blocks: list[str] = field(default_factory=list)  # every ld+json block of the pages read, in page order
    pages: int = 0
    complete: bool = False          # no next link: the list was read to its end
    last_day: date | None = None    # the latest start day on the pages read (the JSON-LD's own date)

    def nodes(self) -> list[dict]:
        from scrapers.event_sources import _jsonld_nodes
        return _jsonld_nodes("".join(f'<script type="application/ld+json">{b}</script>' for b in self.blocks).encode("utf-8"))


def read_pages(first_url: str, get: Callable[[str], bytes | None], *, horizon_days: int = HORIZON_DAYS, max_pages: int = MAX_PAGES,
               today: date | None = None, log: Callable[[str], None] = print) -> PagesRead:
    """`get(url)` -> the body of a 200, None for a refusal (robots.txt, the 403 rule), an exception for anything else."""
    from scrapers.event_sources import _LD_JSON, _jsonld_nodes
    today = today or datetime.now(timezone.utc).date()
    horizon = today + timedelta(days=horizon_days)
    out, url = PagesRead(), first_url
    while url:
        if out.pages >= max_pages:
            log(f"stopped at {max_pages} pages before {horizon.isoformat()} (last start {out.last_day})")
            break
        try:
            page = get(url)
        except Exception as exc:  # noqa: BLE001 -- a later page failing keeps what was read; page 1 failing is the source's error
            if out.pages == 0:
                raise
            log(f"{url} not read ({str(exc)[:100]}); keeping {out.pages} page(s)")
            break
        if page is None:
            if out.pages:
                log(f"{url} refused; keeping {out.pages} page(s)")
            break
        out.pages += 1
        out.blocks += [b.decode("utf-8", "replace") for b in _LD_JSON.findall(page)]
        days = _event_days(_jsonld_nodes(page))
        if days:
            out.last_day = max([d for d in (out.last_day,) if d] + days)
        url = next_page_url(page, first_url)
        if url is None:
            out.complete = True
        elif not days or out.last_day >= horizon:
            break
    return out


def _wall(value, zone: ZoneInfo, offset_is_local: bool) -> datetime | None:
    try:
        dt = datetime.fromisoformat(str(value))
    except (TypeError, ValueError):
        return None
    if dt.tzinfo is None or (offset_is_local and dt.utcoffset() == timedelta(0)):
        return dt.replace(tzinfo=zone)   # the clock kept; the zone's own offset for that date (DST included)
    return dt.astimezone(zone)


def localize(nodes: list[dict], tzname: str, offset_is_local: bool) -> list[dict]:
    """Event nodes with startDate/endDate as local ISO times (see the module text); other nodes and unreadable dates unchanged."""
    zone = ZoneInfo(tzname)
    out = []
    for n in nodes:
        if n.get("@type") != "Event":
            out.append(n)
            continue
        start, end = _wall(n.get("startDate"), zone, offset_is_local), _wall(n.get("endDate"), zone, offset_is_local)
        if start and end and start.time() == time(0) and (end.hour, end.minute, end.second) == (23, 59, 59):
            end = datetime.combine(end.date() + timedelta(days=1), time(0), tzinfo=zone)
        out.append({**n, **({"startDate": start.isoformat()} if start else {}), **({"endDate": end.isoformat()} if end else {})})
    return out
