"""Trial reading of the Chicago clubs' calendars (owner 26 Dec 2026): prints and saves, never touches the database.

    python -m scripts.trial_chicago_calendars [--days 14] [--out .claude/evidence/<dir>/shows.json]

The venues stand in configs/chicago_il.json `evening_register_trial`, a key no scheduled job reads: they join the weekly register when the owner has
approved the rows."""
from __future__ import annotations

import argparse
import json
import sys
from dataclasses import asdict
from datetime import timedelta
from pathlib import Path

from scrapers.chicago_calendars import chicago_today, read_calendar
from scrapers.polite_fetch import PoliteFetcher

CONFIG = Path(__file__).resolve().parent.parent / "configs" / "chicago_il.json"


def main(argv: list[str] | None = None) -> int:
    sys.stdout.reconfigure(encoding="utf-8")
    ap = argparse.ArgumentParser()
    ap.add_argument("--days", type=int, default=14)
    ap.add_argument("--out")
    args = ap.parse_args(argv)
    today = chicago_today()
    fetcher = PoliteFetcher("evidence", "chicago_il")
    out = []
    for v in json.loads(CONFIG.read_text(encoding="utf-8"))["evening_register_trial"]["venues"]:
        cal = read_calendar(v, fetcher, today)
        print(f"\n## {v['name']}: {cal.status} {cal.reason} {len(cal.shows)} rows, listed until {cal.until}")
        for s in cal.shows:
            out.append({**asdict(s), "day": s.day.isoformat()})
            if s.day < today + timedelta(days=args.days):
                print(f"{s.day:%a %b %d} | {' & '.join(s.times)} | {s.title} | {s.venue} | {s.group}{' | SOLD OUT' if s.sold_out else ''} | {s.url}")
        print("   left out:", [x for x in cal.left_out if x[:10] < (today + timedelta(days=args.days)).isoformat()])
    if args.out:
        Path(args.out).write_text(json.dumps(out, ensure_ascii=False, indent=1), encoding="utf-8")
    return 0


if __name__ == "__main__":
    sys.exit(main())
