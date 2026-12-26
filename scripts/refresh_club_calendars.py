"""Clubs whose own calendars are read without a model (configs/<town>.json evening_register venues with a `reader`): Chicago, owner 26 Dec 2026.

    python -m scripts.refresh_club_calendars                      # dry run: read and print, no database
    python -m scripts.refresh_club_calendars --apply --if-due     # what chicago-scrape.yml runs: Monday and Thursday

--if-due: a venue is read when its last good reading is older than the latest Monday or Thursday 11:00 UTC, so a late or failed run is made good by
the next one. A bad reading leaves the stored rows alone (the site shows them for a week), sends one alert, and never fails the step: a red step
would hold back the deploy of the whole site. The site shows only what the venue's latest good reading had, so a show the club has taken down is gone
without a row being deleted or changed here."""
from __future__ import annotations

import argparse
import json
import sys
from datetime import date, datetime, timedelta, timezone
from pathlib import Path

from db.db import get_conn  # first: it takes --prod out of the arguments
from scrapers.alert_state import reconcile
from scrapers.alerts import send_alert
from scrapers.chicago_calendars import Calendar, Show, chicago_today, read_calendar
from scrapers.polite_fetch import PoliteFetcher

TOWN = "chicago_il"
CONFIG = Path(__file__).resolve().parent.parent / "configs" / f"{TOWN}.json"
READ_WEEKDAYS = (0, 3)  # Monday, Thursday
READ_HOUR_UTC = 11


def venues() -> list[dict]:
    return [v for v in json.loads(CONFIG.read_text(encoding="utf-8"))["evening_register"]["venues"] if v.get("reader")]


def latest_slot(now: datetime) -> datetime:
    slot = now.replace(hour=READ_HOUR_UTC, minute=0, second=0, microsecond=0)
    while slot > now or slot.weekday() not in READ_WEEKDAYS:
        slot -= timedelta(days=1)
    return slot


def due(last_ok: datetime | None, now: datetime) -> bool:
    return last_ok is None or last_ok < latest_slot(now)


def entry_key(s: Show) -> str:
    return f"dated|{s.title.casefold()}|{s.day}"


def write(cur, venue: dict, cal: Calendar) -> None:
    ok = cal.status == "ok"
    cur.execute(
        "INSERT INTO evening_register_venues (town_id, venue_id, name, url, status, status_reason, checked_at, last_ok_at) "
        "VALUES (%s, %s, %s, %s, %s, %s, now(), CASE WHEN %s THEN now() END) "
        "ON CONFLICT (town_id, venue_id) DO UPDATE SET name = EXCLUDED.name, url = EXCLUDED.url, "
        # a page that did not answer keeps 'ok': the rows of the last good reading stay for their week; a page that is not the venue's does not
        "status = CASE WHEN EXCLUDED.status = 'skipped' AND evening_register_venues.last_ok_at IS NOT NULL THEN evening_register_venues.status ELSE EXCLUDED.status END, "
        "status_reason = EXCLUDED.status_reason, checked_at = now(), last_ok_at = COALESCE(EXCLUDED.last_ok_at, evening_register_venues.last_ok_at)",
        (TOWN, venue["venue_id"], venue["name"], venue["url"], cal.status, cal.reason or f"{len(cal.shows)} shows until {cal.until}", ok))
    if not ok:
        return
    by_hand = bool(venue.get("sold_out_by_hand"))
    for s in cal.shows:
        # active: a row turned off by hand stays off, as in scripts/refresh_evening_register.py
        cur.execute(
            "INSERT INTO evening_register_entries (town_id, venue_id, entry_key, kind, title, on_date, times, default_group, source_url, evidence, sold_out) "
            "VALUES (%s, %s, %s, 'dated', %s, %s, %s, %s, %s, %s, %s OR EXISTS (SELECT 1 FROM evening_register_entries o WHERE %s AND o.town_id = %s "
            "AND o.venue_id = %s AND o.on_date = %s AND o.source_url = %s AND o.sold_out)) "
            "ON CONFLICT (town_id, venue_id, entry_key) DO UPDATE SET title = EXCLUDED.title, times = EXCLUDED.times, "
            "default_group = EXCLUDED.default_group, source_url = EXCLUDED.source_url, evidence = EXCLUDED.evidence, "
            # lh-st.com adds "Sold Out" with a script our reader does not run (config `sold_out_by_hand`): what the owner has marked stays, also when the
            # show gets a new title (the EXISTS above)
            "sold_out = EXCLUDED.sold_out OR (%s AND evening_register_entries.sold_out), "
            "last_confirmed_at = now()",
            (TOWN, venue["venue_id"], entry_key(s), s.title, s.day, s.times, s.group, s.url, f"calendar entry: {s.title}, {s.day}, {' & '.join(s.times)}", s.sold_out,
             by_hand, TOWN, venue["venue_id"], s.day, s.url, by_hand))


def show(venue: dict, cal: Calendar, days: int, today: date) -> None:
    print(f"\n## {venue['venue_id']}: {cal.status} {cal.reason} {len(cal.shows)} shows, listed until {cal.until}")
    until = today + timedelta(days=days)
    for s in cal.shows:
        if s.day < until:
            print(f"{s.day:%a %b %d} | {' & '.join(s.times)} | {s.title} | {s.venue} | {s.group}{' | SOLD OUT' if s.sold_out else ''} | {s.url}")
    print("   left out:", [x for x in cal.left_out if x[:10] < until.isoformat()])


def main(argv: list[str] | None = None) -> int:
    sys.stdout.reconfigure(encoding="utf-8")
    ap = argparse.ArgumentParser()
    ap.add_argument("--apply", action="store_true")
    ap.add_argument("--if-due", action="store_true")
    ap.add_argument("--venue")
    ap.add_argument("--days", type=int, default=14)
    args = ap.parse_args(argv)
    now, today = datetime.now(timezone.utc), chicago_today()
    last: dict[str, tuple[str, datetime | None]] = {}
    if args.apply:
        with get_conn() as conn, conn.cursor() as cur:
            cur.execute("SELECT venue_id, status, last_ok_at FROM evening_register_venues WHERE town_id = %s", (TOWN,))
            last = {v: (st, ok) for v, st, ok in cur.fetchall()}
    fetcher = PoliteFetcher("register" if args.apply else "dryrun", TOWN)
    read: list[tuple[dict, Calendar]] = []
    for v in venues():
        if args.venue and v["venue_id"] != args.venue:
            continue
        status, ok = last.get(v["venue_id"], ("", None))
        if status == "flagged":
            print(f"{v['venue_id']}: flagged, waiting for the owner (scripts/refresh_evening_register.py --unflag)")
            continue
        if args.if_due and not due(ok, now):
            print(f"{v['venue_id']}: read {ok:%Y-%m-%d %H:%M} UTC, next reading Monday or Thursday")
            continue
        try:
            cal = read_calendar(v, fetcher, today)
        except Exception as exc:  # noqa: BLE001 -- one club's changed page must not stop the others
            cal = Calendar(status="skipped", reason=f"{type(exc).__name__}: {exc}"[:200])
        show(v, cal, args.days, today)
        read.append((v, cal))
    if not args.apply:
        print("DRY RUN -- nothing written")
        return 0
    if not read:
        return 0
    with get_conn() as conn:  # opened after the reading: Andy's takes minutes, and an idle connection drops
        with conn.cursor() as cur:
            for v, cal in read:
                write(cur, v, cal)
        conn.commit()
        for v, cal in read:
            key = f"club-calendar|{TOWN}|{v['venue_id']}"
            bad = {key: f"{v['name']}: {cal.reason}. The rows of its last good reading stay for a week."} if cal.status != "ok" else {}
            if reconcile(conn, key, bad, title="[chicago_il] club calendar not read") is None and bad:
                send_alert(bad[key], title="[chicago_il] club calendar not read")
    print(f"written: {sum(len(c.shows) for _, c in read if c.status == 'ok')} shows from {sum(c.status == 'ok' for _, c in read)} venues")
    return 0


if __name__ == "__main__":
    sys.exit(main())
