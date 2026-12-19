"""Chicago Public Library branches + usual hours from the City Data Portal (Chicago C3 facilities, owner 19 Dec 2026).

Dataset x8fc-8rcq "Libraries - Locations, Contact Information, and Usual Hours of Operation" (82 rows on 17 Dec, "updated as
needed"), same portal Terms of Use as the CPL events (plan "Data Portal decision"). One request through PoliteFetcher. Each branch's
own page (website.url, www.chipublib.org/locations/<n>/) is only linked, never fetched (chipublib.org: bot challenge 17 Dec).

Resident question: "Is my library open now, and when?" -> /facilities/<slug>/ with the week, linked from /area/<slug>/.

service_hours is free text with bare hours ("Mon. & Wed., 10-6; Tues. & Thurs., Noon-8; Fri. & Sat., 9-5; Sun., 1-5"). The parser is
strict: day groups ("Mon.", "Mon. & Wed.", "Mon. - Thurs."), one range each, every day of the week exactly once. Bare hours follow
the one reading the text allows for a library day: an opening 9, 10 or 11 is morning, Noon is 12:00, an opening 1-6 is afternoon,
a closing 1-11 is afternoon/evening. Anything else (another opening hour, a missing day, a day twice, other words) is unparseable
and reported, never guessed. "Closed until further notice" is its own answer: closed, no week.

    python -m scrapers.chicago_library_branches            # dry run: one read, report only, never writes
    python -m scrapers.chicago_library_branches --apply    # write places + place_hours + closures (chicago-scrape.yml, daily)

Writing (owner's yes 19 Dec 2026): one places row per branch (town chicago_il, slug cpl-<branch>, category library), its week as 7
place_hours rows, verification_method 'cpl_portal'. Every run that reads a branch's week re-sets verified_date to today (dataset-
verified, re-read daily by chicago-scrape.yml), so the 45-day hours staleness never hides a branch while the dataset still lists it.
A week that changed is rewritten and reported; a week that no longer parses keeps the rows on file and its verified_date (it goes
stale on its own) and fails the step. A branch gone from the dataset is reported, never deleted.
Closures: the CPL events dataset's "Library Closures" rows (vsdy-d8k7, the same portal) become place_hours_exceptions (closed all
day): location_name "All CPL Locations" -> every branch with a week, a branch's own name -> that branch, anything else is reported.
Only whole-day rows (00:00 to 23:59 the same date) are read; a partial-day closure is reported, never guessed. The future exceptions
this reader wrote (source_url on chipublib.bibliocommons.com) are replaced by each run's read; a failed read leaves them as they are.
The source's spelling "Harold Washtington" is corrected (NAME_FIXES); its display name is "Harold Washington Library Center" (owner).
"""
from __future__ import annotations

import json
import re
import sys
from collections import Counter
from dataclasses import dataclass
from datetime import date, datetime
from zoneinfo import ZoneInfo

from scrapers.area_lookup import area_at
from scrapers.chicago_park_events import _float, _slug

TOWN = "chicago_il"
DATASET_URL = "https://data.cityofchicago.org/resource/x8fc-8rcq.json"
ROW_LIMIT = 500
DAYS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"]  # index = place_hours.day_of_week (0 = Sunday)
_DAY_WORDS = {"sun": 0, "sunday": 0, "mon": 1, "monday": 1, "tue": 2, "tues": 2, "tuesday": 2, "wed": 3, "wednesday": 3,
              "thu": 4, "thur": 4, "thurs": 4, "thursday": 4, "fri": 5, "friday": 5, "sat": 6, "saturday": 6}
_DAY = r"(?:Sun|Mon|Tues?|Wed|Thu(?:rs?)?|Fri|Sat)(?:[a-z]*day)?\.?"
_HOUR = r"(?:Noon|\d{1,2})"
_GROUP_RE = re.compile(rf"^({_DAY})\s*(?:(&|-)\s*({_DAY}))?\s*,\s*({_HOUR})\s*-\s*({_HOUR})$", re.I)
# A group's range directly followed by the next day name, no ";" ("Mon.- Thurs., 10-6 Fri. & Sat., 9-5", 1 row on 17 Dec).
_MISSING_SEMI_RE = re.compile(rf"(\d|Noon)\s+(?={_DAY}\s*(?:,|&|-))", re.I)
CLOSED_INDEFINITELY = "closed until further notice"
CLOSURES_URL = "https://data.cityofchicago.org/resource/vsdy-d8k7.json"
CLOSURE_TYPE = "Library Closures"
ALL_LOCATIONS = "All CPL Locations"
EXCEPTION_HOST = "chipublib.bibliocommons.com"
METHOD = "cpl_portal"
SOURCE_URL = "https://data.cityofchicago.org/d/x8fc-8rcq"
# The source's own misspelling -> the branch's name (owner 19 Dec: "note the source typo in the row").
NAME_FIXES = {"Harold Washtington Library Center": "Harold Washington Library Center"}
# Display names the owner set; every other branch is place_name()'s "<branch> Branch, Chicago Public Library".
DISPLAY_NAMES = {"Harold Washington Library Center": "Harold Washington Library Center"}


class Unparseable(ValueError):
    pass


def _day(word: str) -> int:
    key = word.rstrip(".").casefold()
    if key not in _DAY_WORDS:
        raise Unparseable(f"day {word!r}")
    return _DAY_WORDS[key]


def _opening(h: str) -> str:
    if h.casefold() == "noon":
        return "12:00"
    n = int(h)
    if n in (9, 10, 11):
        return f"{n:02d}:00"
    if 1 <= n <= 6:
        return f"{n + 12:02d}:00"
    raise Unparseable(f"opening hour {h!r} has no single reading")


def _closing(h: str) -> str:
    if h.casefold() == "noon":
        return "12:00"
    n = int(h)
    if 1 <= n <= 11:
        return f"{n + 12:02d}:00"
    raise Unparseable(f"closing hour {h!r} has no single reading")


@dataclass
class BranchHours:
    week: dict[int, tuple[str, str]] | None  # day_of_week -> (opens, closes); None = no week (closed, or unparseable)
    closed_indefinitely: bool = False
    reason: str | None = None  # why it is unparseable


def parse_service_hours(text: str | None) -> BranchHours:
    if not text or not text.strip():
        return BranchHours(None, reason="no service_hours")
    norm = re.sub(r"\s+", " ", text).strip()
    if norm.casefold().rstrip(".") == CLOSED_INDEFINITELY:
        return BranchHours(None, closed_indefinitely=True)
    try:
        week: dict[int, tuple[str, str]] = {}
        for part in _MISSING_SEMI_RE.sub(r"\1; ", norm).split(";"):
            m = _GROUP_RE.match(part.strip())
            if not m:
                raise Unparseable(f"group {part.strip()!r}")
            first, joiner, second, opens, closes = m.groups()
            a = _day(first)
            if joiner is None:
                days = [a]
            elif joiner == "&":
                days = [a, _day(second)]
            else:
                b = _day(second)
                if b <= a:
                    raise Unparseable(f"day range {first}-{second} runs backwards")
                days = list(range(a, b + 1))
            o, c = _opening(opens), _closing(closes)
            if c <= o:
                raise Unparseable(f"{opens}-{closes} closes before it opens")
            for d in days:
                if d in week:
                    raise Unparseable(f"{DAYS[d]} given twice")
                week[d] = (o, c)
        if len(week) != 7:
            raise Unparseable("missing " + ", ".join(DAYS[d] for d in range(7) if d not in week))
        return BranchHours(week)
    except Unparseable as e:
        return BranchHours(None, reason=f"{e} (in {text!r})")


def branch_name(raw: str) -> str:
    b = re.sub(r"\s+", " ", raw or "").strip()
    return NAME_FIXES.get(b, b)


def place_name(branch: str) -> str:
    """'Albany Park' -> 'Albany Park Branch, Chicago Public Library'; a name that already says what it is stays as given
    ('Harold Washington Library Center', 'Sulzer Regional Library')."""
    b = branch_name(branch)
    if b in DISPLAY_NAMES:
        return DISPLAY_NAMES[b]
    if re.search(r"\b(library|center)\b", b, re.I):
        return f"{b}, Chicago Public Library" if "chicago public" not in b.casefold() else b
    return f"{b} Branch, Chicago Public Library"


def place_slug(branch: str) -> str:
    return f"cpl-{_slug(branch_name(branch))}"


def branch_places(rows: list[dict]) -> list[dict]:
    out = []
    for r in rows:
        branch = branch_name(r.get("branch_") or "")
        loc = r.get("location") or {}
        lat, lon = _float(loc.get("latitude")), _float(loc.get("longitude"))
        area = area_at(lat, lon, TOWN)
        hours = parse_service_hours(r.get("service_hours"))
        site = r.get("website")
        out.append({
            "branch": branch, "name": place_name(branch), "slug": place_slug(branch), "category": "library",
            "address": f"{(r.get('address') or '').strip()}, Chicago, IL {(r.get('zip') or '').strip()}".strip(", "),
            "street_address": (r.get("address") or "").strip() or None, "postal_code": (r.get("zip") or "").strip() or None,
            "source_branch": (r.get("branch_") or "").strip(), "raw": r,
            "phone": (r.get("phone") or "").strip() or None, "email": (r.get("branch_email") or "").strip() or None,
            "website": site.get("url") if isinstance(site, dict) else site, "lat": lat, "lon": lon,
            "area_id": area["slug"] if area else None, "area_name": area["name"] if area else None,
            "hours_text": (r.get("service_hours") or "").strip() or None, "hours": hours,
        })
    return out


def fetch_branch_rows(purpose: str = "dryrun") -> list[dict]:
    from scrapers.polite_fetch import PoliteFetcher, Refused
    got = PoliteFetcher(purpose, TOWN).get(DATASET_URL, params={"$limit": str(ROW_LIMIT), "$order": "branch_"})
    if isinstance(got, Refused):
        raise RuntimeError(f"{DATASET_URL}: refused ({got.reason})")
    if got.status != 200:
        raise RuntimeError(f"{DATASET_URL} answered {got.status}")
    rows = json.loads(got.body)
    if len(rows) >= ROW_LIMIT:
        raise RuntimeError(f"{len(rows)} rows = the limit, the reply may be cut")
    return rows


def fetch_closure_rows(fetcher, today: date) -> list[dict]:
    from scrapers.polite_fetch import Refused
    # No `end` filter in the query: like + `end` answered 503 on 19 Dec, like alone 200 (the dataset holds future rows only anyway).
    got = fetcher.get(CLOSURES_URL, params={"$where": f"event_types like '%{CLOSURE_TYPE}%'", "$order": "start,event_id",
                                            "$limit": str(ROW_LIMIT)})
    if isinstance(got, Refused):
        raise RuntimeError(f"{CLOSURES_URL}: refused ({got.reason})")
    if got.status != 200:
        raise RuntimeError(f"{CLOSURES_URL} answered {got.status}")
    rows = json.loads(got.body)
    if len(rows) >= ROW_LIMIT:
        raise RuntimeError(f"{len(rows)} closure rows = the limit, the reply may be cut")
    return [r for r in rows if (r.get("end") or "")[:10] >= today.isoformat()]


def _key(name: str) -> str:
    return re.sub(r"[^a-z0-9]+", " ", name.casefold()).strip()


def closure_exceptions(rows: list[dict], places: list[dict]) -> tuple[list[dict], list[str]]:
    """-> (exceptions [{slug, date, reason, source_url}], problems). Cancelled rows are skipped."""
    by_name: dict[str, list[str]] = {}
    for p in places:
        for n in {p["branch"], p["name"], p["source_branch"]}:
            by_name.setdefault(_key(n), []).append(p["slug"])
    with_week = [p["slug"] for p in places if p["hours"].week]
    out, problems = [], []
    for r in rows:
        if CLOSURE_TYPE not in [t.strip() for t in (r.get("event_types") or "").split(",")]:
            continue
        if str(r.get("cancelled")).casefold() == "true":
            continue
        title, loc = (r.get("title") or "").strip(), (r.get("location_name") or "").strip()
        start, end = r.get("start") or "", r.get("end") or ""
        if not (start[:10] == end[:10] and start[11:16] == "00:00" and end[11:16] == "23:59"):
            problems.append(f"not a whole day ({start} .. {end}): {title!r}")
            continue
        slugs = with_week if loc == ALL_LOCATIONS else sorted(set(by_name.get(_key(loc), [])))
        if not slugs:
            problems.append(f"no branch matches location_name {loc!r}: {title!r}")
            continue
        page = r.get("event_page") or {}
        url = page.get("url") if isinstance(page, dict) else page
        for slug in slugs:
            out.append({"slug": slug, "date": date.fromisoformat(start[:10]), "reason": title, "source_url": url})
    return out, problems


def place_hash(p: dict) -> str:
    from db.db import content_hash
    return content_hash(TOWN, p["slug"], p["name"], p["address"], p["phone"], p["website"], p["hours_text"])


def apply(conn, places: list[dict], exceptions: list[dict] | None, today: date) -> dict:
    """Write in the caller's transaction. exceptions None = the closure read failed: future exceptions stay as they are."""
    cur = conn.cursor()
    stats = Counter()
    cur.execute("SELECT id, slug FROM places WHERE town_id = %s AND verification_method = %s", (TOWN, METHOD))
    on_file = {slug: pid for pid, slug in cur.fetchall()}
    ids: dict[str, int] = {}
    for p in places:
        week, closed = p["hours"].week, p["hours"].closed_indefinitely
        parsed = bool(week) or closed
        cols = dict(town_id=TOWN, slug=p["slug"], name=p["name"], category="library", address=p["address"],
                    street_address=p["street_address"], postal_code=p["postal_code"], phone=p["phone"], website=p["website"],
                    hours_text=p["hours_text"], lat=p["lat"], lon=p["lon"], source_url=SOURCE_URL,
                    raw_data=json.dumps(p["raw"], ensure_ascii=False), content_hash=place_hash(p), verification_method=METHOD,
                    hours_confidence="structured" if week else "text_only")
        if p["slug"] in on_file:
            pid = on_file[p["slug"]]
            sets = ", ".join(f"{k} = %s" for k in cols if k not in ("town_id", "slug"))
            vals = [v for k, v in cols.items() if k not in ("town_id", "slug")]
            if parsed:
                sets += ", verified_date = %s"
                vals.append(today)
            cur.execute(f"UPDATE places SET {sets}, updated_at = now() WHERE id = %s", (*vals, pid))
            stats["places updated"] += 1
        else:
            if not parsed:
                stats["unparseable, not inserted"] += 1
                continue
            cols["verified_date"] = today
            cur.execute(f"INSERT INTO places ({', '.join(cols)}) VALUES ({', '.join(['%s'] * len(cols))}) RETURNING id",
                        tuple(cols.values()))
            pid = cur.fetchone()[0]
            stats["places inserted"] += 1
        ids[p["slug"]] = pid
        if not parsed:
            stats["unparseable, rows kept"] += 1
            continue
        if closed:  # "Closed until further notice": no week on file (hours_text says it), not a week of closed days
            cur.execute("DELETE FROM place_hours WHERE place_id = %s", (pid,))
            stats["closed until further notice"] += 1
            continue
        cur.execute("SELECT day_of_week, opens, closes FROM place_hours WHERE place_id = %s AND valid_from IS NULL AND valid_to IS NULL AND NOT time_unknown",
                    (pid,))
        have = {(d, o.strftime("%H:%M") if o else None, c.strftime("%H:%M") if c else None) for d, o, c in cur.fetchall()}
        want = {(d, o, c) for d, (o, c) in (week or {}).items()}
        if have != want:
            cur.execute("DELETE FROM place_hours WHERE place_id = %s", (pid,))
            for d, o, c in sorted(want):
                cur.execute("INSERT INTO place_hours (place_id, day_of_week, opens, closes) VALUES (%s, %s, %s, %s)", (pid, d, o, c))
            stats["weeks written" if not have else "weeks CHANGED"] += 1
            if have:
                print(f"  CHANGED week {p['slug']}: {sorted(have)} -> {sorted(want)}")
        else:
            stats["weeks unchanged"] += 1
    gone = sorted(set(on_file) - {p["slug"] for p in places})
    for slug in gone:
        print(f"  GONE from the dataset (kept, not re-verified): {slug}")
    stats["gone from dataset"] = len(gone)
    if exceptions is not None:
        # Diff against the future exceptions this reader wrote (source_url on the CPL event host): only what changed is written.
        all_ids = list({**on_file, **ids}.values())
        cur.execute("SELECT id, place_id, date, reason, source_url FROM place_hours_exceptions "
                    "WHERE place_id = ANY(%s) AND date >= %s AND source_url LIKE %s", (all_ids, today, f"https://{EXCEPTION_HOST}/%"))
        have_ex = {(pid, d, reason, url): eid for eid, pid, d, reason, url in cur.fetchall()}
        want_ex = {(ids[e["slug"]], e["date"], e["reason"], e["source_url"]) for e in exceptions if e["slug"] in ids}
        drop = [eid for key, eid in have_ex.items() if key not in want_ex]
        add = sorted(want_ex - set(have_ex))
        if drop:
            cur.execute("DELETE FROM place_hours_exceptions WHERE id = ANY(%s)", (drop,))
        for pid, d, reason, url in add:
            cur.execute("INSERT INTO place_hours_exceptions (place_id, date, opens, closes, reason, source_url, last_verified_at) "
                        "VALUES (%s, %s, NULL, NULL, %s, %s, now())", (pid, d, reason, url))
        if want_ex:
            cur.execute("UPDATE place_hours_exceptions SET last_verified_at = now() WHERE place_id = ANY(%s) AND date >= %s "
                        "AND source_url LIKE %s", (all_ids, today, f"https://{EXCEPTION_HOST}/%"))
        stats["exceptions removed"], stats["exceptions written"], stats["exceptions unchanged"] = len(drop), len(add), len(want_ex) - len(add)
    return dict(stats)


def _fmt(t: str) -> str:
    h = int(t[:2])
    return "noon" if h == 12 else f"{h % 12} {'am' if h < 12 else 'pm'}"


def report(places: list[dict]) -> str:
    n = len(places)
    ok = [p for p in places if p["hours"].week]
    closed = [p for p in places if p["hours"].closed_indefinitely]
    bad = [p for p in places if p["hours"].reason]
    lines = [f"branches: {n}", f"hours parsed: {len(ok)}/{n} ({100 * len(ok) / n:.1f} %); closed until further notice: "
             f"{len(closed)}; unparseable: {len(bad)}"]
    lines += [f"  CLOSED  {p['branch']}: {p['hours_text']!r}" for p in closed]
    lines += [f"  UNPARSEABLE  {p['branch']}: {p['hours'].reason}" for p in bad]
    shapes = Counter(p["hours_text"] for p in places)
    lines.append(f"distinct service_hours texts: {len(shapes)}")
    for text, c in shapes.most_common():
        h = parse_service_hours(text)
        read = ("; ".join(f"{DAYS[d]} {_fmt(o)}-{_fmt(c2)}" for d, (o, c2) in sorted(h.week.items(), key=lambda kv: (kv[0] - 1) % 7))
                if h.week else ("closed" if h.closed_indefinitely else "UNPARSEABLE"))
        lines.append(f"  {c:>3} x {text!r}\n        -> {read}")
    no_area = [p["branch"] for p in places if not p["area_id"]]
    areas = Counter(p["area_name"] for p in places if p["area_id"])
    lines.append(f"in an area: {n - len(no_area)}/{n}; areas with a branch: {len(areas)}; no area: {no_area or 'none'}")
    lines.append("per area: " + ", ".join(f"{a} {c}" for a, c in sorted(areas.items())))
    links = [p for p in places if not (p["website"] or "").startswith("https://www.chipublib.org/locations/")]
    lines.append(f"branch page links (www.chipublib.org/locations/<n>/): {n - len(links)}/{n}"
                 + (f"; other: {[(p['branch'], p['website']) for p in links]}" if links else ""))
    slugs = Counter(p["slug"] for p in places)
    lines.append(f"slug collisions: {[s for s, c in slugs.items() if c > 1] or 'none'}")
    return "\n".join(lines)


def main(argv: list[str]) -> int:
    if "--apply" not in argv:
        rows = fetch_branch_rows()
        print(report(branch_places(rows)))
        return 0
    from db.db import get_conn  # reads --prod from sys.argv (the write guard)
    from scrapers.polite_fetch import PoliteFetcher
    today = datetime.now(ZoneInfo("America/Chicago")).date()
    places = branch_places(fetch_branch_rows("register"))
    print(report(places))
    try:
        exceptions, problems = closure_exceptions(fetch_closure_rows(PoliteFetcher("register", TOWN), today), places)
    except Exception as e:  # noqa: BLE001 -- a failed closure read leaves the exceptions on file
        print(f"closures: read failed ({e}); exceptions on file kept")
        exceptions, problems = None, [f"closure read failed: {e}"]
    for pr in problems:
        print(f"  CLOSURE PROBLEM  {pr}")
    with get_conn() as conn:
        stats = apply(conn, places, exceptions, today)
        conn.commit()
    print(f"applied {today}: {stats}")
    bad = [p["slug"] for p in places if p["hours"].reason]
    return 1 if bad or problems else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
