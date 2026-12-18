"""Stop a deploy whose town has no row in `towns` (read-only).

    python -m scripts.check_town_row chicago_il        # exit 0 = row exists, 1 = missing

Why (18 Dec 2026, Chicago): the towns row is only created by scrapers/runner.py (db.ensure_town) on a town's first scrape run.
chicago_il had every source off, so the row never came, and the Worker's per-request insert into ai_crawler_hits (FK town_id ->
towns) failed for every Googlebot/GPTBot/Bingbot request: 168 Neon HTTP 400s on 17-18 Dec, swallowed by logAiCrawlerHit. Any table
with an FK to towns (stories, events, api_usage, worker_pulse_comments) fails the same way. The row is a live-DB write and needs
the owner's yes (CLAUDE.md 14), so this check only reports; it never inserts.
"""
from __future__ import annotations

import sys


def missing_towns(wanted: list[str], existing: set[str]) -> list[str]:
    return [t for t in wanted if t not in existing]


def main(argv: list[str] | None = None) -> int:
    wanted = list(sys.argv[1:] if argv is None else argv)
    if not wanted:
        print("usage: python -m scripts.check_town_row <town_id> [...]", file=sys.stderr)
        return 2
    from db.db import get_conn
    with get_conn() as conn, conn.cursor() as cur:
        cur.execute("SELECT town_id FROM towns WHERE town_id = ANY(%s)", (wanted,))
        existing = {r[0] for r in cur.fetchall()}
    gone = missing_towns(wanted, existing)
    for t in gone:
        print(f"::error::towns has no row for {t}: the Worker's ai_crawler_hits insert (FK town_id -> towns) fails with Neon 400 "
              f"for every crawler request. Create it with db.ensure_town from configs/{t}.json (live-DB write: owner's yes first).")
    if not gone:
        print("towns row present: " + ", ".join(wanted))
    return 1 if gone else 0


if __name__ == "__main__":
    raise SystemExit(main())
