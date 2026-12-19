"""QA build.events-page-weight (owner 19 Dec 2026, fifth + sixth message): /events/ at most 100 KB gzipped
and 650 KB raw; /events/week/<w>/ noindex and linked.

Pages are built in tmp from ONE real row: tests/fixtures/events_weight/chicago_event_row_2026-12-19.html, the markup Chicago's
/events/ printed for record 339139 "Make a Thank You Card" (Daley, Richard J.-Bridgeport, Sat 26 Dec) in the pre-fix build of
19 Dec (BUILD_NOW 2026-12-19T07:30:00Z), when /events/ was 1,234,015 bytes with about 900 rows (rule 15: the row count is the
one changed field)."""
import os
import subprocess
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SCRIPT = ROOT / "scripts" / "verify_events_weight.mjs"
ROW = (ROOT / "tests" / "fixtures" / "events_weight" / "chicago_event_row_2026-12-19.html").read_text(encoding="utf-8")
INDEX = '<meta name="robots" content="max-image-preview:large" />'
NOINDEX = '<meta name="robots" content="noindex,follow,max-image-preview:large" />'


def run(dist: Path, gzip_kb: float | None = None) -> subprocess.CompletedProcess:
    env = {k: v for k, v in os.environ.items() if k != "EVENTS_WEIGHT_TEST_MAX_GZIP_KB"}
    if gzip_kb is not None:
        env["EVENTS_WEIGHT_TEST_MAX_GZIP_KB"] = str(gzip_kb)
    return subprocess.run(["node", str(SCRIPT), str(dist)], capture_output=True, text=True, encoding="utf-8", env=env)


def page(dist: Path, path: str, head: str, body: str) -> None:
    f = dist / path / "index.html"
    f.parent.mkdir(parents=True, exist_ok=True)
    f.write_text(f"<html><head>{head}</head><body>{body}</body></html>", encoding="utf-8")


def rows(n: int) -> str:
    return "<ul>" + ROW * n + "</ul>"


def test_fixture_is_the_real_row():
    assert "Make a Thank You Card" in ROW and "Chicago Public Library" in ROW


def test_pre_fix_page_fails(tmp_path):
    # about 900 rows of 30 days on one page, as the pre-fix build printed them: the raw backstop
    page(tmp_path, "events", INDEX, rows(900))
    r = run(tmp_path)
    assert r.returncode == 1 and "KB raw, over 650 KB" in r.stderr


def test_raw_backstop_is_650_kb(tmp_path):
    # 740 rows = 634 KB raw passes, 780 = 668 KB fails (877-byte row)
    page(tmp_path, "events", INDEX, rows(740))
    assert run(tmp_path).returncode == 0
    page(tmp_path, "events", INDEX, rows(780))
    assert run(tmp_path).returncode == 1


def test_gzip_limit_fails_a_page_under_the_raw_backstop(tmp_path):
    # Repeated real rows gzip about 200x, so the gzip branch is tested at a lower limit (EVENTS_WEIGHT_TEST_MAX_GZIP_KB, test-only).
    page(tmp_path, "events", INDEX, rows(100))
    assert run(tmp_path).returncode == 0
    r = run(tmp_path, gzip_kb=0.5)
    assert r.returncode == 1 and "KB gzipped, over 0.5 KB" in r.stderr and "raw" not in r.stderr


def test_seven_days_with_week_pages_passes(tmp_path):
    page(tmp_path, "events", INDEX, rows(100) + '<a href="/events/week/2026-w52/">Dec 26</a>')
    page(tmp_path, "events/week/2026-w52", NOINDEX, rows(30))
    r = run(tmp_path)
    assert r.returncode == 0, r.stderr
    assert "1 week page(s)" in r.stdout


def test_week_page_that_could_be_indexed_fails(tmp_path):
    page(tmp_path, "events", INDEX, rows(10) + '<a href="/events/week/2026-w52/">Dec 26</a>')
    page(tmp_path, "events/week/2026-w52", INDEX, rows(30))
    r = run(tmp_path)
    assert r.returncode == 1 and "/events/week/2026-w52/ is not noindex" in r.stderr


def test_unlinked_week_page_fails(tmp_path):
    page(tmp_path, "events", INDEX, rows(10))
    page(tmp_path, "events/week/2026-w53", NOINDEX, rows(30))
    r = run(tmp_path)
    assert r.returncode == 1 and "not linked from /events/" in r.stderr


def test_link_to_unbuilt_week_fails(tmp_path):
    page(tmp_path, "events", INDEX, rows(10) + '<a href="/events/week/2027-w01/">Jan 4</a>')
    r = run(tmp_path)
    assert r.returncode == 1 and "which is not built" in r.stderr


def test_town_without_events_page_passes(tmp_path):
    (tmp_path / "index.html").write_text("<html></html>", encoding="utf-8")
    assert run(tmp_path).returncode == 0
