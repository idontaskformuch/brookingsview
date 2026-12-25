"""QA build.nav-links (Broomfield AdSense plan F3, owner B3, 2026-11-12).

before/ = broomfieldview.com as served 2026-11-12 (build 5beb348): the home page and every page its menu and footer link to.
/this-week/ answered with a redirect, so its file is the redirect stub the same build wrote to dist/. after/ = the same pages from
the fixed Broomfield build (nav pruned by site/src/lib/nav-prune.mjs)."""
import shutil
import subprocess
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
FIX = ROOT / "tests" / "fixtures" / "qa_nav_links_2026-11-12"


def run(dist: Path, town: str) -> subprocess.CompletedProcess:
    return subprocess.run(["node", str(ROOT / "scripts" / "verify_nav_links.mjs"), str(dist), town], capture_output=True, text=True, encoding="utf-8")


def test_served_menu_fails():
    r = run(FIX / "before", "broomfield_co")
    assert r.returncode == 1
    assert "/today/ (noindex)" not in r.stderr  # allowed since 25 Dec 2026: /today/ is always linked
    for msg in ("/this-week/ (redirect stub)", "/traffic/ (noindex)", "/jobs/ (noindex)", "/vail-resorts/ (noindex)"):
        assert msg in r.stderr


def test_a_menu_without_today_fails():
    """25 Dec 2026: /today/ had two blocks on Christmas Day, went noindex and was dropped from Broomfield's menu and footer, as in after/."""
    for town in ("broomfield_co", "brookings_sd"):
        r = run(FIX / "after", town)
        assert r.returncode == 1
        assert '/today/ (not linked) in "Sections"' in r.stderr and '/today/ (not linked) in "All sections"' in r.stderr


def test_fixed_build_passes_with_a_noindex_today(tmp_path):
    dist = tmp_path / "dist"
    shutil.copytree(FIX / "after", dist)
    shutil.copytree(FIX / "before" / "today", dist / "today")  # the served page, noindex
    link = '<a href="/today/" data-nav-id="today">Today</a>'
    for page in dist.rglob("*.html"):
        html = page.read_text(encoding="utf-8")
        for label in ("Sections", "All sections"):
            at = html.find(f'aria-label="{label}"')
            if at != -1 and 'href="/today/"' not in html[at:html.index("</nav>", at)]:
                end = html.index("</nav>", at)
                html = html[:end] + link + html[end:]
        page.write_text(html, encoding="utf-8")
    # The served /today/ page itself still carries the old menu; only its robots tag matters here.
    today = dist / "today" / "index.html"
    today.write_text('<meta name="robots" content="noindex,follow" />', encoding="utf-8")
    r = run(dist, "broomfield_co")
    assert r.returncode == 0, r.stderr
    assert run(dist, "brookings_sd").returncode == 0
