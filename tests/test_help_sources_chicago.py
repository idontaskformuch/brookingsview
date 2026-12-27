"""Chicago's /help/ sources (owner 26 Dec 2026). Fixtures: the places' own pages as PoliteFetcher fetched them that day, text and
bare tags only, scripts/save_help_page.py (tests/fixtures/help_sources_chicago_2026-12-26). A test that changes a page changes one thing in it and says which (CLAUDE.md
rule 15). QA build.help-chicago."""
from __future__ import annotations

import json
import re
from datetime import date
from pathlib import Path

import pytest

from db import help_places as hp
from scrapers import help_geocode, help_sources as hs
from scrapers.area_lookup import area_at
from scrapers.polite_fetch import Fetched

TODAY = date(2026, 12, 26)
CHICAGO = [s for s in hs.SOURCES if s.town_id == "chicago_il"]


def pages(src, old: str = "", new: str = "") -> dict:
    out = {u: (hs.FIXTURES / n).read_bytes() for u, n in src.fixtures.items()}
    if old:
        assert any(old.encode() in b for b in out.values()), f"{old!r} is not on the page"
        out = {u: b.replace(old.encode(), new.encode()) for u, b in out.items()}
    return out


def rows(source_id: str, old: str = "", new: str = "", today: date = TODAY):
    src = hs.SOURCE_BY_ID[source_id]
    return hs.parse(src, pages(src, old, new), today)


ALL = {r.entry.name: r for s in CHICAGO for r in hs.parse(s, pages(s), TODAY)}
WHEN = {name: hs.week_line(r.weekly, "us") for name, r in ALL.items()}


def test_the_rows_and_their_hours():
    assert WHEN == {
        "Care for Real, Edgewater": "Tue 3–6 PM; Wed, Sat 9 AM–noon",
        "Care for Real, Rogers Park": "Thu 3–6 PM",
        "Common Pantry": "Tue 4–6 PM; Wed–Thu 1–4 PM; Wed 6–8 PM",
        "The Friendship Center": "Mon, Thu–Fri noon–4 PM; Tue 3–7 PM",
        "Irving Park Community Food Pantry": "Wed 9 AM–noon",
        "A Just Harvest hot meals to go": "daily noon–2 PM",
        "A Just Harvest food pantry": "Wed 3–5 PM",
        "Care for Friends, Lincoln Park": "Mon, Sat 11 AM–1 PM",
        "Care for Friends, Edgewater": "Thu 10:30 AM–12:30 PM",
        "Marillac St. Vincent Harvest Hub, Jackson Boulevard": "Wed 2:30–5:30 PM; Fri 10 AM–12:30 PM",
        "Marillac St. Vincent Harvest Hub, Halsted Street": "Tue, Thu 9:30 AM–noon",
        "Our Daily Bread Food Pantry, Circle Urban Ministries": "Wed 9–11 AM; Thu noon–2 PM",
        "Breakthrough Fresh Market": "Tue 2–4 PM; Thu 10 AM–2 PM; Sat 10 AM–noon",
        "A Safe Haven Food Pantry": "Wed 10 AM–1 PM",
        "Harmony Food Pantry": "Wed 10:30 AM–1 PM",
        "Free Food Market at First Church": "Thu 10 AM–noon",
        "St. Moses the Black Food Pantry": "Tue 5:30–7 PM; Wed 10 AM–noon",
        "St. James Food Pantry": "Tue–Thu 9–11 AM",
        "Shepherd's Hope Food Pantry": "Tue, Thu 10 AM–2 PM",
        "Bread of Life Food Pantry": "Mon 4–6 PM; Thu 1–3 PM",
        "Sankofa Food Market, Trinity United Church of Christ": "Tue 10 AM–noon; Thu 4–6 PM; Sat noon–2 PM",
        "Roseland Christian Ministries food pantry": "Thu 9–11 AM",
    }


def test_places_whose_terms_say_no_are_not_read_not_written_and_not_in_this_repository():
    """Owner 27 Dec 2026: they wait until the place has said yes. SOURCES is what the weekly check, --write and --site-json go through."""
    assert {s.id for s in hs.WAITING} == {"nourishing-hope", "ravenswood-community-services", "pilsen-wellness-center", "salvation-army-la-villita",
                                          "salvation-army-midwest", "salvation-army-chicago-lawn"}
    assert not {s.id for s in hs.WAITING} & set(hs.SOURCE_BY_ID)
    assert all(r.decision == "publish" for r in ALL.values())
    assert not any((hs.FIXTURES / n).exists() for s in hs.WAITING for n in s.fixtures.values())
    names = {e["name"] for e in hs.site_rows("chicago_il", TODAY)["entries"]}
    assert len(names) == 22 and not [n for n in names if re.search("Nourishing|Ravenswood|Pilsen|Salvation", n)]


def test_a_saved_page_holds_no_link_address_and_no_attribute():
    """Owner 27 Dec 2026: A Safe Haven's job link held a key (gitleaks). Every fixture is what scripts/save_help_page.py makes of itself."""
    from scripts.save_help_page import clean
    for p in (hs.FIXTURES / hs.CHICAGO_FIXTURES).glob("*.html"):
        assert clean(p.read_bytes()) == p.read_bytes(), p.name
    assert clean(b'<p class="x">Careers<br class="y">at <a href="https://example.org/?clientkey=1">https://example.org/?clientkey=1</a><br/>us</p>') \
        == b"<p>Careers at <a></a><br>us</p>\n"


def test_no_chicago_row_comes_from_the_food_depository_or_without_a_page_of_its_own():
    assert all("chicagosfoodbank.org" not in u for s in CHICAGO for u in s.fixtures)
    assert all(s.kind == "operator" for s in CHICAGO)


def test_closed_days_from_the_places_own_notices():
    def closed(name):
        return [d.isoformat() for d, _ in ALL[name].closed]
    new_year = ["2026-12-26", "2026-12-31", "2027-01-01"]
    assert closed("Care for Real, Edgewater") == closed("Care for Real, Rogers Park") == new_year
    assert closed("The Friendship Center") == ["2026-12-31", "2027-01-01"]
    common = closed("Common Pantry")
    assert (common[0], common[-1], len(common)) == ("2026-12-26", "2027-01-15", 21)
    assert closed("Irving Park Community Food Pantry") == ["2027-11-24", "2027-12-22", "2027-12-29"]


def test_closed_dates_reads_every_form_on_the_pages():
    f = lambda t, **k: [d.isoformat() for d in hs.closed_dates(t, TODAY, **k)]   # noqa: E731
    assert f("Monday, December 21 through Saturday, December 26") == [f"2026-12-{d}" for d in range(21, 27)]
    assert f("Thursday–Saturday, Dec. 31–Jan. 2") == ["2026-12-31", "2027-01-01", "2027-01-02"]
    assert f("December 24, 25, 31", year=2026) == ["2026-12-24", "2026-12-25", "2026-12-31"]
    with pytest.raises(hs.ParseError):
        f("for the holidays")


def test_a_closure_notice_that_cannot_be_read_hides_the_row():
    # changed: Care for Real's notice without its dates
    with pytest.raises(hs.ParseError):
        rows("care-for-real", "will be closed and will not", "will be closed for the holidays. It will not")


def test_hours_without_a_day_or_backwards_are_refused():
    # the typing error found on one page
    with pytest.raises(hs.ParseError):
        hs._day_hours("Tuesdays 9:00 pm - 1:00 pm")
    with pytest.raises(hs.ParseError):
        hs._day_hours("Tuesdays from 3-6pm and Wednesdays")


def test_zip_codes_only_where_the_page_limits_them():
    zips = {n: r.entry.requirements_note.split(";")[0] for n, r in ALL.items() if "ZIP" in (r.entry.requirements_note or "")}
    real = "Only for ZIP codes 60626, 60640, 60645, 60659 and 60660"
    assert zips == {
        "Care for Real, Edgewater": real, "Care for Real, Rogers Park": real,
        "Breakthrough Fresh Market": "Only for ZIP codes 60612 and 60624",
        "A Safe Haven Food Pantry": "Only for ZIP codes 60608, 60612, 60623 and 60624",
        "St. Moses the Black Food Pantry": "Only for ZIP codes 60619, 60620, 60621 and 60637",
        "St. James Food Pantry": "Only for ZIP codes 60605 and 60616",
        "Roseland Christian Ministries food pantry": "Only for ZIP code 60628",
    }


def test_a_zip_label_must_say_what_its_evidence_says():
    r = ALL["St. James Food Pantry"]
    wrong = hs.replace(r.entry, requirements_note="Only for ZIP codes 60605 and 60617")   # changed: one ZIP code
    assert any("60617" in p for p in hp.validate(wrong, r.page_text))
    assert hp.validate(r.entry, r.page_text) == []


def test_no_proof_of_income_is_not_read_as_proof_of_income():
    note = ALL["Common Pantry"].entry.requirements_note
    assert "You state your income, no proof needed" in note and "Proof of income" not in note


def test_no_contact_person_on_a_card():
    for r in ALL.values():
        e = r.entry
        assert "@" not in " ".join(filter(None, (e.name, e.location_note, e.requirements_note, e.phone)))


def test_every_area_is_the_one_the_address_lies_in():
    points = json.loads((hs.FIXTURES / hs.CHICAGO_FIXTURES / "points.json").read_text(encoding="utf-8"))
    published = {r.entry.slug: r.entry for r in ALL.values() if r.decision == "publish"}
    assert set(points) == set(published)
    for slug, (lat, lon) in points.items():
        assert area_at(lat, lon, "chicago_il")["name"] == published[slug].area_name, slug


class Answers:
    def __init__(self, *bodies):
        self.bodies = list(bodies)

    def get(self, url, params=None):
        return Fetched(url, url, 200, json.dumps(self.bodies.pop(0)).encode())


SANKOFA = {"town_id": "chicago_il", "street_address": "901 E. 95th Street", "postal_code": None}


def test_an_address_without_a_zip_needs_the_same_number_street_and_city():
    hit = {"lat": "41.7213032", "lon": "-87.6021376", "address": {"house_number": "901", "road": "East 95th Street", "city": "Chicago", "postcode": "60619"}}
    assert help_geocode.locate(SANKOFA, Answers([hit])) == (41.7213032, -87.6021376, "nominatim")
    other = {**hit, "address": {**hit["address"], "road": "East 96th Street"}}   # changed: the street
    assert help_geocode.locate(SANKOFA, Answers([other], {"result": {"addressMatches": []}})) is None


def test_the_census_geocoder_answers_when_nominatim_does_not_and_only_exactly():
    row = {"town_id": "chicago_il", "street_address": "3908 N Lincoln Ave", "postal_code": "60613"}
    match = {"matchedAddress": "3908 N LINCOLN AVE, CHICAGO, IL, 60613", "coordinates": {"x": -87.677744435776, "y": 41.952582455728}}
    assert help_geocode.locate(row, Answers([], {"result": {"addressMatches": [match]}})) == (41.952582455728, -87.677744435776, "census")
    wrong = {**match, "matchedAddress": "3908 N LINCOLN AVE, CHICAGO, IL, 60618"}   # changed: the ZIP code
    assert help_geocode.locate(row, Answers([], {"result": {"addressMatches": [wrong]}})) is None


def test_a_changed_page_that_no_longer_parses_hides_the_row_until_it_is_read_again():
    """The weekly check, the same as Glasgow's (scripts/watch_sources.py). Changed: the heading over Harmony's hours is gone."""
    from scripts import watch_sources as w
    src = hs.SOURCE_BY_ID["harmony-community-cares"]
    [row] = [w.row_from_parsed(r, 1, "verified", TODAY, TODAY) for r in hs.parse(src, pages(src), TODAY)]
    old = w.page_hash(pages(src))

    def plan(p, status="verified", stored=old):
        res = {u: Fetched(u, u, 200, b) for u, b in p.items()}
        return w.plan_help_source(src, res, stored, [{**row, "status": status}], date(2027, 1, 1))
    assert [a[0] for a in plan(pages(src)).actions] == ["bump"]
    broken = plan(pages(src, "Pantry Hours:", "Hours"))
    assert broken.actions == [("status", ("place", "harmony-food-pantry"), "changed")] and broken.hidden[0]["new"]
    back = plan(pages(src), status="changed")
    assert back.actions[0][0] == "write" and back.actions[0][3] == "verified"


def test_write_needs_a_town(monkeypatch):
    with pytest.raises(SystemExit):   # the other towns' rows are newer than their fixtures
        hs.main(["--write"])


def test_fixture_folder_holds_only_what_the_sources_name():
    folder = (hs.FIXTURES / hs.CHICAGO_FIXTURES).resolve()
    named = {Path(n).name for s in CHICAGO for n in s.fixtures.values()}
    assert {p.name for p in folder.iterdir()} == named | {"points.json"}
