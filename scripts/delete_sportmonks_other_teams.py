"""Delete Sportmonks rows for games where neither Celtic nor Rangers plays (owner 2026-12-04, S6 del A p2: "ja gäller för just detta").

Before cdef8eb7 the adapter kept the whole Scottish Premiership; since then it keeps only team ids [53, 62] (Celtic, Rangers). The rows
it stored earlier for other clubs are never withdrawn (withdraw leaves them alone: MASS_MISS), so they are deleted once here.
Sportmonks' team names are stable per id ("Celtic" = 53, "Rangers" = 62; read in the API answer 2026-12-04), so the name test below is
the same set as the id test.

    python -m scripts.prod_backup delete_sportmonks_other_teams "<SELECT below>"
    ALLOW_PROD_WRITE=delete_sportmonks_other_teams python scripts/delete_sportmonks_other_teams.py --prod
"""
from __future__ import annotations

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from db.db import get_conn  # noqa: E402

WHERE = ("source = 'sportmonks' AND town_id = 'glasgow' AND home_name NOT IN ('Celtic', 'Rangers') "
         "AND away_name NOT IN ('Celtic', 'Rangers')")
SELECT = f"SELECT * FROM sport_events WHERE {WHERE} ORDER BY id"
EXPECTED = 70


def main() -> int:
    with get_conn() as conn, conn.cursor() as cur:
        cur.execute("SELECT count(*), count(*) FILTER (WHERE " + WHERE + ") FROM sport_events WHERE source = 'sportmonks'")
        total, target = cur.fetchone()
        print(f"Före: {total} Sportmonks-rader, varav {target} för andra lag")
        if target != EXPECTED:
            print(f"Avbryter: väntade {EXPECTED} rader, fick {target}")
            return 1
        cur.execute(f"DELETE FROM sport_events WHERE {WHERE}")
        print(f"Raderade: {cur.rowcount}")
        cur.execute("SELECT count(*), count(*) FILTER (WHERE " + WHERE + ") FROM sport_events WHERE source = 'sportmonks'")
        total, target = cur.fetchone()
        print(f"Efter: {total} Sportmonks-rader, varav {target} för andra lag")
    return 0


if __name__ == "__main__":
    sys.exit(main())
