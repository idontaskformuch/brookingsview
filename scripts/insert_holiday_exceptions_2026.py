"""Broomfield holiday exception rows, Christmas/New Year 2026-27 (owner 13 Dec 2026: "ja, skriv undantagen", option A for the
library on Dec 31). Spec: .claude/specs/broomfield-search-data.md "Owner decisions after Phase 0".

Sources (evidence in .claude/evidence/broomfield-closures-2026-12-11/):
- broomfield.org/1452 "Upcoming Closures and Holiday Hours" (hours1452.txt, read 2026-12-11, committed 15:57:30 UTC):
  "Broomfield Community Center: 12/24: 8 a.m. - 2 p.m.; 12/25: CLOSED; 12/31: 7 a.m. - 12 p.m.; 1/1: 8 a.m. - 1 p.m."
  "Paul Derda Recreation Center: 12/24: CLOSED; 12/25: CLOSED; 12/26: 8 a.m. - 8 p.m. 12/31: 11 a.m. - 4 p.m.; 1/1: 11 a.m. - 4 p.m."
- Library calendar, compass.broomfield.org (owner paste 2026-12-11, committed 16:56:42 UTC; never fetched, robots no):
  Dec 24 and Dec 25 "CLOSING ... All Day"; Dec 31 "CLOSING 5 p.m. Closure 5:00pm-9:00pm".
  Dec 31 opens 09:00: the library's official regular Thursday hours, broomfield.org/276 (library276.txt, read 2026-12-11,
  "Monday - Thursday 9 a.m.-9 p.m."). The schema has one source_url; the row names the calendar (the holiday notice), and the
  /276 source for the opening time is recorded here and in the spec.

Run (CLAUDE.md 14):
  python -m scripts.prod_backup insert_holiday_exceptions_2026 "SELECT * FROM place_hours_exceptions WHERE place_id IN (146,147,148)"
  ALLOW_PROD_WRITE=insert_holiday_exceptions_2026 python scripts/insert_holiday_exceptions_2026.py --prod
Without --prod the connection is read-only and the INSERT fails. Inserts nothing for a (place, date) that already has a row, and
rolls back unless exactly 12 rows went in.

Rollback: DELETE FROM place_hours_exceptions WHERE id IN (<ids in .claude/backups/<date>_insert_holiday_exceptions_2026_inserted.json>)
AND place_id IN (146,147,148);  -- after its own backup and yes.
"""
from __future__ import annotations

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from db.db import get_conn  # noqa: E402

REC = "https://www.broomfield.org/1452/Recreation-Facilities-Hours"
REC_AT = "2026-12-11 15:57:30+00"
LIB = "https://compass.broomfield.org/events"
LIB_AT = "2026-12-11 16:56:42+00"

ROWS = [
    (147, "2026-12-24", None, None, "Christmas Eve", REC, REC_AT),
    (147, "2026-12-25", None, None, "Christmas Day", REC, REC_AT),
    (147, "2026-12-26", "08:00", "20:00", "Holiday hours", REC, REC_AT),
    (147, "2026-12-31", "11:00", "16:00", "New Year's Eve", REC, REC_AT),
    (147, "2027-01-01", "11:00", "16:00", "New Year's Day", REC, REC_AT),
    (148, "2026-12-24", "08:00", "14:00", "Christmas Eve", REC, REC_AT),
    (148, "2026-12-25", None, None, "Christmas Day", REC, REC_AT),
    (148, "2026-12-31", "07:00", "12:00", "New Year's Eve", REC, REC_AT),
    (148, "2027-01-01", "08:00", "13:00", "New Year's Day", REC, REC_AT),
    (146, "2026-12-24", None, None, "Christmas Eve", LIB, LIB_AT),
    (146, "2026-12-25", None, None, "Christmas Day", LIB, LIB_AT),
    (146, "2026-12-31", "09:00", "17:00", "New Year's Eve: closes at 5 p.m.", LIB, LIB_AT),
]

SQL = """
INSERT INTO place_hours_exceptions (place_id, date, opens, closes, reason, source_url, last_verified_at)
SELECT %s, %s::date, %s::time, %s::time, %s, %s, %s::timestamptz
WHERE NOT EXISTS (SELECT 1 FROM place_hours_exceptions e WHERE e.place_id = %s AND e.date = %s::date)
RETURNING id, place_id, date
"""


def main() -> None:
    inserted = []
    with get_conn() as conn, conn.cursor() as cur:
        for place_id, day, opens, closes, reason, url, at in ROWS:
            cur.execute(SQL, (place_id, day, opens, closes, reason, url, at, place_id, day))
            inserted.extend(cur.fetchall())
        if len(inserted) != len(ROWS):
            raise RuntimeError(f"Avbryter (rollback): {len(inserted)} av {len(ROWS)} rader skulle in; inget skrivs.")
    for row in inserted:
        print(row)
    print(f"{len(inserted)} rader skrivna.")


if __name__ == "__main__":
    main()
