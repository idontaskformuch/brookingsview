"""QA build.city-evenings (owner 23 Dec 2026). The fixture is Chicago's /tonight/ as built 23 Dec (main element); each failing case is that
page with one named change."""
import subprocess
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
GOOD = (ROOT / "tests" / "fixtures" / "qa_city_evenings_2026-12-23" / "tonight.html").read_text(encoding="utf-8")


def run(tmp_path, html, town="chicago_il", pages=("tonight", "this-weekend", "whats-on")):
    for p in pages:
        (tmp_path / p).mkdir(parents=True, exist_ok=True)
        (tmp_path / p / "index.html").write_text(html, encoding="utf-8")
    r = subprocess.run(["node", str(ROOT / "scripts" / "verify_city_evenings.mjs"), str(tmp_path), town], capture_output=True, text=True, encoding="utf-8")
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


def test_another_town_is_skipped(tmp_path):
    code, out = run(tmp_path, "", town="glasgow", pages=())
    assert code == 0 and "skipped" in out


def test_it_runs_in_verify_dist():
    assert 'check city-evenings node "$here/verify_city_evenings.mjs" "$dist" "$town"' in (ROOT / "scripts" / "verify_dist.sh").read_text(encoding="utf-8")
