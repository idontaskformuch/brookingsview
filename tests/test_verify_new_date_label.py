"""QA build.new-date-label (owner 23 Dec 2026). before/ = a page as built on 23 Dec before the fix (main element + JSON-LD);
horizon.jsonl = that town's moved listings, in the shape the build writes."""
import subprocess
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
FIX = ROOT / "tests" / "fixtures" / "qa_new_date_2026-12-23"
LINES = FIX / "horizon.jsonl"
HTML = (FIX / "before" / "whats-on" / "index.html").read_text(encoding="utf-8")


def run(*args) -> subprocess.CompletedProcess:
    return subprocess.run(["node", str(ROOT / "scripts" / "verify_new_date_label.mjs"), *map(str, args)], capture_output=True, text=True, encoding="utf-8")


def page(tmp_path, html):
    (tmp_path / "index.html").write_text(html, encoding="utf-8")
    return tmp_path


def test_the_page_before_the_fix_fails():
    r = run(FIX / "before", LINES)
    assert r.returncode == 1 and 'is listed without "New date"' in r.stderr


def test_a_label_in_the_row_and_the_right_status_pass(tmp_path):
    url = "https://www.ticketmaster.com/x/event/1"
    (tmp_path / "h.jsonl").write_text('{"cancelled": [], "rescheduled": [{"name": "X", "date": "2027-01-16", "url": "%s"}]}' % url, encoding="utf-8")
    row = '<li><article class="ev-row"><a href="%s">X</a><p>Venue%s</p></article></li><li>New date</li>'
    ld = '<script type="application/ld+json">{"@type":"ItemList","itemListElement":[{"item":{"@type":"Event","url":"%s","eventStatus":"https://schema.org/%s"}}]}</script>'
    good = row % (url, " · New date") + ld % (url, "EventRescheduled")
    assert run(page(tmp_path, good), tmp_path / "h.jsonl").returncode == 0
    assert run(page(tmp_path, row % (url, "") + ld % (url, "EventRescheduled")), tmp_path / "h.jsonl").returncode == 1  # the next row's label is not this one's
    r = run(page(tmp_path, row % (url, " · New date") + ld % (url, "EventScheduled")), tmp_path / "h.jsonl")
    assert r.returncode == 1 and "JSON-LD" in r.stderr


def test_no_file_is_ok_and_verify_dist_runs_it(tmp_path):
    assert run(tmp_path, "").returncode == 0
    assert '\ncheck new-date-label node "$here/verify_new_date_label.mjs" "$dist" "${TM_HORIZON_FILE:-}"\n' in (ROOT / "scripts" / "verify_dist.sh").read_text(encoding="utf-8")
