"""School calendar snapshot for /school-calendar/ (owner 2026-12-05 p2b, .claude/specs/school-breaks-closures-mapping.md).

A school-year calendar is decided once a year and changes rarely, so the page reads a committed JSON file
(site/src/config/school-calendar/<town>.json) written by this script, the same model as the GOV.UK bank-holiday copy. No model
ever reads these sources: sdstate.edu is llm_excluded (GPTBot Disallow: /), and everything here is deterministic parsing.

  python -m scripts.refresh_school_calendar --town brookings_sd [--dry-run]

Sources (read through scrapers/polite_fetch.py, ViewMediaBot):
  * Brookings School District 05-1: the district's own calendar page (brookings.k12.sd.us/page/district-calendar) loads its events
    from the Thrillshare API, section 256683 "District Calendar" -- the same platform as the school_alerts source (live_feeds).
    The API returns upcoming events only. All-day events have an inclusive end_at ("No School - Martin Luther King Jr. Day":
    start_at = end_at = 2027-01-18; "No School - Winter Break": 2026-12-23 .. 2027-01-04, shown "DEC 23 - JAN 4").
  * South Dakota State University: sdstate.edu/academics/academic-calendar, <h2>YYYY Fall|Spring Term</h2> then one <p> of
    "<Mon>. <D>[-<D>], <Weekday>[-<Weekday>][*] - <text>" lines split by <br>.
"""
from __future__ import annotations

import argparse
import html
import json
import re
import sys
from datetime import date, datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
OUT_DIR = ROOT / "site" / "src" / "config" / "school-calendar"

TOWNS = {
    "brookings_sd": {
        "district": {
            "name": "Brookings School District 05-1",
            "page": "https://www.brookings.k12.sd.us/page/district-calendar",
            "api": "https://thrillshare-cmsv2.services.thrillshare.com/api/v4/o/15084/cms/events?section_ids=256683",
        },
        "university": {
            "name": "South Dakota State University",
            "page": "https://www.sdstate.edu/academics/academic-calendar",
        },
    },
}


# ---- district (Thrillshare) ------------------------------------------------------------------------------------------------

def district_kind(title: str) -> str:
    """no_school: the district's own "No School ..." titles (whole or part of the district, the title says which);
    early_dismissal: a "Noon Dismissal" day; date: any other calendar date (end of quarter, graduation, staff days)."""
    t = title.strip()
    if re.match(r"(?i)^no school\b", t):
        return "no_school"
    if re.search(r"(?i)\bnoon dismissal\b", t):
        return "early_dismissal"
    return "date"


def parse_thrillshare(payload: dict) -> list[dict]:
    out = []
    for e in payload.get("events") or []:
        title = (e.get("title") or "").strip()
        start, end = str(e.get("start_at") or ""), str(e.get("end_at") or "")
        if not title or not re.match(r"^\d{4}-\d{2}-\d{2}", start):
            continue
        row = {"id": e.get("id"), "title": title, "kind": district_kind(title), "start": start[:10],
               "end": (end[:10] if re.match(r"^\d{4}-\d{2}-\d{2}", end) else start[:10]), "allDay": bool(e.get("all_day"))}
        if not row["allDay"]:
            row["startTime"], row["endTime"] = start[11:16], end[11:16]
        out.append(row)
    return sorted(out, key=lambda r: (r["start"], r["title"]))


# ---- university (SDSU HTML) ------------------------------------------------------------------------------------------------

MONTHS = {"jan": 1, "feb": 2, "march": 3, "mar": 3, "april": 4, "apr": 4, "may": 5, "june": 6, "jun": 6, "july": 7, "jul": 7,
          "aug": 8, "sept": 9, "sep": 9, "oct": 10, "nov": 11, "dec": 12}
TERM = re.compile(r"<h2>\s*(\d{4}) (Fall|Spring|Summer) Term\s*</h2>\s*<p>(.*?)</p>", re.S | re.I)
LINE = re.compile(r"^([A-Za-z]+)\.? (\d{1,2})(?:-(\d{1,2}))?, [A-Za-z]+(?:-[A-Za-z]+)?\**\s*[–-]\s*(.+)$")


def university_kind(text: str) -> str | None:
    """Only the dates a family plans around; administrative deadlines (fees, drop/add, grades) are left out."""
    t = text.lower()
    if re.search(r"\b(holiday|recess|break)\b|^no classes", t):
        return "no_classes"
    if t.startswith("start date"):
        return "start"
    if t.startswith("final exams"):
        return "finals"
    if t.startswith("commencement"):
        return "commencement"
    return None


def parse_sdsu(page: str) -> list[dict]:
    out = []
    for year, term, body in TERM.findall(page):
        for raw in re.split(r"<br\s*/?>", body):
            line = re.sub(r"\s+", " ", html.unescape(re.sub(r"<[^>]+>", "", raw))).strip()
            m = LINE.match(line)
            if not m:
                continue
            mon = MONTHS.get(m.group(1).lower())
            kind = university_kind(m.group(4))
            if not mon or not kind:
                continue
            y = int(year)
            start = date(y, mon, int(m.group(2)))
            end = date(y, mon, int(m.group(3))) if m.group(3) else start
            out.append({"term": f"{year} {term} Term", "text": m.group(4).strip(), "kind": kind,
                        "start": start.isoformat(), "end": end.isoformat()})
    return out


# ---- run -------------------------------------------------------------------------------------------------------------------

def build(town: str, fetch) -> dict:
    cfg = TOWNS[town]
    d, u = cfg["district"], cfg["university"]
    events = parse_thrillshare(json.loads(fetch(d["api"])))
    sdsu = parse_sdsu(fetch(u["page"]))
    if not events or not sdsu:
        raise SystemExit(f"refusing to write: district {len(events)} rows, university {len(sdsu)} rows (a source changed shape)")
    today = datetime.now(timezone.utc).date().isoformat()
    return {
        "_note": "Written by scripts/refresh_school_calendar.py, never by hand. Deterministic parsing only (sdstate.edu is llm_excluded).",
        "townId": town,
        "checkedOn": today,
        "district": {"name": d["name"], "source": {"name": f"{d['name']}: District Calendar", "url": d["page"]}, "events": events},
        "university": {"name": u["name"], "source": {"name": f"{u['name']}: Academic Calendar", "url": u["page"]}, "dates": sdsu},
    }


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--town", required=True, choices=sorted(TOWNS))
    ap.add_argument("--dry-run", action="store_true")
    args = ap.parse_args()
    from scrapers.polite_fetch import Fetched, PoliteFetcher

    pf = PoliteFetcher("source", args.town)

    def fetch(url: str) -> str:
        r = pf.get(url)
        if not isinstance(r, Fetched):
            raise SystemExit(f"{url}: {r}")
        if r.status != 200:
            raise SystemExit(f"{url}: HTTP {r.status}")
        return r.text

    data = build(args.town, fetch)
    text = json.dumps(data, ensure_ascii=False, indent=2) + "\n"
    if args.dry_run:
        print(text)
        return 0
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    (OUT_DIR / f"{args.town}.json").write_text(text, encoding="utf-8")
    print(f"wrote {OUT_DIR / (args.town + '.json')}: {len(data['district']['events'])} district rows, "
          f"{len(data['university']['dates'])} university rows")
    return 0


if __name__ == "__main__":
    sys.exit(main())
