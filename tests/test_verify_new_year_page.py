"""QA build.new-year-content (owner 23 Dec 2026). before/ = thechicagoview.com/new-year/ as served that morning (build edee099f, main
element), after/ = the page as built after the fix."""
import subprocess
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
FIX = ROOT / "tests" / "fixtures" / "qa_new_year_2026-12-23"


def run(dist: Path, today: str) -> subprocess.CompletedProcess:
    return subprocess.run(["node", str(ROOT / "scripts" / "verify_new_year_page.mjs"), str(dist), "--tz", "America/Chicago", "--today", today],
                          capture_output=True, text=True, encoding="utf-8")


def test_the_served_empty_page_fails_all_year():
    for day in ("2026-12-23", "2027-06-01"):
        r = run(FIX / "before", day)
        assert r.returncode == 1 and "nothing under its heading" in r.stderr


def test_the_fixed_page_passes():
    r = run(FIX / "after", "2026-12-23")
    assert r.returncode == 0, r.stderr
    assert "events, closures, official pages" in r.stdout


def test_only_links_pass_in_june_but_not_in_the_last_days_of_december(tmp_path):
    """The fixed page with only its links left (events and table removed)."""
    html = (FIX / "after" / "new-year" / "index.html").read_text(encoding="utf-8")
    links = html[html.index('aria-labelledby="ny-official"'):]
    (tmp_path / "new-year").mkdir()
    (tmp_path / "new-year" / "index.html").write_text(f'<main><h1>x</h1><section class="ny-sec" {links}', encoding="utf-8")
    assert run(tmp_path, "2027-06-01").returncode == 0
    r = run(tmp_path, "2026-12-23")
    assert r.returncode == 1 and "no event and no closure table" in r.stderr


def test_a_town_without_the_page_passes(tmp_path):
    assert run(tmp_path, "2026-12-23").returncode == 0


def test_verify_dist_runs_it():
    assert '\ncheck new-year-page node "$here/verify_new_year_page.mjs" "$dist" --tz "$town_tz"\n' in (ROOT / "scripts" / "verify_dist.sh").read_text(encoding="utf-8")
