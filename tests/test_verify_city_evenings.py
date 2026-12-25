"""QA build.city-evenings (owner 23 Dec 2026). The fixture is Chicago's /tonight/ as built 23 Dec (main element); each failing case is that
page with one named change."""
import subprocess
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
GOOD = (ROOT / "tests" / "fixtures" / "qa_city_evenings_2026-12-23" / "tonight.html").read_text(encoding="utf-8")
# As built that day it still says "Guaranteed Rate Field" (the ballpark's former name): GOOD is the page with the present name.
OLD_NAME, GOOD = GOOD, GOOD.replace("Guaranteed Rate Field", "Rate Field")


NEW_YEAR = (ROOT / "tests" / "fixtures" / "qa_city_evenings_2026-12-24" / "new-year.html").read_text(encoding="utf-8")
OLD_NEW_YEAR = (ROOT / "tests" / "fixtures" / "qa_new_year_2026-12-23" / "after" / "new-year" / "index.html").read_text(encoding="utf-8")


def run(tmp_path, html, town="chicago_il", pages=("tonight", "this-weekend", "whats-on"), new_year=None, today="2026-12-24"):
    (tmp_path / "new-year").mkdir(parents=True, exist_ok=True)
    (tmp_path / "new-year" / "index.html").write_text(new_year or NEW_YEAR, encoding="utf-8")
    for p in pages:
        (tmp_path / p).mkdir(parents=True, exist_ok=True)
        (tmp_path / p / "index.html").write_text(html, encoding="utf-8")
    r = subprocess.run(["node", str(ROOT / "scripts" / "verify_city_evenings.mjs"), str(tmp_path), town, "--today", today], capture_output=True, text=True, encoding="utf-8")
    return r.returncode, r.stdout + r.stderr


def test_the_built_page_passes(tmp_path):
    code, out = run(tmp_path, GOOD)
    assert code == 0, out


def test_a_missing_page_fails(tmp_path):
    code, out = run(tmp_path, GOOD, pages=("tonight", "this-weekend"))
    assert code == 1 and "/whats-on/ is missing" in out


def test_a_closed_night_as_a_show_fails(tmp_path):
    code, out = run(tmp_path, GOOD.replace("Michael McDermott", "Closed for Christmas Holiday"))
    assert code == 1 and "closed night" in out


def test_event_markup_fails(tmp_path):
    code, out = run(tmp_path, GOOD + '<script type="application/ld+json">{"@type":"Event"}</script>')
    assert code == 1 and "Event JSON-LD" in out


def test_programs_first_fails(tmp_path):
    swapped = GOOD.replace("Shows and games", "\0").replace("At libraries and parks", "Shows and games").replace("\0", "At libraries and parks")
    code, out = run(tmp_path, swapped)
    assert code == 1 and "before the shows" in out


def test_a_kind_of_ticket_as_a_show_fails(tmp_path):
    code, out = run(tmp_path, GOOD.replace("Michael McDermott", "MVP Court Pass (Check In By 1:30PM)"))
    assert code == 1 and "kind of ticket" in out


def test_the_old_ballpark_name_fails(tmp_path):
    code, out = run(tmp_path, OLD_NAME)
    assert code == 1 and '/tonight/ writes "Guaranteed Rate Field"' in out


def test_the_new_year_page_before_24_dec_fails(tmp_path):
    """The page as built on 23 Dec: only shows with "New Year" or "NYE" in the title, and nothing about the fireworks."""
    code, out = run(tmp_path, GOOD, new_year=OLD_NEW_YEAR)
    assert code == 1 and "shows from 5 PM" in out and "fireworks" in out


def test_out_of_season_the_new_year_page_needs_neither(tmp_path):
    code, out = run(tmp_path, GOOD, new_year=OLD_NEW_YEAR.replace("Guaranteed Rate Field", "Rate Field"), today="2027-07-01")
    assert "shows from 5 PM" not in out and "fireworks" not in out


def test_another_town_is_skipped(tmp_path):
    code, out = run(tmp_path, "", town="glasgow", pages=())
    assert code == 0 and "skipped" in out


def test_it_runs_in_verify_dist():
    assert 'check city-evenings node "$here/verify_city_evenings.mjs" "$dist" "$town"' in (ROOT / "scripts" / "verify_dist.sh").read_text(encoding="utf-8")


WEEKEND = ROOT / "tests" / "fixtures" / "qa_city_weekend_2026-12-25"
FRONT, WHATS_ON = ((WEEKEND / f).read_text(encoding="utf-8") for f in ("front.html", "whats-on.html"))


def run_weekend(tmp_path, whats_on):
    """QA build.city-weekend-block: "This weekend" as built 25 Dec on the front page and on /whats-on/."""
    (tmp_path / "index.html").write_text(FRONT, encoding="utf-8")
    (tmp_path / "whats-on").mkdir()
    (tmp_path / "whats-on" / "index.html").write_text(whats_on, encoding="utf-8")
    r = subprocess.run(["node", str(ROOT / "scripts" / "verify_city_evenings.mjs"), str(tmp_path), "chicago_il"], capture_output=True, text=True, encoding="utf-8")
    return r.stdout + r.stderr


def test_whats_on_has_the_front_pages_weekend(tmp_path):
    out = run_weekend(tmp_path, WHATS_ON)
    assert "ok: /whats-on/" in out and "/whats-on/ \"This weekend\"" not in out and "distance" not in out


def test_another_order_fails(tmp_path):
    head, *rows = WHATS_ON.split("<li")
    last, tail = rows[-1].split("</li>", 1)
    swapped = "<li".join([head, last + "</li>", *rows[1:-1], rows[0].split("</li>", 1)[0] + "</li>" + tail])
    assert "is not the front page's" in run_weekend(tmp_path, swapped)


def test_the_old_block_fails(tmp_path):
    """The rail module before 25 Dec: no block of the front page, and a distance on each row."""
    out = run_weekend(tmp_path, '<section class="rail-mod rail-wknd" aria-label="This weekend"><span>Radius - Chicago · ~2 miles away</span></section>')
    assert "is not the front page's" in out and "distance in miles" in out
