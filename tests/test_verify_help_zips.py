"""QA build.help-zips (owner 27 Dec 2026). The fixture is three cards of Chicago's /help/ as it stood live that day: two that take only some
ZIP codes (without data-zips, the fault) and one that takes everyone."""
import subprocess
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
LIVE = (ROOT / "tests" / "fixtures" / "help_zips_2026-12-27.html").read_text(encoding="utf-8")


def run(tmp_path: Path, html: str) -> subprocess.CompletedProcess:
    (tmp_path / "help").mkdir()
    (tmp_path / "help" / "index.html").write_text(html, encoding="utf-8")
    return subprocess.run(["node", str(ROOT / "scripts" / "verify_help_zips.mjs"), str(tmp_path)], capture_output=True, text=True, encoding="utf-8")


def fixed(html: str) -> str:
    for key, zips in (("roseland-christian-ministries-food-pantry", "60628"), ("st-moses-the-black-food-pantry", "60619,60620,60621,60637")):
        html = html.replace(f'data-key="place:{key}"', f'data-key="place:{key}" data-zips="{zips}"')
    return html


def test_the_page_as_it_stood_live_fails(tmp_path):
    r = run(tmp_path, LIVE)
    assert r.returncode == 1 and "2 problem(s)" in r.stderr and 'Roseland Christian Ministries food pantry: the card says "60628", data-zips is ""' in r.stderr


def test_with_the_codes_it_passes(tmp_path):
    r = run(tmp_path, fixed(LIVE))
    assert r.returncode == 0, r.stderr
    assert "2 place(s)" in r.stdout


def test_a_missing_code_fails(tmp_path):
    assert run(tmp_path, fixed(LIVE).replace("60619,60620,", "60619,")).returncode == 1


def test_a_town_without_the_page_passes(tmp_path):
    r = subprocess.run(["node", str(ROOT / "scripts" / "verify_help_zips.mjs"), str(tmp_path)], capture_output=True, text=True, encoding="utf-8")
    assert r.returncode == 0


def test_verify_dist_runs_it():
    assert 'check help-zips node "$here/verify_help_zips.mjs" "$dist"' in (ROOT / "scripts" / "verify_dist.sh").read_text(encoding="utf-8")
