"""Broomfield page readers in scrapers/facility_hours.py (owner 2026-12-17, spec .claude/specs/broomfield-manual-hours-2026-12-16.md,
readers 1 and 2), on verbatim excerpts of the real pages read 2026-12-16 (tests/fixtures/facility_hours/broomfield-*).
Expected weeks are the place_hours rows on file for each place on 2026-12-17 (broomfield_co, place ids in the comments);
expected exceptions are place_hours_exceptions rows 13-21 (written 13 Dec from the same /1452 block)."""
from datetime import date
from pathlib import Path

import scrapers.facility_hours as fh

FIX = Path(__file__).parent / "fixtures" / "facility_hours"
TODAY = date(2026, 12, 17)
BF = "broomfield_co"


def _read(name: str) -> str:
    return (FIX / name).read_text(encoding="utf-8")


def _page(slug: str, fixture: str) -> fh.PageHours | None:
    return fh.PAGE_READERS[(BF, slug)](_read(fixture), TODAY)


def _wk(**days) -> dict:
    """Mon..Sun keyword -> windows; days not named are closed."""
    names = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"]
    return {i: tuple(days.get(n, ())) for i, n in enumerate(names)}


def _five(*windows) -> dict:
    return _wk(mon=windows, tue=windows, wed=windows, thu=windows, fri=windows)


def test_court_lunch_break_splits_each_weekday():  # place 177: M-F 07:30-11:30 + 12:30-16:30
    page = _page("broomfield-court-services", "broomfield-court-services-2026-12-16.html")
    assert page.week == _five(("07:30", "11:30"), ("12:30", "16:30"))
    assert page.banner is True


def test_hhs_building_hours_in_parentheses():  # place 173: M-F 08:00-17:00
    assert _page("broomfield-health-human-services", "broomfield-hhs-hours.html").week == _five(("08:00", "17:00"))


def test_police_weekday_hours_before_the_lobby_line():  # place 155: M-F 08:00-17:00
    assert _page("broomfield-police-department", "broomfield-police-hours.html").week == _five(("08:00", "17:00"))


def test_workforce_closed_from_noon_to_one():  # place 174: M-F 08:00-12:00 + 13:00-17:00
    page = _page("broomfield-workforce-center", "broomfield-workforce-hours.html")
    assert page.week == _five(("08:00", "12:00"), ("13:00", "17:00"))


def test_library_hours_table():  # place 146: M-Th 09:00-21:00, F-Sa 09:00-17:00, Su 13:00-17:00
    page = _page("library", "broomfield-library-hours.html")
    late, short = (("09:00", "21:00"),), (("09:00", "17:00"),)
    assert page.week == _wk(mon=late, tue=late, wed=late, thu=late, fri=short, sat=short, sun=(("13:00", "17:00"),))


def test_depot_saturday_only():  # place 172: Sa 11:00-16:00, its only row
    assert _page("broomfield-depot-museum", "broomfield-depot-hours.html").week == _wk(sat=(("11:00", "16:00"),))


def test_recycling_open_all_day_and_the_announced_week_from_jan_11():  # place 165: 7 x 00:00-23:59
    page = _page("broomfield-recycling-center", "broomfield-recycling-hours.html")
    assert page.week == {d: (("00:00", "23:59"),) for d in range(7)}
    m_th, f_s = (("09:00", "16:00"),), (("09:00", "15:00"),)
    assert page.changes == [(date(2027, 1, 11), _wk(mon=m_th, tue=m_th, wed=m_th, thu=m_th, fri=f_s, sat=f_s))]


def test_skate_park_two_seasons_with_one_week():  # place 182: daily 06:00-22:00
    page = _page("broomfield-skate-park", "broomfield-skate-park-hours.html")
    assert page.week == {d: (("06:00", "22:00"),) for d in range(7)}


def test_skate_park_seasons_that_differ_are_not_one_week():
    # The real page with the one changed field marked: the Nov - Feb row closes at 8 p.m. instead of 10 p.m.
    html = _read("broomfield-skate-park-hours.html")
    i = html.index("Nov - Feb")
    changed = html[:i] + html[i:].replace("10 p.m.", "8 p.m.", 1)
    assert changed != html
    assert fh.read_broomfield_skate_park(changed, TODAY) is None


def test_1452_community_center_week_and_holiday_block():  # place 148, exceptions 18-21
    page = _page("broomfield-community-center", "broomfield-1452-rec-hours.html")
    long = (("05:00", "22:00"),)
    assert page.week == _wk(mon=long, tue=long, wed=long, thu=long, fri=(("05:00", "20:00"),), sat=(("07:00", "20:00"),),
                            sun=(("08:00", "18:00"),))
    assert page.exceptions == [(date(2026, 12, 24), "08:00", "14:00"), (date(2026, 12, 25), None, None),
                               (date(2026, 12, 31), "07:00", "12:00"), (date(2027, 1, 1), "08:00", "13:00")]


def test_1452_paul_derda_entry_without_a_semicolon():  # place 147, exceptions 13-17 ("12/26: 8 a.m. - 8 p.m. 12/31: ...")
    page = _page("paul-derda-recreation-center", "broomfield-1452-rec-hours.html")
    assert page.week[5] == (("05:00", "18:30"),)
    assert page.exceptions == [(date(2026, 12, 24), None, None), (date(2026, 12, 25), None, None),
                               (date(2026, 12, 26), "08:00", "20:00"), (date(2026, 12, 31), "11:00", "16:00"),
                               (date(2027, 1, 1), "11:00", "16:00")]


def test_1452_unreadable_holiday_entry_makes_the_page_unreadable():
    # The real block with the one changed field marked: Community Center 12/31 reads "TBA".
    html = _read("broomfield-1452-rec-hours.html").replace("12/31: 7 a.m. - 12 p.m.", "12/31: TBA", 1)
    assert fh.PAGE_READERS[(BF, "broomfield-community-center")](html, TODAY) is None


def test_a_changed_anchor_is_unreadable_never_a_guess():
    html = _read("broomfield-police-hours.html").replace("Weekends and Holidays: Lobby closed", "Weekends: Lobby open 9-1")
    assert fh.PAGE_READERS[(BF, "broomfield-police-department")](html, TODAY) is None


def test_db_week_on_picks_the_rows_in_force():
    # place 165's rows as write C leaves them: 24/7 to 2027-01-10, the new week from 2027-01-11 (Sunday a null/null row).
    rows = [(d, "00:00:00", "23:59:00", date(2026, 12, 16), date(2027, 1, 10)) for d in range(7)]
    rows += [(0, None, None, date(2027, 1, 11), None)] + [(d, "09:00:00", "16:00:00", date(2027, 1, 11), None) for d in (1, 2, 3, 4)]
    rows += [(d, "09:00:00", "15:00:00", date(2027, 1, 11), None) for d in (5, 6)]
    assert fh.db_week_on(rows, TODAY) == {d: (("00:00", "23:59"),) for d in range(7)}
    m_th, f_s = (("09:00", "16:00"),), (("09:00", "15:00"),)
    assert fh.db_week_on(rows, date(2027, 1, 11)) == _wk(mon=m_th, tue=m_th, wed=m_th, thu=m_th, fri=f_s, sat=f_s)


# --- run_reverify with a Broomfield page ----------------------------------------------------------------------------------------

CC_URL = "https://www.broomfield.org/1452/Recreation-Facilities-Hours"
CC_ROWS = [(0, "08:00:00", "18:00:00", None, None)] + [(d, "05:00:00", "22:00:00", None, None) for d in (1, 2, 3, 4)] + [
    (5, "05:00:00", "20:00:00", None, None), (6, "07:00:00", "20:00:00", None, None)]
CC_EXCEPTIONS = [(date(2026, 12, 24), "08:00:00", "14:00:00"), (date(2026, 12, 25), None, None),
                 (date(2026, 12, 31), "07:00:00", "12:00:00"), (date(2027, 1, 1), "08:00:00", "13:00:00")]


def _run(page_html, rows=CC_ROWS, exceptions=CC_EXCEPTIONS, slug="broomfield-community-center", url=CC_URL):
    from scrapers.polite_fetch import Fetched
    log = {"sql": [], "reconciled": None, "scope": None}

    class Cur:
        last = ""

        def execute(self, sql, params=None):
            self.last = sql
            if sql.startswith(("UPDATE", "INSERT")):
                log["sql"].append((sql.split()[0], params))

        def fetchall(self):
            if "FROM places" in self.last:
                return [(148, BF, slug, "manual", url)]
            if "place_hours_exceptions" in self.last:
                return [(148, *e) for e in exceptions]
            return [(148, *r) for r in rows]

    class Conn:
        def cursor(self):
            return Cur()

        def commit(self):
            pass

    class F:
        def get(self, u):
            return Fetched(u, u, 200, page_html.encode())

    def reconcile(conn, scope, active, title, **k):
        log["reconciled"], log["scope"] = active, scope
        return {"new": list(active), "reminder": [], "resolved": []}

    # The PAGE_READERS places are read by the weekly `reverify-pages` (owner 2026-12-17).
    assert fh.run_reverify(Conn(), True, TODAY, make_fetcher=lambda t: F(), sleep=lambda s: None, reconcile_fn=reconcile,
                           send=lambda m, **k: None, pages=True) == 0
    assert log["scope"] == fh.PAGES_SCOPE
    return log


def test_reverify_1452_same_week_and_same_exceptions_confirms_only():
    log = _run(_read("broomfield-1452-rec-hours.html"))
    assert log["sql"] == [("UPDATE", (TODAY, [148]))]
    assert log["reconciled"] == {}


def test_reverify_1452_inserts_an_exception_not_on_file():
    log = _run(_read("broomfield-1452-rec-hours.html"), exceptions=CC_EXCEPTIONS[:3])
    assert ("INSERT", (148, date(2027, 1, 1), "08:00", "13:00", "New Year's Day", CC_URL)) in log["sql"]
    assert log["reconciled"] == {}


def test_reverify_1452_exception_that_differs_alerts_and_writes_nothing():
    # exception 20 (12/31) with the one changed field marked: closes 13:00 on file instead of 12:00
    changed = CC_EXCEPTIONS[:2] + [(date(2026, 12, 31), "07:00:00", "13:00:00")] + CC_EXCEPTIONS[3:]
    log = _run(_read("broomfield-1452-rec-hours.html"), exceptions=changed)
    assert log["sql"] == []
    msg = log["reconciled"]["hours-reverify-pages|broomfield_co|broomfield-community-center"]
    assert "exception 2026-12-31 differs" in msg and "07:00-13:00" in msg and "07:00-12:00" in msg


def test_reverify_recycling_change_not_on_file_alerts():
    rows = [(d, "00:00:00", "23:59:00", None, None) for d in range(7)]
    log = _run(_read("broomfield-recycling-hours.html"), rows=rows, exceptions=[], slug="broomfield-recycling-center",
               url="https://www.broomfield.org/310/Recycling-Center")
    assert log["sql"] == []
    assert "new hours from 2027-01-11" in log["reconciled"]["hours-reverify-pages|broomfield_co|broomfield-recycling-center"]


def test_reverify_recycling_with_the_dated_rows_on_file_confirms():
    rows = [(d, "00:00:00", "23:59:00", date(2026, 12, 16), date(2027, 1, 10)) for d in range(7)]
    rows += [(0, None, None, date(2027, 1, 11), None)] + [(d, "09:00:00", "16:00:00", date(2027, 1, 11), None) for d in (1, 2, 3, 4)]
    rows += [(d, "09:00:00", "15:00:00", date(2027, 1, 11), None) for d in (5, 6)]
    log = _run(_read("broomfield-recycling-hours.html"), rows=rows, exceptions=[], slug="broomfield-recycling-center",
               url="https://www.broomfield.org/310/Recycling-Center")
    assert log["sql"] == [("UPDATE", (TODAY, [148]))]
    assert log["reconciled"] == {}


# --- weekly reverify-pages vs monthly reverify (owner 2026-12-17: one fetch per page per week) ------------------------------------

def _selected(pages: bool) -> tuple[str, tuple]:
    """The places SELECT run_reverify sends, with its parameters (no place found, so nothing is fetched)."""
    seen = []

    class Cur:
        def execute(self, sql, params=None):
            if "FROM places" in sql:
                seen.append((sql, params))

        def fetchall(self):
            return []

    class Conn:
        def cursor(self):
            return Cur()

        def commit(self):
            pass

    fh.run_reverify(Conn(), False, TODAY, make_fetcher=lambda t: None, sleep=lambda s: None, reconcile_fn=lambda *a, **k: {},
                    send=lambda m, **k: None, pages=pages)
    assert len(seen) == 1
    return seen[0]


def test_reverify_pages_selects_only_the_page_reader_places():
    sql, params = _selected(pages=True)
    assert "verification_method" not in sql.split("WHERE", 1)[1]
    assert params == ([f"{t}|{s}" for t, s in fh.PAGE_READERS],)
    assert "broomfield_co|broomfield-recycling-center" in params[0]


def test_monthly_reverify_leaves_the_page_reader_places_out():
    sql, params = _selected(pages=False)
    assert "AND NOT town_id || '|' || slug = ANY(%s)" in sql
    assert params == (list(fh.REVERIFIERS), [f"{t}|{s}" for t, s in fh.PAGE_READERS])


def test_weekly_and_monthly_alert_prefixes_never_match_each_others_keys():
    # reconcile() resolves every open alert under its prefix that a run did not report: a shared prefix would let the weekly
    # Broomfield run resolve the monthly Glasgow alerts.
    assert not fh.PAGES_SCOPE.startswith(fh.REVERIFY_SCOPE) and not fh.REVERIFY_SCOPE.startswith(fh.PAGES_SCOPE)


def test_workflow_runs_reverify_pages_every_monday_and_reverify_monthly():
    yml = (Path(__file__).parents[1] / ".github" / "workflows" / "facility-hours.yml").read_text(encoding="utf-8")
    steps = yml.split("      - name: ")
    weekly = [st for st in steps if "facility_hours reverify-pages" in st]
    assert len(weekly) == 1, "reverify-pages runs in exactly one step (one fetch per page per run)"
    assert "date -u +%d" not in weekly[0] and "inputs.catalog" not in weekly[0]
    monthly = [st for st in steps if "facility_hours reverify --apply" in st]
    assert len(monthly) == 2 and all("inputs.catalog" in st for st in monthly)
    assert any('[ "$(date -u +%d)" -le 7 ]' in st for st in monthly)
