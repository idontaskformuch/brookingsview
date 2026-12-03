"""scripts/seed_moreno_farmers_markets.py: the college market's dated rows (owner 2026-12-03, order 1b).

Real values: mvc.edu's farmers-market page (read 2026-12-03) lists "MAR 2", "MAR 16", "APR 6" under Market Schedule and says
"every first and third Tuesday of the month from 10 am - 2 pm"; in 2027 those three dates are exactly the 1st/3rd Tuesdays.
CDFA's season ends 5/18/27 (a 3rd Tuesday, kept)."""
from datetime import date

from scripts.seed_moreno_farmers_markets import MARKETS, SEASON_END, hour_rows, nth_weekdays


def test_first_and_third_tuesdays_match_the_college_page():
    got = nth_weekdays(date(2027, 3, 1), date(2027, 4, 30), 2, (1, 3))
    assert got[:3] == [date(2027, 3, 2), date(2027, 3, 16), date(2027, 4, 6)]
    assert got == [date(2027, 3, 2), date(2027, 3, 16), date(2027, 4, 6), date(2027, 4, 20)]


def test_season_end_is_inclusive_and_nothing_after_it():
    college = next(m for m in MARKETS if m["dated"])
    rows = hour_rows(college, date(2027, 5, 1))
    assert [r[3] for r in rows] == [date(2027, 5, 4), date(2027, 5, 18)]
    assert all(r[3] == r[4] and r[3] <= SEASON_END for r in rows)
    assert hour_rows(college, date(2027, 5, 19)) == []


def test_thursday_market_is_one_weekly_row():
    cactus = next(m for m in MARKETS if m["weekly"])
    rows = hour_rows(cactus, date(2026, 12, 3))
    assert [(r[0], r[1].hour, r[2].hour, r[3], r[4]) for r in rows] == [(4, 8, 13, None, None)]
