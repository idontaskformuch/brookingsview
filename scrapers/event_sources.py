"""Event source registry -- Recurring-traffic layer handoff, Phase 3 part 1.

Before this: scrapers/parsers/events.py dispatched on each sub-source's
`kind` field via a hardcoded if/elif chain inside fetch()/parse(). Adding a
new kind (e.g. Broomfield's planned WebTrac HTML-scrape fallback) meant
editing that control flow directly. This module is the uniform, extensible
replacement: a `kind` string maps to a registered fetch/parse pair, and
EventsParser (unchanged in every other respect) looks sources up here
instead of branching on kind itself.

Per-town specifics (source name, URL, enabled/kind) still live entirely in
configs/<town_id>.json's events.sources[] -- this module only maps
kind -> HOW to fetch and parse that kind of source, never town-specific
data. Config-driven, not town-hardcoded, same as every other registry in
this codebase (see scrapers/runner.py's own REGISTRY for the parser-type
equivalent this deliberately mirrors the shape of).

Every function here is extracted VERBATIM from the pre-refactor
scrapers/parsers/events.py (same regex, same encoding fallback order, same
text-sanity checks) -- a behavior-preserving move, not a rewrite. See
tests/test_event_sources.py, which asserts on real quirks already
documented and fixed once (the P15M REFRESH-INTERVAL bug, the
utf-8/cp1252/replace decode fallback order) so a future edit here can't
silently reintroduce either.
"""
from __future__ import annotations

import html as _html
import json
import re
import time
from dataclasses import dataclass
from datetime import date, datetime, timedelta, timezone
from typing import Callable
from urllib.parse import parse_qs, urlparse
from zoneinfo import ZoneInfo

from db.db import content_hash
from scrapers import chicago_library_events, chicago_park_events, event_sources_html, glasgow_life_events
from scrapers.polite_fetch import PoliteFetcher, Refused
from scrapers.user_agent import SITE_DOMAINS
from scrapers.text_sanity import is_suspicious

# Events correctness Phase 1 (2026-10-08): confirmed live -- a Brookings
# chamber ICS LOCATION once came through as the bare two-letter string "SD"
# (the organizer's own calendar platform apparently truncated "Brookings,
# SD" down to just the state code in its export; the live feed no longer
# even has a LOCATION for this entry, so the exact upstream cause can't be
# re-diagnosed, but the symptom -- a bare state code stored as if it were a
# venue name -- is cheap to catch generically). No real venue name is ever
# exactly a US state/territory abbreviation, so this is a safe, narrow
# check: it never flags a legitimate short venue ("Zoom", "The Pub"),
# only an exact 2-letter match. is_suspicious() (text_sanity.py) is
# deliberately scoped to character-level corruption (mojibake, replacement
# chars) -- this is a different, semantic check, so it stays separate
# rather than being folded into that function.
_US_STATE_CODES = frozenset("""
    AL AK AZ AR CA CO CT DE FL GA HI ID IL IN IA KS KY LA ME MD MA MI MN MS
    MO MT NE NV NH NJ NM NY NC ND OH OK OR PA RI SC SD TN TX UT VT VA WA WV
    WI WY DC AS GU MP PR VI
""".split())


def _is_bare_state_code(text: str) -> bool:
    return text.strip().upper() in _US_STATE_CODES

# See module docstring -- Tockify-exported ICS feeds' X-PUBLISHED-TTL/
# REFRESH-INTERVAL:P15M is malformed RFC 5545 (missing the "T" duration
# designator; "P15M" parses as 15 MONTHS, which the icalendar package
# rejects outright, throwing for the WHOLE document). We never read these
# fields anyway (refresh_minutes governs fetch cadence on our side), so
# they're stripped before parsing with no information loss.
_BAD_REFRESH_PROPS = re.compile(rb"^(X-PUBLISHED-TTL|REFRESH-INTERVAL):.*\r?\n", re.MULTILINE)


def _decode_ics(source_name: str, ics_bytes: bytes) -> str:
    """Decode ICS bytes ourselves, explicitly, instead of handing raw bytes
    to icalendar.Calendar.from_ical() and letting its internal to_unicode()
    decide -- that helper assumes utf-8-sig and, on a UnicodeDecodeError,
    silently retries with errors="replace", swallowing a bad charset into
    replacement characters with no warning surfaced anywhere. Try utf-8
    strict first (correct for every confirmed source so far), then cp1252
    (a library staffer pasting Windows-authored smart quotes/en-dashes into
    a calendar tool that doesn't re-encode). Only fall back to lossy
    replacement, loudly logged, if neither succeeds."""
    for encoding in ("utf-8", "cp1252"):
        try:
            return ics_bytes.decode(encoding)
        except UnicodeDecodeError:
            continue
    print(f"    [events:{source_name}] kunde inte avkoda som utf-8 eller cp1252 -- "
          "faller tillbaka på utf-8 med ersättningstecken (kontrollera källans charset)")
    return ics_bytes.decode("utf-8", errors="replace")


def _to_iso(dt, tzname: str) -> str | None:
    """icalendar ger antingen date eller datetime; normalisera till ISO-sträng.

    En DTSTART/DTEND utan explicit UTC-offset eller TZID ("floating time"
    enligt RFC 5545) representerar väggklockan PÅ ORTEN -- aldrig UTC. En
    källa som publicerar "19:00" menar 19:00 lokal tid, inte 19:00 UTC (vilket
    för en västkusttid är runt middag lokalt -- fel klockslag, och för sena
    kvällsevent kan det även hamna på fel kalenderdag lokalt). tzname är
    alltid KÄLLANS egen ort (configs/<town_id>.json:s "timezone"), aldrig
    UTC eller körmaskinens egen tid -- se ai_pipeline/time.ts-motsvarigheten
    på sajtsidan för samma disciplin.
    """
    if dt is None:
        return None
    tz = ZoneInfo(tzname)
    if isinstance(dt, datetime):
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=tz)
        return dt.isoformat()
    # rent datum (heldagsevent) -> lokal midnatt, inte UTC-midnatt (som kan
    # falla på fel kalenderdag i lokal tid)
    return datetime(dt.year, dt.month, dt.day, tzinfo=tz).isoformat()


# Every request through scrapers/polite_fetch.py (owner 2026-11-13, proposal 4): purpose "source", so the runner's refresh_minutes keeps
# the cadence, but each request is logged and a 403/challenge makes the feed link-only (rule 13). robots.txt in STANDARD mode: these are
# structured feeds the code parses (iCal, REST), no model reads them; a disallow for us or for `*` always stops (owner 2026-11-13).
def _fetcher(source_cfg: dict, headers: dict) -> PoliteFetcher:
    ua = headers["User-Agent"]
    town_id = next((t for t, d in SITE_DOMAINS.items() if f"//{d}/" in ua), None)
    # "_purpose": "dryrun" only from scripts/dry_run_event_source.py (one fetch per URL per day, a saved copy after that)
    return PoliteFetcher(source_cfg.get("_purpose", "source"), town_id, ua=ua)


def _get(fetcher: PoliteFetcher, source_cfg: dict, url: str, params: dict | None = None) -> bytes | None:
    """The body of a 200, None when polite_fetch refuses (printed, not an error), an exception for any other answer."""
    got = fetcher.get(url, params=params)
    if isinstance(got, Refused):
        print(f"    [events:{source_cfg.get('name')}] {got.reason} -- hämtas inte")
        return None
    if got.status != 200:
        raise RuntimeError(f"{url} answered {got.status if got.status else 'nothing'}")
    return got.body


EMPTY_BODY_PREFIX = "warning: empty response body: "  # + ", "-joined source names; scripts/check_freshness.py parses it


class EmptyBody(Exception):
    """A feed answered 200 with an empty body. Transient: scrapers/parsers/events.py skips the source (its rows stay as they are) and records
    the name in scrape_runs.docs_last_error, where ops.ical-empty (scripts/check_freshness.py) opens an issue when it lasts > 3 days.
    `fallback`: the JSON-LD page read instead (source config jsonld_fallback_url, owner 2026-12-01), marked with JSONLD_MARKER; the
    parser then reads its rows from that page, and the feed still counts as empty for ops.ical-empty."""

    def __init__(self, name, fallback: bytes | None = None):
        super().__init__(name)
        self.fallback = fallback


# Visit Brookings (owner 2026-12-01): ?ical=1 answered 200 with an empty body 26-28 Nov. Then, and only then, the events come from the
# schema.org Event JSON-LD on the listing's page 1 (jsonld_fallback_url). Same host as the feed; never a /page/ address or ?eventDate=/
# ?paged= (robots.txt disallows them); PoliteFetcher keeps the Crawl-delay. Deterministic parsing only: /events/ is llm_excluded.
JSONLD_MARKER = b"--JSONLD-FALLBACK--\n"
_LD_JSON = re.compile(rb'<script[^>]+type="application/ld\+json"[^>]*>(.*?)</script>', re.S | re.I)


def _fallback_ok(url: str | None, feed_url: str) -> bool:
    if not url:
        return False
    u, f = urlparse(url), urlparse(feed_url)
    q = parse_qs(u.query)
    return (u.scheme == "https" and u.netloc.lower() == f.netloc.lower() and "/page/" not in u.path
            and not any(k in q for k in ("eventDate", "paged")))


_OCCURRENCE_TAIL = re.compile(r"/\d{4}-\d{2}-\d{2}/(?:\d+/)?$")


def occurrence_url(url: str) -> str:
    """The event's url without a trailing occurrence date ("/event/x/2026-12-05/" and "/event/x/2026-12-05/2/" -> "/event/x/"): the feed
    and the page do not always name an occurrence the same way; the identity key holds the day separately."""
    return _OCCURRENCE_TAIL.sub("/", url)


def html_text(value) -> str:
    """A JSON-LD text field as plain text: entities decoded, tags dropped, spaces collapsed."""
    text = re.sub(r"<[^>]+>", " ", _html.unescape(str(value or "")))
    return re.sub(r"\s+", " ", _html.unescape(text)).strip()


def _jsonld_nodes(page: bytes) -> list[dict]:
    out: list[dict] = []
    for block in _LD_JSON.findall(page):
        try:
            data = json.loads(block)
        except ValueError:
            continue
        items = data if isinstance(data, list) else data.get("@graph", [data]) if isinstance(data, dict) else []
        out += [n for n in items if isinstance(n, dict)]
    return out


def _jsonld_time(value, tzname: str) -> str | None:
    try:
        dt = datetime.fromisoformat(str(value))
    except (TypeError, ValueError):
        return None
    return _to_iso(dt, tzname)


def events_from_jsonld_nodes(source_name: str, nodes: list[dict], tzname: str) -> list[dict]:
    """Event nodes -> events rows in the iCal path's shape. A node without a name or a start is skipped. Identity: the event's own
    URL + start day ("jsonld:<url>#<YYYY-MM-DD>"); EventsParser.before_upsert gives a row the feed's identity when one exists."""
    records = []
    seen: set[tuple] = set()   # The Events Calendar lists some events in both of its ld+json blocks: one row per (url, start)
    for n in nodes:
        if n.get("@type") != "Event":
            continue
        if (n.get("url"), n.get("startDate")) in seen:
            continue
        seen.add((n.get("url"), n.get("startDate")))
        title, starts_at = html_text(n.get("name")), _jsonld_time(n.get("startDate"), tzname)
        url = str(n.get("url") or "").strip() or None
        if not title or not starts_at or is_suspicious(title):
            continue
        loc = n.get("location") if isinstance(n.get("location"), dict) else {}
        addr = loc.get("address") if isinstance(loc.get("address"), dict) else {}
        parts = [loc.get("name"), addr.get("streetAddress"), addr.get("addressLocality"), addr.get("addressRegion"),
                 addr.get("postalCode"), addr.get("addressCountry")]
        venue = ", ".join(html_text(p) for p in parts if p and str(p).strip()) or None
        if venue and is_suspicious(venue):
            venue = None
        description = html_text(n.get("description")) or None
        uid = f"jsonld:{url}#{str(n.get('startDate'))[:10]}"
        records.append({
            "title": title, "starts_at": starts_at, "ends_at": _jsonld_time(n.get("endDate"), tzname), "venue": venue,
            "source": source_name, "url": url,
            "raw_data": {"uid": uid, "description": None if is_suspicious(description) else description, "via": "jsonld"},
            "content_hash": content_hash("events", source_name, uid),
        })
    return records


def parse_events_jsonld(source_name: str, page: bytes, tzname: str) -> list[dict]:
    return events_from_jsonld_nodes(source_name, _jsonld_nodes(page), tzname)


def _fetch_jsonld_page(source_cfg: dict, headers: dict) -> bytes | None:
    """kind jsonld_page (scrapers/jsonld_pages.py): the listing's pages up to horizon_days ahead; the blob keeps only their ld+json blocks
    and the source's jsonld_offset_is_local flag (parse gets no source config)."""
    from scrapers import jsonld_pages
    url = source_cfg.get("url")
    if not url:
        return None
    fetcher = _fetcher(source_cfg, headers)
    got = jsonld_pages.read_pages(url, lambda u: _get(fetcher, source_cfg, u),
                                  horizon_days=int(source_cfg.get("horizon_days", jsonld_pages.HORIZON_DAYS)),
                                  max_pages=int(source_cfg.get("max_pages", jsonld_pages.MAX_PAGES)),
                                  log=lambda line: print(f"    [events:{source_cfg.get('name')}] {line}"))
    if not got.pages:
        return None
    print(f"    [events:{source_cfg.get('name')}] {got.pages} page(s) read, last start {got.last_day}"
          f"{' (whole list)' if got.complete else ''}")
    return json.dumps({"offset_is_local": bool(source_cfg.get("jsonld_offset_is_local")), "pages": got.pages,
                       "blocks": got.blocks}, ensure_ascii=False).encode("utf-8")


def _parse_jsonld_page(source_name: str, blob: bytes, tzname: str) -> list[dict]:
    from scrapers import jsonld_pages
    data = json.loads(blob)
    nodes = jsonld_pages.PagesRead(blocks=data["blocks"]).nodes()
    return events_from_jsonld_nodes(source_name, jsonld_pages.localize(nodes, tzname, data["offset_is_local"]), tzname)


def _fetch_ical(source_cfg: dict, headers: dict) -> bytes | None:
    url = source_cfg.get("url")
    if not url:
        return None
    body = _get(_fetcher(source_cfg, headers), source_cfg, url)
    if body is not None and not body.strip():
        # 2026-11-26 (Thanksgiving) the Visit Brookings feed answered 200 with an empty body. Transient: no blob, so the source is skipped
        # like a failed fetch and its rows stay as they are, instead of "kunde inte tolka ICS: Found no components ...".
        print(f"    [events:{source_cfg.get('name')}] warning: empty response body -- hoppar över, provas igen nästa körning")
        fallback = None
        alt = source_cfg.get("jsonld_fallback_url")
        if alt and not _fallback_ok(alt, url):
            print(f"    [events:{source_cfg.get('name')}] jsonld_fallback_url {alt!r} refused (other host, /page/ or ?eventDate=/?paged=)")
        elif alt:
            page = _get(_fetcher(source_cfg, headers), source_cfg, alt)
            if page and page.strip():
                print(f"    [events:{source_cfg.get('name')}] reads the JSON-LD on {alt} instead (owner 2026-12-01)")
                fallback = JSONLD_MARKER + page
        raise EmptyBody(source_cfg.get("name"), fallback)
    return body


def _categories(component) -> list[str]:
    """The feed's own CATEGORIES (e.g. The Events Calendar: "Sports,University"), in feed order, no repeats; [] when the feed has none."""
    out: list[str] = []
    raw = component.get("CATEGORIES")
    for prop in (raw if isinstance(raw, list) else [raw]) if raw is not None else []:
        for cat in getattr(prop, "cats", None) or []:
            name = str(cat).strip()
            if name and name not in out:
                out.append(name)
    return out


def _parse_ical(source_name: str, ics_bytes: bytes, tzname: str) -> list[dict]:
    if ics_bytes.startswith(JSONLD_MARKER):   # the feed was empty; _fetch_ical read the JSON-LD page instead
        return parse_events_jsonld(source_name, ics_bytes[len(JSONLD_MARKER):], tzname)
    try:
        from icalendar import Calendar
    except ImportError:
        print("    [events] paketet 'icalendar' saknas -- lägg till i requirements.txt")
        return []

    ics_text = _decode_ics(source_name, _BAD_REFRESH_PROPS.sub(b"", ics_bytes))

    try:
        cal = Calendar.from_ical(ics_text)
    except Exception as exc:  # noqa: BLE001 — trasig ICS ska inte krascha hela körningen
        print(f"    [events:{source_name}] kunde inte tolka ICS: {exc}")
        return []

    records = []
    for component in cal.walk("VEVENT"):
        uid = str(component.get("UID", ""))
        title = str(component.get("SUMMARY", "")).strip()
        if not title:
            continue

        # Text-sanity-koll (se scrapers/text_sanity.py) -- fångar en
        # felaktigt avkodad post INNAN den når databasen/AI-pipelinen, inte
        # efteråt. En trasig TITEL gör hela posten oanvändbar (rubriken är
        # det enda garanterat synliga fältet) så den posten hoppas över
        # helt; en trasig plats/beskrivning nollas bara ut -- resten av
        # posten är fortfarande användbar.
        if is_suspicious(title):
            print(f"    [events:{source_name}] misstänkt text i titel, hoppar över post "
                  f"(uid={uid}): {title[:80]!r}")
            continue

        dtstart = component.get("DTSTART")
        dtend = component.get("DTEND")
        starts_at = _to_iso(dtstart.dt, tzname) if dtstart else None
        ends_at = _to_iso(dtend.dt, tzname) if dtend else None

        location = str(component.get("LOCATION", "")).strip() or None
        description = str(component.get("DESCRIPTION", "")).strip() or None
        url = str(component.get("URL", "")).strip() or None
        categories = _categories(component)

        if is_suspicious(location):
            print(f"    [events:{source_name}] misstänkt text i plats (uid={uid}), nollar fältet")
            location = None
        elif location and _is_bare_state_code(location):
            print(f"    [events:{source_name}] plats är bara en delstatskod (uid={uid}): {location!r}, nollar fältet")
            location = None
        if is_suspicious(description):
            print(f"    [events:{source_name}] misstänkt text i beskrivning (uid={uid}), nollar fältet")
            description = None

        records.append({
            "title": title,
            "starts_at": starts_at,
            "ends_at": ends_at,
            "venue": location,
            "source": source_name,
            "url": url,
            "raw_data": {"uid": uid, "description": description, **({"categories": categories} if categories else {})},
            # 2026-10-02, item D3: content_hash used to include starts_at and
            # title -- found live (a real, user-reported duplicate):
            # "BPN October Meetup - Fly Boy Donuts" (Brookings chamber_business)
            # has the SAME source uid but was scraped at two different
            # starts_at values (Oct 6 and Oct 8) after the organizer corrected
            # the date on GrowthZone's own site between two scrape runs.
            # Hashing starts_at in meant the corrected row looked like a
            # brand-new event (DIFFERENT hash) rather than an update to the
            # same one, so ON CONFLICT DO NOTHING left the old, now-wrong row
            # sitting alongside the new one forever. (source_name, uid) alone
            # is the real, stable identity here -- confirmed safe for
            # recurring series too: a live check of "Free Food Giveaway
            # (Every Sunday)" showed every occurrence already carries its own
            # distinct per-occurrence uid (Tockify's own numbering), not one
            # shared uid relying on starts_at to tell occurrences apart.
            # EventsParser.update_columns (see scrapers/parsers/events.py)
            # makes a hash match actually overwrite the stale fields instead
            # of silently doing nothing.
            "content_hash": content_hash("events", source_name, uid),
        })
    return records


# CivicPlus / CivicEngage city calendars (e.g. broomfield.org, which publishes one
# iCal feed per calendar category at /common/modules/iCalendar/iCalendar.aspx?
# catID=N&feed=calendar -- robots.txt allows /common/modules/ and only forbids
# /RSS.aspx, which is never fetched). Two properties make the generic "ical" kind
# unfit as-is:
#   * most categories are GOVERNANCE calendars (council, boards, commissions,
#     hearings), not public events -- only public events may be published, so
#     meeting-type titles are dropped here;
#   * LOCATION carries HTML (a <p><a href=google-maps>... block) and the event's own
#     page link sits in DESCRIPTION as a bare URL rather than in URL.
# Everything else (floating-time localisation, text sanity, content_hash keyed on
# the feed's own UID) is the shared _parse_ical().
_NON_EVENT_TITLE_RE = re.compile(
    r"\b(meeting|hearing|study session|work session|special session|board|commission|committee|council|"
    r"trustees|public notice|notice of|agenda|executive session)\b",
    re.IGNORECASE,
)
_TAG_RE = re.compile(r"<[^>]+>")
_URL_ONLY_RE = re.compile(r"^https?://\S+$")


def _strip_html(text: str) -> str:
    import html as _html
    return " ".join(_html.unescape(_TAG_RE.sub(" ", text)).split())


def _parse_ical_civicplus(source_name: str, ics_bytes: bytes, tzname: str) -> list[dict]:
    out = []
    for rec in _parse_ical(source_name, ics_bytes, tzname):
        if _NON_EVENT_TITLE_RE.search(rec["title"]):
            print(f"    [events:{source_name}] hoppar över styrelse-/mötespost: {rec['title'][:70]!r}")
            continue
        venue = rec.get("venue")
        if venue and "<" in venue:
            venue = _strip_html(venue) or None
        rec["venue"] = venue
        desc = ((rec.get("raw_data") or {}).get("description") or "").strip()
        if not rec.get("url") and _URL_ONLY_RE.match(desc):
            rec["url"] = desc
            rec["raw_data"]["description"] = None
        out.append(rec)
    return out


# ChamberMaster/GrowthZone (Brookings Area Chamber of Commerce, verified live
# 2026-09-05) publishes no bulk feed -- only a paginated HTML calendar-grid
# listing (source_cfg["listing_url"], e.g. .../events/Search) and a real
# per-event ICS export (source_cfg["ical_base_url"] + slug + ".ics"). This
# kind crawls the listing once to discover event slugs, then fetches each
# slug's own well-formed ICS individually and parses it with the same
# _parse_ical() used by the "ical" kind above -- no separate HTML-scraping
# code for the actual event data itself, only for slug discovery.
#
# Window/cap chosen from a real live measurement (2026-09-05): a 120-day
# forward window returned 35 unique events (a full calendar year returned
# 227) -- comfortably under MAX_DETAIL_FETCHES, so a normal run fetches
# everything in range rather than silently truncating. Mirrors
# legistar_v1.py's own listing-then-per-item-fetch pattern (MAX_AGENDA_FETCHES
# / FETCH_DELAY_SECONDS) rather than inventing a new politeness convention.
LOOKAHEAD_DAYS = 120
MAX_DETAIL_FETCHES = 60
FETCH_DELAY_SECONDS = 0.25

# Matches both https://.../events/Details/<slug>?... and the
# /bpnevents/Details/<slug> variant (a distinct "module" on the same
# GrowthZone tenant, e.g. their Professional Network sub-brand) -- both
# resolve through the SAME /events/ICal/<slug>.ics endpoint, confirmed live.
_DETAILS_SLUG_RE = re.compile(r'/(?:events|bpnevents)/Details/([^"\'?]+)')

# Deliberately NOT events.py's own b"\n--EVENTSOURCE--\n" separator: that one
# already wraps this kind's entire combined blob as a single value in ITS
# outer join (see events.py fetch()/parse()). Reusing the same literal here
# would make a plain bytes.split() -- used by parse()'s reconstruction-from-
# snapshot fallback when self._blobs isn't cached -- shred this blob's own
# inner per-event boundaries too, since split() doesn't know about nesting.
_BLOB_SEPARATOR = b"\n--CHAMBEREVENTITEM--\n"


def _extract_event_slugs(html: str) -> list[str]:
    seen: dict[str, None] = {}
    for slug in _DETAILS_SLUG_RE.findall(html):
        seen.setdefault(slug, None)
    return list(seen)


def _fetch_html_listing_ical(source_cfg: dict, headers: dict) -> bytes | None:
    listing_url = source_cfg.get("listing_url")
    ical_base_url = source_cfg.get("ical_base_url")
    if not listing_url or not ical_base_url:
        return None

    today = datetime.now(timezone.utc).date()
    until = today + timedelta(days=LOOKAHEAD_DAYS)
    params = {
        "from": today.strftime("%m/%d/%Y"),
        "to": until.strftime("%m/%d/%Y"),
        "mode": "0",
    }
    fetcher = _fetcher(source_cfg, headers)
    listing = _get(fetcher, source_cfg, listing_url, params)
    if listing is None:
        return None
    slugs = _extract_event_slugs(listing.decode("utf-8", errors="replace"))[:MAX_DETAIL_FETCHES]

    blobs: dict[str, bytes] = {}
    for slug in slugs:
        try:
            blob = _get(fetcher, source_cfg, f"{ical_base_url}{slug}.ics")
            if blob is not None:
                blobs[slug] = blob
        except Exception as exc:  # noqa: BLE001 -- ett trasigt event ska inte fälla de andra
            print(f"    [events:chamber_business] fel vid hämtning av {slug}: {exc}")
        time.sleep(FETCH_DELAY_SECONDS)

    return _BLOB_SEPARATOR.join(slug.encode() + b"\n" + blob for slug, blob in blobs.items())


def _parse_html_listing_ical(source_name: str, combined: bytes, tzname: str) -> list[dict]:
    records: list[dict] = []
    for chunk in combined.split(_BLOB_SEPARATOR):
        if not chunk.strip():
            continue
        _slug, _, ics_bytes = chunk.partition(b"\n")
        records.extend(_parse_ical(source_name, ics_bytes, tzname))
    return records


# The Events Calendar's REST API (WordPress plugin "tribe"), e.g. Chipper's Lanes, whose Broomfield site hosts 100 Nickel (owner
# 2026-11-13): one GET of /wp-json/tribe/events/v1/events per run from yesterday, after a robots.txt check; the events data source's
# refresh_minutes (1440) keeps it to once a day. The feed covers every location of the chain, so only PUBLIC events at the configured
# city are kept: status 'publish', not hide_from_listings, venue.city == source_cfg["venue_city"] and that city among the event's
# categories (13 Nov: 4 of 14). The ticket link ("website", thundertix -- 403 to us) is kept as a link only, never fetched.
TRIBE_PER_PAGE = 50
_FREE_MARK_RE = re.compile(r"^\s*\*\*\s*free\s*\*\*\s*", re.IGNORECASE)


def _fetch_tribe_rest(source_cfg: dict, headers: dict) -> bytes | None:
    import json
    url = source_cfg.get("url")
    if not url:
        return None
    # From yesterday (UTC): the sub-source has no timezone, and a UTC "today" is already tomorrow on a Colorado evening.
    since = (datetime.now(timezone.utc).date() - timedelta(days=1)).isoformat()
    body = _get(_fetcher(source_cfg, headers), source_cfg, url, {"per_page": TRIBE_PER_PAGE, "start_date": since})
    if body is None:
        return None
    return json.dumps({"venue_city": source_cfg["venue_city"], "venue_label": source_cfg.get("venue_label"),
                       "response": json.loads(body)}).encode()


def _parse_tribe_rest(source_name: str, raw: bytes, tzname: str) -> list[dict]:
    import html as _html
    import json

    blob = json.loads(raw)
    city = blob["venue_city"]
    out: list[dict] = []
    for e in blob["response"].get("events", []):
        venue = e.get("venue") if isinstance(e.get("venue"), dict) else {}
        cats = {c.get("name") for c in e.get("categories", [])}
        if e.get("status") != "publish" or e.get("hide_from_listings") or venue.get("city") != city or city not in cats:
            continue
        title = _html.unescape(_strip_html(str(e.get("title", ""))))
        free = bool(_FREE_MARK_RE.match(title))
        title = _FREE_MARK_RE.sub("", title).strip()
        if not title or is_suspicious(title):
            continue
        tz = ZoneInfo(e.get("timezone") or tzname)
        starts = datetime.fromisoformat(e["start_date"]).replace(tzinfo=tz).isoformat() if e.get("start_date") else None
        ends = datetime.fromisoformat(e["end_date"]).replace(tzinfo=tz).isoformat() if e.get("end_date") else None
        place = ", ".join(p for p in (blob.get("venue_label") or venue.get("venue"), venue.get("address"), venue.get("city"),
                                      " ".join(p for p in (venue.get("state"), venue.get("zip")) if p)) if p)
        out.append({
            "title": title,
            "starts_at": starts,
            "ends_at": ends,
            "venue": place or None,
            "source": source_name,
            "url": e.get("url"),
            "raw_data": {"uid": str(e.get("id")), "description": _strip_html(str(e.get("description") or "")) or None,
                         "categories": sorted(c for c in cats if c), "ticket_url": e.get("website") or None,
                         "cost": e.get("cost") or None, **({"free": True} if free else {})},
            "content_hash": content_hash("events", source_name, str(e.get("id"))),
        })
    return out


@dataclass(frozen=True)
class EventSourceKind:
    """One recognized `kind` value for an events.sources[] entry.

    fetch(source_cfg, headers) -> raw bytes, or None to skip (no url set).
    parse(source_name, raw_bytes, tzname) -> normalized records, same shape
    run_source()/db.upsert_records() already expect from every parser.
    tzname is the town's own IANA zone (configs/<town_id>.json's
    "timezone") -- see _to_iso()'s docstring for why floating-time DTSTART
    values must be localized to it, never to UTC.
    """
    fetch: Callable[[dict, dict], bytes | None]
    parse: Callable[[str, bytes, str], list[dict]]
    # listed_from(raw_bytes) -> the day from which this reply is the COMPLETE list of the source's events, for a kind whose reply is
    # the whole table (not a window or a page). Only such a kind takes part in "gone from source" removal (scrapers/events_gone.py).
    listed_from: Callable[[bytes], date] | None = None


# "blocked" (policy-blocked, e.g. a robots.txt disallow) and "unconfirmed"
# (Stage 0 not yet verified) are deliberately NOT registered here -- they're
# not fetchable kinds at all, they're inert markers EventsParser checks for
# and skips BEFORE ever consulting this registry (see events.py). Only a
# kind with a real, working fetch+parse implementation belongs here.
EVENT_SOURCE_KINDS: dict[str, EventSourceKind] = {
    "ical": EventSourceKind(fetch=_fetch_ical, parse=_parse_ical),
    "ical_civicplus": EventSourceKind(fetch=_fetch_ical, parse=_parse_ical_civicplus),
    "html_listing_ics": EventSourceKind(fetch=_fetch_html_listing_ical, parse=_parse_html_listing_ical),
    # Brookings "chamber" since 18 Dec 2026 (scrapers/jsonld_pages.py): growthalliance.org/events/ pages, schema.org Event JSON-LD
    "jsonld_page": EventSourceKind(fetch=_fetch_jsonld_page, parse=_parse_jsonld_page),
    # Glasgow Life what's-on cards (see scrapers/glasgow_life_events.py)
    "glasgow_life": EventSourceKind(fetch=glasgow_life_events.fetch_pages, parse=glasgow_life_events.parse_pages),
    # The Events Calendar REST API, one city's public events (Chipper's Lanes / 100 Nickel, Broomfield)
    "tribe_rest": EventSourceKind(fetch=_fetch_tribe_rest, parse=_parse_tribe_rest),
    # Broomfield, owner 2026-12-02 (scrapers/event_sources_html.py): chamber GrowthZone (public events only), 4 Noses, the symphony
    "growthzone_public": EventSourceKind(fetch=event_sources_html.fetch_growthzone, parse=event_sources_html.parse_growthzone),
    "squarespace_events": EventSourceKind(fetch=event_sources_html.fetch_squarespace, parse=event_sources_html.parse_squarespace),
    "bso_concerts": EventSourceKind(fetch=event_sources_html.fetch_bso, parse=event_sources_html.parse_bso),
    # Chicago C3 (scrapers/chicago_park_events.py): Park District events from the City Data Portal (tn7v-6rnw), area by coordinates
    "cpd_portal_events": EventSourceKind(fetch=chicago_park_events.fetch_cpd_events, parse=chicago_park_events.parse_cpd_events,
                                         listed_from=chicago_park_events.listed_from),
    # Chicago C3 (scrapers/chicago_library_events.py): CPL events from the City Data Portal (vsdy-d8k7), same rules and removal
    "cpl_portal_events": EventSourceKind(fetch=chicago_library_events.fetch_cpl_events, parse=chicago_library_events.parse_cpl_events,
                                         listed_from=chicago_library_events.listed_from),
}
