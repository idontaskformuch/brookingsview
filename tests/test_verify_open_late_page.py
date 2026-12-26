"""QA build.open-late-page (owner 22 Dec 2026). stub/ = Broomfield as built with the code before the fix, clock pinned to 28 Dec 12:00Z:
the 10 Dec OpenStreetMap snapshot is past its 14 days and /open-late/ is a redirect stub (its real page, sitemap and llms.txt)."""
import shutil
import subprocess
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
STUB = ROOT / "tests" / "fixtures" / "qa_open_late_2026-12-28" / "stub"


def run(dist: Path, town: str = "broomfield_co") -> subprocess.CompletedProcess:
    return subprocess.run(["node", str(ROOT / "scripts" / "verify_open_late_page.mjs"), str(dist), town],
                          capture_output=True, text=True, encoding="utf-8")


def unbuilt(tmp_path: Path) -> Path:
    """The same build with the one change the fix makes: no open-late/index.html."""
    dist = tmp_path / "dist"
    shutil.copytree(STUB, dist)
    shutil.rmtree(dist / "open-late")
    return dist


def test_the_redirect_stub_fails():
    r = run(STUB)
    assert r.returncode == 1 and "/open-late/ is a redirect stub" in r.stderr


def test_not_built_and_not_mentioned_passes(tmp_path):
    r = run(unbuilt(tmp_path))
    assert r.returncode == 0, r.stderr
    assert "not built" in r.stdout


def test_a_link_a_sitemap_url_or_an_llms_line_to_the_missing_page_fails(tmp_path):
    dist = unbuilt(tmp_path)
    (dist / "today").mkdir()
    (dist / "today" / "index.html").write_text('<a href="/open-late/">Open late in Broomfield</a>', encoding="utf-8")
    sm = dist / "sitemap-0.xml"
    sm.write_text(sm.read_text(encoding="utf-8").replace("</urlset>", "<url><loc>https://broomfieldview.com/open-late/</loc></url></urlset>"), encoding="utf-8")
    with (dist / "llms.txt").open("a", encoding="utf-8") as f:
        f.write("- https://broomfieldview.com/open-late/\n")
    r = run(dist)
    assert r.returncode == 1
    for name in ("/today/index.html", "/sitemap-0.xml", "/llms.txt"):
        assert f"{name} mentions /open-late/" in r.stderr


def test_no_town_has_a_worker_redirect_that_hides_the_page(tmp_path):
    dist = unbuilt(tmp_path)
    for cfg in sorted((ROOT / "configs").glob("*.json")):
        r = run(dist, cfg.stem)
        assert r.returncode == 0, r.stderr


def test_verify_dist_runs_it_for_every_town():
    text = (ROOT / "scripts" / "verify_dist.sh").read_text(encoding="utf-8")
    assert '\ncheck open-late-page node "$here/verify_open_late_page.mjs" "$dist" "$town"\n' in text


# QA build.open-late-words (owner 26 Dec 2026). IHOP's row as Broomfield's page had it that day.
def page(tmp_path, body, town="broomfield_co"):
    (tmp_path / "open-late").mkdir(exist_ok=True)
    (tmp_path / "open-late" / "index.html").write_text(body, encoding="utf-8")
    return run(tmp_path, town)


def test_24_hours_is_not_a_midnight_closing(tmp_path):
    row = '<li><span class="ol-name">IHOP</span><span class="ol-nights">Mon, Tue, Wed, Thu, Fri, Sat, Sun until 12 AM</span></li>'
    assert 'says "until 12 AM"' in page(tmp_path, row).stderr
    assert page(tmp_path, row.replace("Mon, Tue, Wed, Thu, Fri, Sat, Sun until 12 AM", "Open 24 hours")).returncode == 0


def test_chicago_needs_both_lists_the_law_and_the_dates(tmp_path):
    good = ('<p>Most bars close at 2 AM, Sat 3 AM.</p><section id="four-am"><span class="ol-name">Hopsmith</span></section>'
            '<section id="after-midnight"></section><p>Licenses, read December 26, 2026. Hours, read December 26, 2026.</p>')
    assert page(tmp_path, good, "chicago_il").returncode == 0
    for part in ("Most bars close at 2 AM, Sat 3 AM.", 'id="after-midnight"', "Licenses, read December 26, 2026."):
        assert page(tmp_path, good.replace(part, ""), "chicago_il").returncode == 1, part
    assert page(tmp_path, good + "<p>Licensed until 4 AM</p>", "chicago_il").returncode == 1
