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
"""
from __future__ import annotations

import json
import re
import sys
from collections import Counter
from dataclasses import dataclass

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


def place_name(branch: str) -> str:
    """'Albany Park' -> 'Albany Park Branch, Chicago Public Library'; a name that already says what it is stays as given
    ('Harold Washington Library Center', 'Sulzer Regional Library')."""
    b = re.sub(r"\s+", " ", branch).strip()
    if re.search(r"\b(library|center)\b", b, re.I):
        return f"{b}, Chicago Public Library" if "chicago public" not in b.casefold() else b
    return f"{b} Branch, Chicago Public Library"


def place_slug(branch: str) -> str:
    return f"cpl-{_slug(branch)}"


def branch_places(rows: list[dict]) -> list[dict]:
    out = []
    for r in rows:
        branch = (r.get("branch_") or "").strip()
        loc = r.get("location") or {}
        lat, lon = _float(loc.get("latitude")), _float(loc.get("longitude"))
        area = area_at(lat, lon, TOWN)
        hours = parse_service_hours(r.get("service_hours"))
        site = r.get("website")
        out.append({
            "branch": branch, "name": place_name(branch), "slug": place_slug(branch), "category": "library",
            "address": f"{(r.get('address') or '').strip()}, Chicago, IL {(r.get('zip') or '').strip()}".strip(", "),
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
    rows = fetch_branch_rows()
    print(report(branch_places(rows)))
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
