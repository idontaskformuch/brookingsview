"""QA build.no-cancelled-tickets (owner 23 Dec 2026). before/ = glasgowloop.co.uk/whats-on/ as served that morning (main element);
horizon.jsonl = Glasgow's 17 stored listings with Ticketmaster status cancelled, in the shape the build writes."""
import subprocess
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
FIX = ROOT / "tests" / "fixtures" / "qa_tm_cancelled_2026-12-23"
LINES = FIX / "horizon.jsonl"


def run(*args) -> subprocess.CompletedProcess:
    return subprocess.run(["node", str(ROOT / "scripts" / "verify_no_cancelled_tickets.mjs"), *map(str, args)], capture_output=True, text=True, encoding="utf-8")


def test_the_served_page_fails_on_both_cancelled_events():
    r = run(FIX / "before", LINES)
    assert r.returncode == 1
    assert "Jack Whitehall - Bad Influence (2027-01-14)" in r.stderr and "Adrian Mills B2B Cloudy (2026-12-27)" in r.stderr


def test_a_ticket_url_in_json_ld_alone_fails(tmp_path):
    (tmp_path / "index.html").write_text('<script type="application/ld+json">{"url":"https:\\/\\/www.ticketmaster.co.uk\\/adrian-mills-b2b-cloudy-glasgow-27-12-2026\\/event\\/3600651B9AC19767"}</script>', encoding="utf-8")
    assert run(tmp_path, LINES).returncode == 1


def test_the_page_without_those_two_links_passes(tmp_path):
    html = (FIX / "before" / "whats-on" / "index.html").read_text(encoding="utf-8")
    for tid in ("3600644CF9F1A49F", "3600651B9AC19767"):
        html = html.replace(tid, "0" * 16)
    (tmp_path / "index.html").write_text(html, encoding="utf-8")
    r = run(tmp_path, LINES)
    assert r.returncode == 0, r.stderr
    assert "17 cancelled" in r.stdout


def test_no_file_is_ok_and_verify_dist_runs_it(tmp_path):
    assert run(tmp_path, "").returncode == 0
    assert '\ncheck no-cancelled-tickets node "$here/verify_no_cancelled_tickets.mjs" "$dist" "${TM_HORIZON_FILE:-}"\n' in (ROOT / "scripts" / "verify_dist.sh").read_text(encoding="utf-8")
