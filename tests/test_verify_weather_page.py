"""QA build.weather-no-forecast (owner 22 Dec 2026). The fixtures are /weather/ of Brookings and Glasgow as built with the code before the
fix, clock pinned to 31 Dec 12:00Z: the newest stored forecast ended on 28 Dec, so the forecast block is empty."""
import subprocess
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parent.parent
FIX = ROOT / "tests" / "fixtures" / "qa_weather_no_forecast_2026-12-31"
LIST = ('<ul class="wx-links"><li>Forecast: <a href="https://www.weather.gov/">National Weather Service</a></li>'
        '<li>Official alerts: <a href="https://www.weather.gov/alerts">weather.gov/alerts</a></li></ul>')


def run(script: str, dist: Path) -> subprocess.CompletedProcess:
    return subprocess.run(["node", str(ROOT / "scripts" / script), str(dist)], capture_output=True, text=True, encoding="utf-8")


@pytest.mark.parametrize("town", ["brookings_sd", "glasgow"])
def test_the_page_before_the_fix_fails_both_checks(town):
    r = run("verify_weather_page.mjs", FIX / town)
    assert r.returncode == 1 and "no forecast and 0 official link(s)" in r.stderr
    assert run("verify_content_first.mjs", FIX / town).returncode == 1


def test_the_same_page_with_the_links_as_a_list_passes(tmp_path):
    html = (FIX / "brookings_sd" / "weather" / "index.html").read_text(encoding="utf-8")
    start = html.index('<p class="wx-note"')
    end = html.index("</p>", start) + 4
    (tmp_path / "weather").mkdir()
    (tmp_path / "weather" / "index.html").write_text(html[:start] + LIST + html[end:], encoding="utf-8")
    assert run("verify_weather_page.mjs", tmp_path).returncode == 0
    assert run("verify_content_first.mjs", tmp_path).returncode == 0


def test_no_weather_page_passes(tmp_path):
    assert run("verify_weather_page.mjs", tmp_path).returncode == 0


def test_verify_dist_runs_it_for_every_town():
    assert '\ncheck weather-page node "$here/verify_weather_page.mjs" "$dist"\n' in (ROOT / "scripts" / "verify_dist.sh").read_text(encoding="utf-8")
