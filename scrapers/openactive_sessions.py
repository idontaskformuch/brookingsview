"""Greater Manchester's leisure centres' weekly sessions from their OpenActive feeds, for /sports/<sport>/ (owner 1 Jan 2027,
.claude/specs/manchester-till-slapp.md). Licence CC BY 4.0: the operator is named on every page.

Resident question: where near me can I swim or play this sport, on which day, at what time and for what price?

A feed is a list of changes (RPDE): page after page through `next` until a page is empty. A "deleted" item takes its session away. Where a feed
ended is stored with its rows, so the next day asks only for what changed since; --full starts from the beginning.

England Netball (owner 2 Jan 2027) is the whole country too, a row per date: kept with a postcode of the region (AREA), its boroughs are the site's
(SessionVenue). Its page before the first session of 2027 is the start: the feed goes back to 2016, 191 pages. Names and e-mail addresses are not kept.

Left out here: everything that is not in the ten boroughs (Better's feed is the whole country: ONLY_VENUES), "Head Office", and `Slot` feeds (free court
times), which are never read. Which sessions are a sport, and which are gym, classes, spa or lessons, is decided by the site (site/src/lib/open-sessions.ts).

Not read (owner 1 Jan 2027): Bolton (refused), Bury and Rochdale (waiting for a yes). Tameside and Salford answered 403 in the middle of the feed on
1 Jan 2027 (CLAUDE.md rule 13: one more attempt at most, on another day, with the owner's word); Stockport's feed answers 500.

Stored in small_sports (migration 089), one row per feed: source_url = the address to go on from, rows = the sessions. A reading that fails or
leaves less than half of the rows changes nothing and alerts; the step stays green.

    python -m scrapers.openactive_sessions [--out F]     # dry run: read to the end; F is OPEN_SESSIONS_FILE for a local build
    python -m scrapers.openactive_sessions --apply       # manchester-scrape.yml
"""
from __future__ import annotations

import json
import re
import sys
from datetime import date, datetime, timedelta, timezone
from pathlib import Path

TOWN = "greater_manchester"
MAX_PAGES = 60
MAX_PAGE_BYTES = 20_000_000
CLOUD = "https://opendata.leisurecloud.live/api/feeds/{}"
FEEDS = {
    "trafford": CLOUD.format("TraffordCommunityLeisureTrust-live-session-series"),
    "wigan": CLOUD.format("WiganLeisureandCultureTrust-live-session-series"),
    "oldham": CLOUD.format("OldhamCommunityLeisure-live-session-series"),
    "oldham-dates": CLOUD.format("OldhamCommunityLeisure-live-scheduled-sessions"),  # the only one of the three with single dates
    "better": "https://better-admin.org.uk/api/openactive/better/session-series",
    "netball": "https://api.englandnetball.co.uk/api/openactive/sessions?afterId=256764&afterTimestamp=1784736379",
}
ONLY_VENUES = {"better": {"Debdale Outdoor Centre"}}  # the only one of Better's places with a Manchester postcode, 1 Jan 2027
DATED = {"oldham-dates", "netball"}  # a row per date: they come and go with the calendar
AREA = re.compile(r"^(?:M|OL|BL|SK|WN|WA)\d{1,2}[A-Z]? ?\d[A-Z]{2}$", re.I)
KEEP_DAYS = 60  # a netball date that is over: how long the series has run tells a weekly one from a single day
DAYS = ("Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday")


class BadRead(RuntimeError):
    pass


def up(data: dict, key: str):
    """A value of the session or of what it belongs to (`superEvent`)."""
    while isinstance(data, dict):
        if data.get(key):
            return data[key]
        data = data.get("superEvent")
    return None


def row_of(feed: str, item_id: str, data: dict) -> dict | None:
    """What the site needs of one item, or None for one it never shows."""
    if feed == "oldham-dates":
        return {"id": item_id, "series": str(data["superEvent"]).rsplit("/", 1)[-1], "start": data["startDate"][:16]}
    if feed == "netball":
        return netball_row(item_id, data)
    venue = (up(data, "location") or {}).get("name", "").strip()
    if not venue or venue == "Head Office" or venue not in ONLY_VENUES.get(feed, {venue}):
        return None
    times = [{k: v for k, v in {
        "days": sorted(DAYS.index(d.rsplit("/", 1)[-1]) for d in s.get("byDay") or []), "from": s["startTime"][:5], "to": s["endTime"][:5],
        "start": s["startDate"], "end": s.get("endDate")}.items() if v} for s in up(data, "eventSchedule") or []]
    if feed == "better":  # years of old schedules beside the running one
        today = datetime.now(timezone.utc).date().isoformat()
        times = [t for t in times if t.get("end", today) >= today]
    if not times:
        return None
    text = (data.get("attendeeInstructions") or data.get("description") or "").replace("\r\n", "\n").strip()
    return {"id": item_id, "name": " ".join(data["name"].split()), "venue": venue, "category": ", ".join(data.get("category") or []),
            "times": times, "prices": [[o.get("name"), o.get("price")] for o in up(data, "offers") or [] if o.get("price") is not None], "text": text[:400]}


def netball_row(item_id: str, data: dict) -> dict | None:
    """One date. The feed writes the clock of the place with "+00:00", in summer too (Woodhouse Park, 8pm before and after 28 Mar 2027)."""
    series = data.get("superEvent")
    place = (series or {}).get("location") or {}
    postcode = (place.get("address") or {}).get("postalCode", "").strip()
    if not AREA.match(postcode) or not str(data.get("eventStatus", "EventScheduled")).endswith("EventScheduled"):
        return None
    return {"id": item_id, "name": " ".join(series["name"].split()), "venue": place["name"].strip(), "postcode": postcode.upper(),
            "start": data["startDate"][:16], "to": data["endDate"][11:16], "url": data.get("url") or series.get("url")}


def read_feed(feed: str, fetcher, start: str, before: list[dict]) -> tuple[str, list[dict]]:
    """(where the feed ended, the rows after its changes). BadRead at anything but the end of the feed."""
    from scrapers.polite_fetch import Refused
    rows, url = {r["id"]: r for r in before}, start
    for _ in range(MAX_PAGES):
        got = fetcher.get(url, max_bytes=MAX_PAGE_BYTES, timeout_s=90)
        if isinstance(got, Refused):
            raise BadRead(f"{url}: refused ({got.reason})")
        if got.status != 200 or got.cut:
            raise BadRead(f"{url} answered {got.status}{', cut' if got.cut else ''}")
        try:
            page = json.loads(got.body)
            items, following = page["items"], page["next"]
            for item in items:
                key = str(item["id"])
                row = None if item["state"] == "deleted" else row_of(feed, key, item["data"])
                if row is None:
                    rows.pop(key, None)
                else:
                    rows[key] = row
        except (KeyError, TypeError, ValueError, AttributeError) as exc:
            raise BadRead(f"{url}: {type(exc).__name__}: {exc}") from exc
        if not items or following == url:
            if feed == "netball":
                first = (date.today() - timedelta(days=KEEP_DAYS)).isoformat()
                return url, [r for r in rows.values() if r["start"] >= first]
            return url, list(rows.values())
        url = following
    raise BadRead(f"{feed}: not at the end after {MAX_PAGES} pages")


def check(feed: str, rows: list[dict], before: list[dict]) -> None:
    if not rows and feed != "netball":  # no netball between two seasons
        raise BadRead("no sessions")
    # single dates come and go with the calendar (a closed week); the series do not
    if feed not in DATED and len(rows) * 2 < len(before):
        raise BadRead(f"{len(rows)} sessions, less than half of the {len(before)} stored")


def alert(conn, feed: str, problem: str | None) -> None:
    from scrapers.alert_state import reconcile
    from scrapers.alerts import send_alert
    key, title = f"open-sessions|{TOWN}|{feed}", f"[{TOWN}] {feed} sessions not read"
    active = {key: f"{TOWN}: {FEEDS[feed]} could not be read, its rows stay. {problem}"} if problem else {}
    if reconcile(conn, key, active, title=title, priority="default") is None and active:
        send_alert(active[key], title=title)


def main(argv: list[str]) -> int:
    from scrapers.polite_fetch import PoliteFetcher
    apply = "--apply" in argv
    fetcher = PoliteFetcher("source" if apply else "dryrun", TOWN)
    if not apply:
        doc = []
        for feed, url in FEEDS.items():
            try:
                end, rows = read_feed(feed, fetcher, url, [])
                check(feed, rows, [])
            except BadRead as exc:
                print(f"{feed}: BAD READ {exc}")
                continue
            print(f"{feed}: {len(rows)} sessions, ended at {end}")
            doc.append({"source_id": feed, "source_url": end, "confirmed_at": datetime.now(timezone.utc).isoformat(), "rows": rows})
        if "--out" in argv:
            Path(argv[argv.index("--out") + 1]).write_text(json.dumps(doc, ensure_ascii=False), encoding="utf-8")
        return 0
    from db.db import get_conn  # reads --prod from sys.argv (the write guard)
    with get_conn() as conn:
        stored = {k: (url, rows) for k, url, rows in conn.execute("SELECT source_id, source_url, rows FROM small_sports WHERE town_id = %s", (TOWN,)).fetchall()}
    for feed, first in FEEDS.items():
        url, before = stored.get(feed, (first, []))
        problem = None
        try:  # with no connection open while the feed is read
            end, rows = read_feed(feed, fetcher, *((first, []) if "--full" in argv else (url, before)))
            check(feed, rows, before)
        except BadRead as exc:
            problem = str(exc)
        with get_conn() as conn:
            if problem:
                print(f"::warning title=Sessions not updated::{feed}: {problem}; its last good rows stay")
            else:
                conn.execute("INSERT INTO small_sports (town_id, source_id, source_url, confirmed_at, rows) VALUES (%s, %s, %s, now(), %s) "
                             "ON CONFLICT (town_id, source_id) DO UPDATE SET source_url = EXCLUDED.source_url, confirmed_at = EXCLUDED.confirmed_at, rows = EXCLUDED.rows",
                             (TOWN, feed, end, json.dumps(rows, ensure_ascii=False)))
                conn.commit()
                print(f"{feed}: {len(rows)} sessions ({len(before)} before)")
            alert(conn, feed, problem)
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
