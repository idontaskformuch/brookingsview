"""Moreno Valley's two certified farmers' markets as hand-entered places with opening hours (owner 2026-12-03,
.claude/specs/order-2026-12-03.md 1b). Source: CDFA "Certified Farmers' Markets by County, as of October 1, 2026"
(https://www.cdfa.ca.gov/is/docs/CurrentMrktsCounty.pdf), read 2026-12-03 (fetch-ledger 2026-12-03, purpose evidence).

verification_method 'manual' + verified_date: the same 35-day check as every place's opening hours (scripts/check_freshness.py
ops.hours-verified, ops.hours-manual-expiring); the site hides the hours 45 days after verified_date. Re-verify against the CDFA
list (and the MVC page for the Tuesday dates) and run again.

Verbatim CDFA rows (pdfplumber, the table wraps):
  "Moreno Valley Certified 26520 Cactus Ave., Moreno Valley, Oscar G. De 8am - Year / Riverside Farmers Market 92555 Leon Thu 1pm Round"
  "Moreno Valley College, 16130 Biwee / Heritage @ Moreno Valley Laselle St x College Lot B Drive, kly 10am- 9/15/26- /
   Riverside College CFM Moreno Valley CA 92551 Bing Turner Tues 2pm 5/18/27"
CDFA says "Biweekly" for the college market but gives no start date, so its dates cannot be computed from CDFA alone. The
college's own page (https://mvc.edu/student-support/health-wellness/montys-market/farmers-market.php, read 2026-12-03) says
"every first and third Tuesday of the month from 10 am - 2 pm" and "Open to both students and the community": those are the
dated rows below, inside CDFA's certification period 9/15/26-5/18/27. Owner 2026-12-03 (2): for this market the college's page is
the source (source_url) and its place "Coudures Plaza" is used. Contact names/phones in the CDFA table are never stored.

day_of_week: 0 = Sunday .. 6 = Saturday (as every place_hours writer).

    python -m scripts.seed_moreno_farmers_markets                 # dry run: prints the rows, no DB access
    python -m scripts.prod_backup seed_moreno_farmers_markets "SELECT * FROM places WHERE town_id = 'moreno_valley_ca' AND slug IN ('moreno-valley-certified-farmers-market', 'heritage-moreno-valley-college-farmers-market')"
    ALLOW_PROD_WRITE=seed_moreno_farmers_markets python -m scripts.seed_moreno_farmers_markets --write --prod
"""
from __future__ import annotations

import argparse
from datetime import date, time, timedelta

TOWN_ID = "moreno_valley_ca"
CDFA_URL = "https://www.cdfa.ca.gov/is/docs/CurrentMrktsCounty.pdf"
MVC_URL = "https://mvc.edu/student-support/health-wellness/montys-market/farmers-market.php"
SEASON_END = date(2027, 5, 18)   # CDFA "9/15/26-5/18/27"
TUESDAY_WEEKS = (1, 3)           # MVC: "every first and third Tuesday of the month"

MARKETS = [
    {
        "slug": "moreno-valley-certified-farmers-market",
        "name": "Moreno Valley Certified Farmers Market",
        "address": "26520 Cactus Ave, Moreno Valley, CA 92555",
        "source_url": CDFA_URL,
        "website": None,
        "hours_text": "Thursdays 8am–1pm, year round",
        "weekly": [(4, time(8, 0), time(13, 0))],   # CDFA "Thu" "8am - 1pm" "Year Round"
        "dated": None,
    },
    {
        "slug": "heritage-moreno-valley-college-farmers-market",
        "name": "Heritage @ Moreno Valley College Certified Farmers' Market",
        # Owner 2026-12-03 (2), point 3: the college's own page decides dates and place ("Coudures Plaza"; CDFA says "Lot B").
        "address": "Coudures Plaza, Moreno Valley College, 16130 Lasselle St, Moreno Valley, CA 92551",
        "source_url": MVC_URL,
        "website": MVC_URL,
        "hours_text": "1st and 3rd Tuesday of the month, 10am–2pm (season through May 18, 2027)",
        "weekly": None,
        "dated": (2, time(10, 0), time(14, 0)),   # CDFA "Tues" "10am- 2pm"; dates from MVC
    },
]


def nth_weekdays(start: date, end: date, weekday_sun0: int, weeks: tuple[int, ...]) -> list[date]:
    """Every date in [start, end] that is the n-th `weekday_sun0` (0 = Sunday) of its month for n in `weeks`. Pure."""
    py_wd = (weekday_sun0 - 1) % 7   # date.weekday(): Monday = 0
    out, d = [], start
    while d <= end:
        if d.weekday() == py_wd and (d.day - 1) // 7 + 1 in weeks:
            out.append(d)
        d += timedelta(days=1)
    return out


def hour_rows(market: dict, today: date) -> list[tuple[int, time, time, date | None, date | None]]:
    """(day_of_week, opens, closes, valid_from, valid_to) rows for one market. Pure."""
    if market["weekly"]:
        return [(dow, o, c, None, None) for dow, o, c in market["weekly"]]
    dow, o, c = market["dated"]
    return [(dow, o, c, d, d) for d in nth_weekdays(today, SEASON_END, dow, TUESDAY_WEEKS)]


def write(conn, today: date) -> None:
    from db.db import record_run
    with conn.cursor() as cur:
        for m in MARKETS:
            cur.execute(
                """INSERT INTO places (town_id, slug, name, category, address, website, source_url, hours_text,
                                       verification_method, hours_confidence, verified_date, aliases, name_aliases, content_hash, updated_at)
                   VALUES (%s, %s, %s, 'farmers_market', %s, %s, %s, %s, 'manual', 'structured', %s, '{}', '{}', %s, now())
                   ON CONFLICT (town_id, slug) DO UPDATE SET name = EXCLUDED.name, category = EXCLUDED.category,
                       address = EXCLUDED.address, website = EXCLUDED.website, source_url = EXCLUDED.source_url,
                       hours_text = EXCLUDED.hours_text, verification_method = 'manual', hours_confidence = 'structured',
                       verified_date = EXCLUDED.verified_date, updated_at = now()
                   RETURNING id""",
                (TOWN_ID, m["slug"], m["name"], m["address"], m["website"], m["source_url"], m["hours_text"], today,
                 f"place-manual-{m['slug']}"),
            )
            place_id = cur.fetchone()[0]
            cur.execute("DELETE FROM place_hours WHERE place_id = %s", (place_id,))
            for dow, o, c, vf, vt in hour_rows(m, today):
                cur.execute("INSERT INTO place_hours (place_id, day_of_week, opens, closes, valid_from, valid_to) VALUES (%s, %s, %s, %s, %s, %s)",
                            (place_id, dow, o, c, vf, vt))
            print(f"  wrote place_id={place_id} {m['slug']}")
    conn.commit()
    for m in MARKETS:
        record_run(conn, TOWN_ID, f"place:{m['slug']}", "manual", items_found=1, items_new=1)


def main(argv: list[str] | None = None) -> int:
    import db.db  # noqa: F401 -- takes --prod out of sys.argv (db/db.py) before argparse reads it
    ap = argparse.ArgumentParser()
    ap.add_argument("--write", action="store_true", help="write to the database (live DB: --prod + ALLOW_PROD_WRITE, owner's yes)")
    args = ap.parse_args(argv)
    today = date.today()
    for m in MARKETS:
        rows = hour_rows(m, today)
        print(f"{m['slug']}  category=farmers_market  verification_method=manual  verified_date={today}")
        print(f"  name={m['name']}\n  address={m['address']}\n  source_url={m['source_url']}\n  website={m['website']}\n  hours_text={m['hours_text']}")
        for dow, o, c, vf, vt in rows:
            print(f"  place_hours dow={dow} {o:%H:%M}-{c:%H:%M}" + (f" on {vf}" if vf else " weekly"))
    if not args.write:
        print("DRY RUN: nothing written")
        return 0
    from db.db import get_conn
    with get_conn() as conn:
        write(conn, today)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
