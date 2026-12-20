"""QA build.sitemap-not-redirected (owner 20 Dec 2026).

chicago_il/ = Chicago's live sitemap-index.xml + sitemap-0.xml, read with PoliteFetcher on 20 Dec 2026 07:55 UTC from build 3fa54de9
(.claude/evidence/chicago-launch-live/): the 30 batch-1 URLs, among them /facilities/, which the Worker still sent to / with a 302
(STATIC_GATE_REDIRECTS.chicago_il). Fails before the fix: the table held '/facilities/'."""
import shutil
import subprocess
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
FIX = ROOT / "tests" / "fixtures" / "qa_sitemap_not_redirected_2026-12-20" / "chicago_il"


def run(dist: Path, town: str) -> subprocess.CompletedProcess:
    return subprocess.run(["node", str(ROOT / "scripts" / "verify_sitemap_not_redirected.mjs"), str(dist), town],
                          capture_output=True, text=True, encoding="utf-8")


def test_chicago_live_sitemap_has_no_redirected_url():
    r = run(FIX, "chicago_il")
    assert r.returncode == 0, r.stderr
    assert "30 sitemap URLs" in r.stdout


def test_a_sitemap_url_in_the_towns_redirect_table_fails_and_is_named(tmp_path):
    # The one changed field: /facilities/ -> /projects/, which is still a real chicago_il row in STATIC_GATE_REDIRECTS.
    shutil.copy(FIX / "sitemap-index.xml", tmp_path / "sitemap-index.xml")
    xml = (FIX / "sitemap-0.xml").read_text(encoding="utf-8")
    (tmp_path / "sitemap-0.xml").write_text(xml.replace("https://thechicagoview.com/facilities/", "https://thechicagoview.com/projects/"),
                                            encoding="utf-8")
    r = run(tmp_path, "chicago_il")
    assert r.returncode == 1
    assert "/projects/" in r.stderr
