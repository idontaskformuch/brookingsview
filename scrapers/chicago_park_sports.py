"""Chicago's park sports from the City Data Portal, for /sports/<sport>/ (owner 27 Dec 2026, .claude/specs/chicago-park-sports-27dec.md).

Resident question: where near me can I play or learn this sport, on which days, what does it cost and where do I sign up?

Dataset tn7v-6rnw "Chicago Park District Activities", the one scrapers/chicago_park_events.py reads for its Event rows (terms and credit there).
Here the Program rows count too: classes and open play with registration. "Only activities that have not yet ended are shown". One request
through PoliteFetcher, 7 MB, plus the metadata for the day the city last changed the rows.

Kept: the rows of the sports with a page (WANTED, by category or title) and every row for people with disabilities (ADAPTIVE, by title), as
received, each with the community area of the park's point. What a row means (days, canceled dates, sport, age) is worked out by
site/src/lib/park-sports.ts, with tests. A bad read, or one with less than half of the
stored activities still running (owner 27 Dec 2026), never replaces the stored list; it alerts and the step still ends 0 (as the warming centers).

    python -m scrapers.chicago_park_sports [--out F]     # dry run: read and report, F gets what would be stored (PARK_SPORTS_FILE for a local build)
    python -m scrapers.chicago_park_sports --apply       # write the town's one row (needs migration 088)
"""
from __future__ import annotations

import html
import json
import re
import sys
import time
from collections import Counter
from datetime import datetime, timezone
from functools import lru_cache
from math import hypot
from pathlib import Path
from zoneinfo import ZoneInfo

from scrapers.area_lookup import area_at

TOWN = "chicago_il"
ROWS_URL = "https://data.cityofchicago.org/resource/tn7v-6rnw.json"
META_URL = "https://data.cityofchicago.org/api/views/tn7v-6rnw.json"
FIELDS = ("activity_id", "type", "title", "category", "activity_type", "age_range", "fee", "start_date", "end_date", "date_notes",
          "location_facility", "address", "zip", "latitude", "longitude")
WANTED = re.compile(r"\bpickleball\b|\btable tennis\b|\bboxing\b|\barchery\b|\bvolleyball\b|\bbadminton\b|\bfloor hockey\b", re.I)
# By the title without its park: "Bitty Basketball at Veteran's Memorial" is not for veterans. The swims are the sessions without a teacher, and the
# notices that a pool is closed (owner 28 Dec 2026).
VETERANS = re.compile(r"\bveterans\b", re.I)
SWIM = re.compile(r"^(?:adult|senior|teen|youth|youth and teen|open|lap|parent and (?:child|tot)) swim\b|\bpool closed\b", re.I)
ADAPTIVE = re.compile(r"\badaptive\b|\bspec(?:ial)? rec|\bspecial olympics\b|\bdeaf\b|\bblind\b|\bwheelchair\b|\bsled hockey\b|\bgoalball\b", re.I)
MIN_ROWS = 200       # about 750 rows on 27 Dec 2026; between two seasons the list is shorter
ROW_LIMIT = 20000    # 8,852 rows that day
MAX_BYTES = 30_000_000
ZIP_POINTS = Path(__file__).resolve().parent.parent / "site" / "src" / "data" / "zip-points" / "chicago_il.json"
MAX_ZIP_MILES = 4.0
# The registration site (owner 30 Dec 2026): the list names only the park that runs an activity, the site has the "Activity location". Each new
# activity on any sports page (owner 31 Dec 2026; first /sports/adaptive/) is read once, the first to start first, SITE_GAP_S apart; what was read stays on
# the stored row ("site_location"; "" = in the park, "canceled") and goes with it into every later list. Its periods are read too when the list's sentence has
# several times ("Each ... Each ...") or other dates than the site: the list mixes the days of several periods and has the end of one (629438 Adult Swim at
# Fosco, to Feb 13, while the site has Mar 15 to 27 too). DATA has those read on 30 and 31 Dec.
SITE = "https://anc.apm.activecommunities.com/chicagoparkdistrict/rest/activity/detail/"
SITE_GAP_S = 6
MAX_SITE_READS = 50  # requests a run, about 6 minutes; the rest the next run (two a day)
DATA = ZIP_POINTS.parent.parent / "park-sports"
LEFT_OUT = ("Activity Package", "Permit Application Fee", "Internal Staff Offering")  # as park-sports.ts
WEEKDAYS = ("Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday")
ALERT_KEY = f"park-sports|{TOWN}"


class BadRead(RuntimeError):
    pass


def text(value) -> str:
    return re.sub(r"\s+", " ", html.unescape(str(value or ""))).strip()


def wanted(row: dict) -> bool:
    title = text(row.get("title"))
    base = title.rpartition(" at ")[0] or title
    return bool(VETERANS.search(base) or SWIM.search(base) or ADAPTIVE.search(title) or WANTED.search(title) or WANTED.search(text(row.get("category"))))


def _json(got, url: str):
    from scrapers.polite_fetch import Refused
    if isinstance(got, Refused):
        raise BadRead(f"{url}: refused ({got.reason})")
    if got.status != 200:
        raise BadRead(f"{url} answered {got.status}")
    if got.cut:
        raise BadRead(f"{url}: the reply was cut at {len(got.body)} bytes")
    try:
        return json.loads(got.body)
    except ValueError as exc:
        raise BadRead(f"{url}: not JSON") from exc


def _float(value) -> float | None:
    try:
        return float(value)
    except (TypeError, ValueError):
        return None


@lru_cache(maxsize=1)
def _zip_points() -> dict[str, list[float]]:
    return json.loads(ZIP_POINTS.read_text(encoding="utf-8"))["points"]


def zip_fits(zip_code: str, lat: float | None, lon: float | None) -> bool:
    """False for a ZIP code that is no Chicago one or lies more than MAX_ZIP_MILES from the park's own point: the list has Morgan Park Sports
    Center, 11505 S. Western Ave., in 60647 (Logan Square, 16 miles north), River Park in 60611, and words in the ZIP column."""
    point = _zip_points().get(zip_code)
    if point is None or lat is None or lon is None:
        return False
    return hypot((lat - point[0]) * 69, (lon - point[1]) * 51.5) <= MAX_ZIP_MILES


def stored(row: dict) -> dict:
    out = {k: text(row[k]) for k in FIELDS if row.get(k) not in (None, "")}
    # A program's page is its registration; an event has a page of its own beside it.
    url = (row.get("registration_link") or {}).get("url") or (row.get("information_link") or {}).get("url")
    if url:
        out["url"] = url
    lat, lon = _float(row.get("latitude")), _float(row.get("longitude"))
    if "zip" in out and not zip_fits(out["zip"], lat, lon):
        del out["zip"]  # the street address stays
    area = area_at(lat, lon, TOWN)
    if area:
        out["area"] = area["slug"]
    return out


def select(rows) -> list[dict]:
    """The rows to store, or BadRead for a reply that must not replace the stored ones."""
    if not isinstance(rows, list) or not all(isinstance(r, dict) for r in rows):
        raise BadRead("the reply is not a list of rows")
    if len(rows) >= ROW_LIMIT:
        raise BadRead(f"{len(rows)} rows = the limit, the reply may be cut")
    out = [stored(r) for r in rows if wanted(r) and str(r.get("event_cancelled", "")).upper() != "Y"]
    if len(out) < MIN_ROWS:
        raise BadRead(f"{len(out)} rows, at least {MIN_ROWS} expected")
    if any(not r.get("title") or not r.get("start_date") or not r.get("end_date") or not r.get("url") for r in out):
        raise BadRead("a row without title, dates or registration link")
    return out


def read(fetcher, today: str) -> tuple[list[dict], datetime]:
    params = {"$where": f"end_date >= '{today}T00:00:00'", "$order": "activity_id", "$limit": str(ROW_LIMIT)}
    rows = select(_json(fetcher.get(ROWS_URL, params=params, max_bytes=MAX_BYTES, timeout_s=120), ROWS_URL))
    meta = _json(fetcher.get(META_URL), META_URL)
    updated = meta.get("rowsUpdatedAt") if isinstance(meta, dict) else None
    if not isinstance(updated, int) or updated <= 0:
        raise BadRead("no rowsUpdatedAt in the metadata")
    return rows, datetime.fromtimestamp(updated, timezone.utc)


def check_against_stored(rows: list[dict], stored_rows: list[dict], today: str) -> None:
    """BadRead when less than half of the stored list came (owner 27 Dec 2026). Activities that have ended since are not counted: the source
    drops them itself, so a season's end is no failure."""
    running = sum(r["end_date"][:10] >= today for r in stored_rows)
    if len(rows) * 2 < running:
        raise BadRead(f"{len(rows)} rows, less than half of the {running} stored ones still running")


@lru_cache(maxsize=1)
def _read_by_hand() -> dict:
    return json.loads((DATA / "read-2026-12-30.json").read_text(encoding="utf-8"))


@lru_cache(maxsize=1)
def _adaptive_titles() -> dict[str, list[str]]:
    return json.loads((DATA / "adaptive-titles.json").read_text(encoding="utf-8"))


def on_adaptive(row: dict) -> bool:
    """As baseTitle + ADAPTIVE_TITLES in site/src/lib/park-sports.ts."""
    title = row["title"]
    return bool(_adaptive_titles().get((title.rpartition(" at ")[0] or title).lower()))


def on_a_page(row: dict) -> bool:
    """An activity that can be on a page: not a club or a craft, nor a year package."""
    title = row["title"]
    base = title.rpartition(" at ")[0] or title
    on_page = on_adaptive(row) or not ADAPTIVE.search(title) and (VETERANS.search(base) or SWIM.search(base) or WANTED.search(f"{title} {row.get('category', '')}"))
    return bool(on_page) and row.get("activity_type") not in LEFT_OUT


def several(row: dict) -> bool:
    """More than one "Each" in the list's sentence, for an activity that can be on a page."""
    return on_a_page(row) and (row.get("date_notes") or "").count("Each ") > 1


def unread(row: dict) -> bool:
    """Can be on a page and not read yet. Not the notices that a pool is closed."""
    return on_a_page(row) and "site_location" not in row and not row.get("canceled") and "pool closed" not in row["title"].lower()


def keep_read(rows: list[dict], before: list[dict]) -> set[str]:
    """What was read of each activity before, onto the new list's rows. Periods only while the list's own sentence is the same; the activities whose
    sentence has changed are returned, their periods are read again."""
    changed: set[str] = set()
    old, hand = {r["activity_id"]: r for r in before}, _read_by_hand()
    for r in rows:
        i = r["activity_id"]
        location = old.get(i, {}).get("site_location", hand["places"].get(i))
        if location is not None:
            r["site_location"] = location
        canceled = old.get(i, {}).get("canceled", hand["canceled"].get(i))
        if canceled is not None:
            r["canceled"] = canceled
        periods = old.get(i, {}).get("periods") or hand["periods"].get(i)
        if periods and periods["date_notes"] == r.get("date_notes"):
            r["periods"] = periods
        elif periods:
            changed.add(i)
    return changed


def _dates(texts: list[str]) -> Counter:
    """["18 Jan 2027", "12,15,15 Feb 2027"] -> ISO days, how many times each: a day is there once for every time that is canceled."""
    out = Counter()
    for t in texts:
        days, month, year = t.split(" ")
        out.update(datetime.strptime(f"{d} {month} {year}", "%d %b %Y").date().isoformat() for d in days.split(","))
    return out


def _clock(hms: str) -> str:
    h, m = int(hms[:2]), hms[3:5]
    return f"{h % 12 or 12}{'' if m == '00' else ':' + m}{'pm' if h >= 12 else 'am'}"


def patterns_of(body: dict) -> list[dict]:
    """The site's activity_patterns as periods in the list's words; ValueError or KeyError for a form not seen before."""
    out = []
    for p in body["meeting_and_registration_dates"]["activity_patterns"]:
        if p["weeks_of_month"]:
            raise ValueError(f"weeks_of_month {p['weeks_of_month']}")
        slots, times = [], Counter()
        for s in p["pattern_dates"]:
            short = {"Weekdays": WEEKDAYS[:5], "Weekend": WEEKDAYS[5:], "Everyday": WEEKDAYS}.get(s["weekdays"])
            days = short or [next(d for d in WEEKDAYS if d.startswith(w)) for w in s["weekdays"].split(", ") if w in {d[:3] for d in WEEKDAYS}]
            if not short and len(days) != len(s["weekdays"].split(", ")):
                raise ValueError(f"weekdays {s['weekdays']}")
            times.update(days)
            slots.append(f"Each {','.join(days)} from {_clock(s['starting_time'])} to {_clock(s['ending_time'])}")
        canceled = _dates(p["exception_dates"])
        # Fewer cancellations than times that day (598276 at Gill, Mar 19: three times, two canceled): which one is held is not said.
        unclear = sorted(d for d, n in canceled.items() if n < times[WEEKDAYS[datetime.fromisoformat(d).weekday()]])
        out.append({"from": p["beginning_date"], "to": p["ending_date"], "except": sorted(canceled), "slots": slots, **({"unclear": unclear} if unclear else {})})
    return out


def ends_canceled(row: dict) -> bool:
    """The list's sentence cancels its own last day (598978) or a later one (598276): the dates of several periods mixed."""
    off = re.findall(r"day, (\w{3} \d{1,2}, \d{4})", (row.get("date_notes") or "").partition("Except the following dates:")[2])
    return any(datetime.strptime(d, "%b %d, %Y").date().isoformat() >= row["end_date"][:10] for d in off)


def canceled_of(detail: dict) -> str:
    """The site's word for a canceled activity ("Cancelled as of Jul 27, 2026."), '' for any other; the city's list does not have it."""
    return (text(detail.get("space_message")) or "Cancelled") if detail.get("space_status") == "Cancelled" else ""


def location_of(detail: dict) -> str:
    said = text(detail.get("location_description"))
    # 599589 Volleyball at Kelly: "Enter through oor 6 on 42d and Mozart" is a door of the park, not another place.
    if re.match(r"enter (?:through|at|by|from|via)\b", said, re.I):
        said = ""
    # 598955: no location, but "Bowling takes place off site at ..." in the notes. Unclear words are "see Details" on the page.
    return said or ("off site, see the notes" if re.search(r"off.?site", str(detail.get("online_notes")), re.I) else "")


def read_site(rows: list[dict], fetcher, changed: set[str] = frozenset(), sleep=time.sleep) -> int:
    """Reads what is not known yet, onto the rows; the number of requests. A refusal, 403 or 429 ends the reading for this run."""
    from scrapers.polite_fetch import Refused
    left = MAX_SITE_READS

    def ask(path: str):
        nonlocal left
        if left <= 0:
            raise StopIteration
        left -= 1
        sleep(SITE_GAP_S)
        got = fetcher.get(f"{SITE}{path}?locale=en-US")
        if isinstance(got, Refused) or got.status in (403, 429):
            print(f"::warning title=Park sports places::{path}: {got.reason if isinstance(got, Refused) else got.status}; no more read this run")
            raise StopIteration
        if got.status != 200:
            raise ValueError(f"answered {got.status}")
        return json.loads(got.text)["body"]

    for r in sorted(rows, key=lambda r: r["start_date"]):
        i = r["activity_id"]
        new = unread(r)
        mixed = several(r) or ends_canceled(r) or i in changed
        if r.get("canceled") or not new and not ("periods" not in r and mixed):
            continue
        try:
            if new:
                detail = ask(i)["detail"]
                if str(detail["activity_id"]) != i:
                    raise ValueError(f"the site answered with {detail['activity_id']}")
                r["canceled"] = canceled_of(detail)
                if r["canceled"]:
                    r["site_location"] = location_of(detail)
                    continue
                mixed = mixed or (detail["first_date"], detail["last_date"]) != (r["start_date"][:10], r["end_date"][:10])
            if mixed and "periods" not in r:
                body = ask(f"meetingandregistrationdates/{i}")
                try:
                    patterns = patterns_of(body)
                except (KeyError, TypeError, ValueError) as exc:  # a form not seen before: the list's dates stay, and it is not asked again
                    print(f"::warning title=Park sports dates::{i}: {type(exc).__name__} {exc}")
                    patterns = []
                r["periods"] = {"date_notes": r.get("date_notes"), "patterns": patterns}
            if new:
                r["site_location"] = location_of(detail)
        except StopIteration:
            break
        except (KeyError, TypeError, ValueError) as exc:
            print(f"::warning title=Park sports places::{i}: {type(exc).__name__} {exc}")
    return MAX_SITE_READS - left


def report(rows: list[dict], updated: datetime) -> str:
    kinds = Counter(r.get("category", "") for r in rows)
    return (f"park sports: {len(rows)} rows, changed by the city {updated.date()}; adaptive {sum(bool(ADAPTIVE.search(r['title'])) for r in rows)}; "
            + ", ".join(f"{k} {n}" for k, n in kinds.most_common(8)) + f"\nno area: {[r['title'] for r in rows if 'area' not in r] or 'none'}")


def alert(conn, problem: str | None) -> None:
    from scrapers.alert_state import reconcile
    from scrapers.alerts import send_alert
    title = f"[{TOWN}] park sports not updated"
    active = {ALERT_KEY: f"{TOWN}: the Park District's activities could not be read, the sports pages keep the last good list. {problem}"} if problem else {}
    if reconcile(conn, ALERT_KEY, active, title=title, priority="default") is None and active:
        send_alert(active[ALERT_KEY], title=title)


def main(argv: list[str]) -> int:
    from scrapers.polite_fetch import PoliteFetcher
    apply = "--apply" in argv
    today = datetime.now(ZoneInfo("America/Chicago")).date().isoformat()
    fetcher = PoliteFetcher("source" if apply else "dryrun", TOWN)
    if not apply:
        rows, updated = read(fetcher, today)
        print(report(rows, updated))
        if "--out" in argv:
            doc = {"source_updated_at": updated.isoformat(), "fetched_at": datetime.now(timezone.utc).isoformat(), "rows": rows}
            Path(argv[argv.index("--out") + 1]).write_text(json.dumps(doc, ensure_ascii=False), encoding="utf-8")
        return 0
    from db.db import get_conn  # reads --prod from sys.argv (the write guard)
    with get_conn() as conn:
        try:
            rows, updated = read(fetcher, today)
            before = conn.execute("SELECT rows FROM park_sports WHERE town_id = %s", (TOWN,)).fetchone()
            check_against_stored(rows, before[0] if before else [], today)
            changed = keep_read(rows, before[0] if before else [])
        except BadRead as exc:
            print(f"::warning title=Park sports not updated::{exc}; the last good list stays")
            alert(conn, str(exc))
            return 0
        print(report(rows, updated))
        conn.execute("INSERT INTO park_sports (town_id, source_updated_at, fetched_at, rows) VALUES (%s, %s, now(), %s) "
                     "ON CONFLICT (town_id) DO UPDATE SET source_updated_at = EXCLUDED.source_updated_at, fetched_at = EXCLUDED.fetched_at, "
                     "rows = EXCLUDED.rows", (TOWN, updated, json.dumps(rows, ensure_ascii=False)))
        conn.commit()
        alert(conn, None)
        conn.commit()  # nothing open while the site is read, minutes
        if read_site(rows, fetcher, changed):
            conn.execute("UPDATE park_sports SET rows = %s WHERE town_id = %s", (json.dumps(rows, ensure_ascii=False), TOWN))
            conn.commit()
        print(f"places: {sum('site_location' in r for r in rows)} read, {sum(map(unread, rows))} left to read; "
              f"periods: {sum('periods' in r for r in rows)} read, {sum(several(r) and 'periods' not in r for r in rows)} left")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
