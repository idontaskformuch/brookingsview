"""scripts/verify_warming_centers.mjs (QA build.warming-centers, owner 25 Dec 2026)."""
import subprocess
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parent.parent
GOOD = ('<main><h1>Warming centers in Chicago</h1><h2>Open at 32°F or below</h2><a href="tel:311">311</a><p>City’s list last updated November 16, 2026</p>'
        '<h2>City service centers</h2><p>All closed Feb 12, Feb 15 and Mar 1.</p><ul><li><span class="wp-name">Garfield Center</span><span>Mon–Fri 9 AM–5 PM</span><a href="tel:+1-312-746-5400">312-746-5400</a>'
        '<span class="wp-closed">Closed Feb 12 and Feb 15</span></li></ul><h2>Other places the city can open</h2>'
        '<section id="libraries"><p>All closed Jan 1, Jan 18, Feb 12, Feb 15 and Mar 1. All close at 3 PM on Dec 31.</p></section><section id="parks"></section></main>')


def run(tmp_path, html):
    if html:
        (tmp_path / "warming-centers").mkdir()
        (tmp_path / "warming-centers" / "index.html").write_text(html, encoding="utf-8")
    r = subprocess.run(["node", str(ROOT / "scripts/verify_warming_centers.mjs"), str(tmp_path), "--today", "2026-12-26"], capture_output=True, text=True, encoding="utf-8")
    return r.returncode, r.stderr


def test_good_and_no_page(tmp_path):
    assert run(tmp_path, None)[0] == 0
    assert run(tmp_path, GOOD) == (0, "")


@pytest.mark.parametrize("old,new,why", [
    ("Mon–Fri 9 AM–5 PM", "Open now", "open now"), ("Mon–Fri 9 AM–5 PM", "Open 24 hours", "24 hours"), ("Mon–Fri 9 AM–5 PM", "Open 1/18 9am-1pm", "raw date"),
    ("Mon–Fri 9 AM–5 PM", "Mon–Fri 10 PM–9 PM", "backwards"), ("Closed Feb 12 and Feb 15<", "Closed Dec 24 and Jan 1<", "has passed"),
    ("<p>All closed Feb 12", "<p>All closed Dec 24, Feb 12", "has passed"),
    # live 25 Dec 2026: the libraries' line stopped after 60 days
    ("All closed Jan 1, Jan 18, Feb 12, Feb 15 and Mar 1.", "All closed Jan 1, Jan 18, Feb 12 and Feb 15.", "Mar 1"),
    ("City’s list last updated November 16, 2026", "", "last changed"), ("32°F", "freezing", "32°F"), ("tel:311", "#", "311"), ("tel:+1-312-746-5400", "#", "phone number"),
])
def test_what_the_page_may_not_be(tmp_path, old, new, why):
    assert old in GOOD
    rc, err = run(tmp_path, GOOD.replace(old, new))
    assert rc == 1 and why in err


def test_verify_dist_runs_it():
    assert '\ncheck warming-centers node "$here/verify_warming_centers.mjs" "$dist"\n' in (ROOT / "scripts/verify_dist.sh").read_text(encoding="utf-8")
