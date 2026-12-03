"""Set places.verified_date for places whose source was re-read by hand and found UNCHANGED (owner 2026-12-03 (3), point 5: issues
#21 and #26). Touches nothing else: not the hours, not the text. A changed or unreadable source is never passed here (reported instead).

Live DB (CLAUDE.md rule 14): back up first, then
    python -m scripts.prod_backup set_verified_date "SELECT * FROM places WHERE town_id = '<town>' AND slug IN ('<slug>', ...)"
    ALLOW_PROD_WRITE=set_verified_date python -m scripts.set_verified_date --prod <town_id> <YYYY-MM-DD> <slug> [<slug> ...]
"""
from __future__ import annotations

import sys
from datetime import date

import db.db  # noqa: F401 -- takes --prod out of sys.argv before the arguments are read (db/db.py)
from db.db import get_conn


def set_verified(conn, town_id: str, day: date, slugs: list[str]) -> list[str]:
    done = []
    with conn.cursor() as cur:
        for slug in slugs:
            cur.execute("UPDATE places SET verified_date = %s, updated_at = now() WHERE town_id = %s AND slug = %s", (day, town_id, slug))
            if cur.rowcount != 1:
                conn.rollback()
                raise SystemExit(f"{slug}: expected 1 row, got {cur.rowcount}; nothing committed")
            done.append(slug)
    conn.commit()
    return done


def main(argv: list[str]) -> int:
    if len(argv) < 3:
        print(__doc__)
        return 2
    town, day, slugs = argv[0], date.fromisoformat(argv[1]), argv[2:]
    with get_conn() as conn:
        for slug in set_verified(conn, town, day, slugs):
            print(f"verified_date {day} -> {town}/{slug}")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
