"""scrapers/chicago_park_sports.py (owner 27 Dec 2026): which rows are kept, and that a bad read never replaces the stored list.
Rows: site/src/lib/fixtures/park-sports-2026-12-27.json (tn7v-6rnw as sent, 27 Dec 2026)."""
import json
import re
from pathlib import Path

import pytest

from scrapers import chicago_park_sports as ps

ROOT = Path(__file__).resolve().parent.parent
ROWS = json.loads((ROOT / "site/src/lib/fixtures/park-sports-2026-12-27.json").read_text(encoding="utf-8"))["rows"]


def test_kept_rows_and_their_area():
    kept = {r["activity_id"] for r in ROWS if ps.wanted(r)}
    assert {"596423", "586679", "595506", "630448", "629810"} <= kept
    assert "589154" not in kept  # Senior Citizens Club
    row = ps.stored(next(r for r in ROWS if r["activity_id"] == "595506"))
    assert row["area"] == "avondale" and row["url"].endswith("/595506") and row["fee"] == "11"
    assert "area" not in ps.stored(next(r for r in ROWS if r["activity_id"] == "594162"))  # Offsite: no point, no guess


def test_an_event_registers_at_its_registration_link():
    assert "activecommunities" in ps.stored(next(r for r in ROWS if r["activity_id"] == "630448"))["url"]


def test_a_canceled_event_is_not_kept(monkeypatch):
    monkeypatch.setattr(ps, "MIN_ROWS", 1)
    rows = [{**r, "event_cancelled": "Y"} if r["activity_id"] == "630448" else r for r in ROWS]  # changed: that event canceled
    assert "630448" in {r["activity_id"] for r in ps.select(ROWS)}
    assert "630448" not in {r["activity_id"] for r in ps.select(rows)}


@pytest.mark.parametrize("reply", [{}, [], ROWS])
def test_a_short_or_strange_reply_is_a_bad_read(reply):
    with pytest.raises(ps.BadRead):
        ps.select(reply)


def test_the_site_knows_the_same_adaptive_words():
    ts = (ROOT / "site/src/lib/park-sports.ts").read_text(encoding="utf-8")
    assert re.search(r"ADAPTIVE_WORDS = /(.+)/i;", ts).group(1) == ps.ADAPTIVE.pattern


def test_a_zip_code_far_from_the_park_is_left_out():
    """598986, Morgan Park Sports Center: 11505 S. Western Ave. with ZIP 60647, 16 miles away (as sent 27 Dec 2026)."""
    row = next(r for r in ROWS if r["activity_id"] == "598986")
    out = ps.stored(row)
    assert row["zip"] == "60647" and "zip" not in out and out["address"] == "11505 S. Western Ave."
    assert ps.stored(next(r for r in ROWS if r["activity_id"] == "595506"))["zip"] == "60618"


def test_less_than_half_of_the_stored_list_is_a_bad_read():
    """Owner 27 Dec 2026. Stored activities that have ended since do not count."""
    stored = [ps.stored(r) for r in ROWS if ps.wanted(r)]
    n = len(stored)
    ps.check_against_stored(stored[:(n + 1) // 2], stored, "2026-12-27")
    with pytest.raises(ps.BadRead):
        ps.check_against_stored(stored[:(n - 1) // 2], stored, "2026-12-27")
    ps.check_against_stored(stored[:1], stored, "2027-12-27")
    ps.check_against_stored(stored, [], "2026-12-27")  # the first write


@pytest.mark.parametrize("bad", ["no answer", "few rows"])
def test_a_bad_read_keeps_the_stored_list_and_alerts(monkeypatch, bad):
    from contextlib import contextmanager
    from datetime import datetime, timezone
    import db.db
    ran, alerts = [], []
    stored = [ps.stored(r) for r in ROWS if ps.wanted(r)]

    class Conn:
        def execute(self, sql, args=()):
            ran.append(sql)
            return self

        def fetchone(self):
            return (stored,)

    @contextmanager
    def conn():
        yield Conn()

    def read(_fetcher, _today):
        if bad == "no answer":
            raise ps.BadRead("answered 503")
        return stored[:2], datetime(2026, 12, 27, tzinfo=timezone.utc)
    monkeypatch.setattr(db.db, "get_conn", conn)
    monkeypatch.setattr(ps, "read", read)
    monkeypatch.setattr(ps, "alert", lambda _conn, problem: alerts.append(problem))
    assert ps.main(["--apply"]) == 0
    assert not any("INSERT" in sql for sql in ran) and len(alerts) == 1 and alerts[0]


def test_the_five_sports_of_28_december():
    rows = json.loads((ROOT / "site/src/lib/fixtures/park-sports-next-2026-12-28.json").read_text(encoding="utf-8"))["rows"]
    kept = {r["title"] for r in rows if ps.wanted(r)}
    left = {r["title"] for r in rows} - kept
    assert {"Veterans Yoga at Park No. 571", "West Pullman Pool Closed for Repairs", "Lap Swim at Austin Town Hall"} <= kept
    assert "Bitty Basketball at Veteran's Memorial" in left and any(t.startswith("Learn to Swim") for t in left) and any(t.startswith("Stick & Puck") for t in left)


# ---- the registration site (owner 30 Dec 2026); its real answers of that day: fixtures/chicago_park_site ----
SITE = ROOT / "tests/fixtures/chicago_park_site"
STORED = {r["activity_id"]: r for r in json.loads((ROOT / "site/src/lib/fixtures/park-sports-offsite-2026-12-30.json").read_text(encoding="utf-8"))["rows"]}


class Site:
    """Answers with the saved replies of `like`, under any number."""
    def __init__(self, like, status=200):
        self.like, self.status, self.asked = like, status, []

    def get(self, url):
        from types import SimpleNamespace
        path = url.removeprefix(ps.SITE).split("?")[0]
        self.asked.append(path)
        kind = "dates" if path.startswith("meeting") else "detail"
        body = (SITE / f"{kind}-{self.like}.json").read_text(encoding="utf-8").replace(self.like, path.rpartition("/")[2])
        return SimpleNamespace(status=self.status, text=body)


def fresh(like: str, number: str = "700001") -> dict:
    return {**STORED[like], "activity_id": number}  # changed: the number


def test_a_new_adaptive_activity_is_read_once_and_kept_through_the_next_lists():
    site, waits, row = Site("597015"), [], fresh("597015")
    assert ps.keep_read([row], []) == set() and "site_location" not in row
    assert ps.read_site([row], site, sleep=waits.append) == 1 and site.asked == ["700001"] and waits == [ps.SITE_GAP_S] and ps.SITE_GAP_S >= 6
    assert row["site_location"] == "Waveland Bowl, 3700 N. Western Ave., Chicago, IL 60618"
    later = fresh("597015")
    ps.keep_read([later], [row])
    assert later["site_location"] == row["site_location"] and ps.read_site([later], site, sleep=waits.append) == 0


def test_the_137_read_by_hand_are_not_read_again():
    row = dict(STORED["597015"])
    ps.keep_read([row], [])
    assert row["site_location"].startswith("Waveland Bowl") and ps.read_site([row], Site("597015"), sleep=lambda _s: None) == 0
    assert len(ps._read_by_hand()["places"]) == 1294  # and 599540 by the owner, the 227 with several times, the 929 others of the sports pages


def test_two_periods_are_read_when_the_list_has_mixed_them():
    row = fresh("598978")
    site = Site("598978")
    assert ps.read_site([row], site, sleep=lambda _s: None) == 2 and site.asked[1] == "meetingandregistrationdates/700001"
    assert row["periods"]["patterns"] == [
        {"from": "2027-01-14", "to": "2027-02-18", "except": ["2027-02-04", "2027-02-11"], "slots": ["Each Thursday from 9am to 2pm"]},
        {"from": "2027-02-04", "to": "2027-03-11", "except": ["2027-02-18"], "slots": ["Each Thursday from 9am to 2pm"]}]
    moved = {**fresh("598978"), "date_notes": "From January 14, 2027 to March 11, 2027 Each Thursday from 9am to 2pm"}  # changed: the sentence
    assert ps.keep_read([moved], [row]) == {"700001"} and "periods" not in moved
    # Parent and Tot Swim at Gill, its place known: only its dates. On Mar 19 and 26 two of three Friday times are canceled, the site does not say which.
    gill, site = {**fresh("598276"), "site_location": ""}, Site("598276")
    assert ps.read_site([gill], site, sleep=lambda _s: None) == 1
    assert gill["periods"]["patterns"][2]["unclear"] == ["2027-03-19", "2027-03-26"] and "unclear" not in gill["periods"]["patterns"][0]
    assert gill["periods"]["patterns"][2]["slots"][0] == "Each Monday,Tuesday,Wednesday,Thursday,Friday from 10am to 11am"
    assert gill["periods"]["patterns"][2]["slots"][3] == "Each Friday from 6:30pm to 7:30pm"


def test_a_refusal_ends_the_reading_and_the_limit_holds(monkeypatch):
    rows = [fresh("597015", str(700001 + i)) for i in range(5)]
    site = Site("597015", status=403)
    ps.read_site(rows, site, sleep=lambda _s: None)
    assert len(site.asked) == 1 and not any("site_location" in r for r in rows)
    monkeypatch.setattr(ps, "MAX_SITE_READS", 3)
    site = Site("597015")
    ps.read_site(rows, site, sleep=lambda _s: None)
    assert len(site.asked) == 3 and sum("site_location" in r for r in rows) == 3


def test_no_location_is_in_the_park_unless_the_notes_say_off_site():
    def detail(i):
        return json.loads((SITE / f"detail-{i}.json").read_text(encoding="utf-8"))["body"]["detail"]
    assert ps.location_of(detail("586679")) == "" and ps.location_of(detail("598955")) == "off site, see the notes"


def test_an_activity_with_several_times_is_read_place_and_periods_once():
    rows = {r["activity_id"]: r for r in json.loads((ROOT / "site/src/lib/fixtures/park-sports-periods-2026-12-30.json").read_text(encoding="utf-8"))["rows"]}
    fosco = {**rows["629438"], "activity_id": "700002"}  # changed: the number
    site = Site("629438")
    assert ps.several(fosco) and ps.read_site([fosco], site, sleep=lambda _s: None) == 2 and site.asked == ["700002", "meetingandregistrationdates/700002"]
    assert fosco["site_location"] == "" and [(p["from"], p["to"]) for p in fosco["periods"]["patterns"]] == [("2027-02-08", "2027-02-13"), ("2027-03-15", "2027-03-27")]
    assert ps.read_site([fosco], site, sleep=lambda _s: None) == 0
    known = dict(rows["629438"])
    ps.keep_read([known], [])
    assert known["periods"]["patterns"] == fosco["periods"]["patterns"] and ps.read_site([known], site, sleep=lambda _s: None) == 0
    # "Everyday" (Ridge); one time, a year package and a club are not asked for
    ridge = json.loads((SITE / "dates-629573.json").read_text(encoding="utf-8"))["body"]
    assert ps.patterns_of(ridge)[0]["slots"][0] == "Each Monday,Tuesday,Wednesday,Thursday,Friday,Saturday,Sunday from 10am to 11am"
    assert not ps.several({**fosco, "date_notes": "From February 8, 2027 to February 13, 2027 Each Saturday from 10am to 11am"})  # changed: the sentence
    assert not ps.several({**fosco, "activity_type": "Activity Package"})  # changed: the type
    assert not ps.several({**fosco, "title": "Fun and Games (Special Rec) at Kosciuszko"})  # changed: the title, of 628947


def test_every_new_activity_on_a_sports_page_is_read_the_first_to_start_first():
    rows = {r["activity_id"]: r for r in json.loads((ROOT / "site/src/lib/fixtures/park-sports-periods-2026-12-30.json").read_text(encoding="utf-8"))["rows"]}
    # changed: the numbers, the sentence to one time (no periods), the later one's start
    one = {**rows["629438"], "activity_id": "700010", "date_notes": "From February 8, 2027 to February 13, 2027 Each Saturday from 10am to 11am"}
    late = {**one, "activity_id": "700011", "start_date": "2027-04-05T00:00:00.000"}
    assert not ps.several(one) and not ps.on_adaptive(one) and ps.unread(one)
    site = Site("629438")
    ps.read_site([late, one], site, sleep=lambda _s: None)
    assert [a for a in site.asked if not a.startswith("meeting")] == ["700010", "700011"]
    assert one["site_location"] == "" and one["canceled"] == "" and not ps.unread(one)
    assert one["periods"]["patterns"]  # the site has other dates (Feb 8 to Mar 27) than the list
    # not a club, nor the notice that a pool is closed (changed: the titles)
    fresh_one = {k: v for k, v in one.items() if k != "site_location"}
    assert not ps.unread({**fresh_one, "title": "Fun and Games (Special Rec) at Kosciuszko"})
    assert ps.unread(fresh_one) and not ps.unread({**fresh_one, "title": "La Follette Pool Closed for Repairs"})


def test_a_door_of_the_park_is_no_other_place():
    assert ps.location_of({"location_description": "Enter through oor 6 on 42d and Mozart"}) == ""  # 599589 Volleyball at Kelly
    assert ps.location_of({"location_description": "Palmisano Park, 2700 S. Halsted St. Chicago, IL 60608"}).startswith("Palmisano")  # 598433


def test_a_canceled_activity_is_marked_and_stays_so_while_the_list_has_it():
    rows = {r["activity_id"]: r for r in json.loads((ROOT / "site/src/lib/fixtures/park-sports-periods-2026-12-30.json").read_text(encoding="utf-8"))["rows"]}
    ada, site = {**rows["587239"], "activity_id": "700003"}, Site("587239")  # changed: the number
    assert ps.read_site([ada], site, sleep=lambda _s: None) == 1 and ada["canceled"] == "Cancelled as of Jul 27, 2026."
    later = {**rows["587239"], "activity_id": "700003"}
    ps.keep_read([later], [ada])
    assert later["canceled"] == ada["canceled"] and ps.read_site([later], site, sleep=lambda _s: None) == 0
    known = dict(rows["587239"])
    ps.keep_read([known], [])
    assert known["canceled"] and not ps.canceled_of(json.loads((SITE / "detail-629438.json").read_text(encoding="utf-8"))["body"]["detail"])
