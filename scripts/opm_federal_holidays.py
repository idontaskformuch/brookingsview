"""US federal holidays for /holidays/ (search-fixes spec Phase 1, owner 2026-12-10), from OPM's federal holidays page.

Reads a saved copy of https://www.opm.gov/policy-data-oversight/pay-leave/federal-holidays/ (fetched with
`python -m scrapers.polite_fetch evidence <url> --town <town> --out <file>`) and writes
site/src/config/holiday-pages/us/federal-holidays.json in the shape of gb/bank-holidays-scotland.json: one row per
holiday, the observed date as OPM lists it. Deterministic parsing only, no model. Refresh: fetch the page again, run

    python scripts/opm_federal_holidays.py <saved.html> <checked-on YYYY-MM-DD>

OPM's tables are per year, and a Saturday January 1 is observed on Friday December 31 of the year before: that row
sits in the NEXT year's table ("Friday, December 31 *" in the 2028 table is 2027-12-31), so a December date in a
New Year's Day row belongs to the year before. A date that carries its own year ("December 31, 2010") keeps it.
"""
from __future__ import annotations

import html
import json
import re
import sys
from datetime import date
from pathlib import Path

OUT = Path(__file__).resolve().parent.parent / "site" / "src" / "config" / "holiday-pages" / "us" / "federal-holidays.json"
MONTHS = {m: i for i, m in enumerate(
    ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"], 1)}
FIRST_YEAR = 2024


def _text(fragment: str) -> str:
    return " ".join(html.unescape(re.sub(r"<[^>]+>", " ", fragment)).split())


def _footnotes(after: str) -> dict[str, str]:
    """marker ("*", "**", ...) -> footnote text, from the text after a table up to the next year's caption."""
    text = _text(after.split("Holiday Schedule")[0])
    return {m.group(1): m.group(2) for m in re.finditer(r"(?:^|\s)(\*+)\s+(.*?)(?=\s\*+\s|$)", text)}


def parse(page: str) -> list[dict]:
    """Rows of every "<year> Holiday Schedule" table. `inLieu`: the row's marker points at OPM's footnote that a weekend
    holiday is treated as a holiday on the Friday before or the Monday after (the marker differs from year to year)."""
    rows: list[dict] = []
    for tm in re.finditer(r"<table[^>]*>(.*?)</table>", page, re.S):
        table = tm.group(1)
        cap = re.search(r"<caption[^>]*>(.*?)</caption>", table, re.S)
        m = re.match(r"(\d{4}) Holiday Schedule", _text(cap.group(1))) if cap else None
        if not m:
            continue
        year = int(m.group(1))
        notes = _footnotes(page[tm.end():tm.end() + 6000])
        for tr in re.findall(r"<tr[^>]*>(.*?)</tr>", table, re.S):
            cells = [_text(c) for c in re.findall(r"<td[^>]*>(.*?)</td>", tr, re.S)]
            if len(cells) != 2:
                continue
            when, title = cells
            dm = re.match(r"\w+, (\w+) (\d{1,2})(?:, (\d{4}))?\s*(\**)$", when)
            if not dm:
                raise ValueError(f"unparsed OPM date {when!r} ({year})")
            month, day = MONTHS[dm.group(1)], int(dm.group(2))
            y = int(dm.group(3)) if dm.group(3) else (year - 1 if month == 12 and "New Year" in title else year)
            in_lieu = bool(dm.group(4)) and "treated as a holiday" in notes.get(dm.group(4), "")
            rows.append({"title": title, "date": date(y, month, day).isoformat(), "scheduleYear": year,
                         "notes": "Observed day (the holiday falls on a weekend)" if in_lieu else ""})
    return rows


def main(argv: list[str]) -> int:
    if len(argv) != 2:
        print(__doc__)
        return 2
    page = Path(argv[0]).read_text(encoding="utf-8")
    events = sorted((r for r in parse(page) if r["scheduleYear"] >= FIRST_YEAR), key=lambda r: r["date"])
    out = {
        "_note": "OPM's federal holiday schedule, parsed by scripts/opm_federal_holidays.py from a copy read through scrapers.polite_fetch "
                 "(evidence: .claude/evidence/public-holidays-2026-12/opm-federal-holidays.html). Observed dates as OPM lists them. "
                 "Decides which days are federal holidays on /holidays/ in US towns (owner 2026-12-10: nothing hard-coded).",
        "source": {"name": "U.S. Office of Personnel Management: Federal holidays",
                   "url": "https://www.opm.gov/policy-data-oversight/pay-leave/federal-holidays/"},
        "checkedOn": argv[1],
        "events": [{"title": r["title"], "date": r["date"], "notes": r["notes"]} for r in events],
    }
    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text(json.dumps(out, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
    print(f"{len(events)} rows -> {OUT}")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
