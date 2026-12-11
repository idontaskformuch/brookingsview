"""QA build.ticketmaster-capped (multi-authority A1, 2026-12-11). Fixtures: tests/fixtures/qa_ticketmaster_capped_2026-12-11 (real
query + raw count from the deploy logs of 11 Dec 18:45 UTC, see its README). Before A1 nothing flagged a query at the 1000 cap."""
import subprocess
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
FIX = ROOT / "tests" / "fixtures" / "qa_ticketmaster_capped_2026-12-11"


def run(*args: str) -> subprocess.CompletedProcess:
    return subprocess.run(["node", str(ROOT / "scripts" / "verify_ticketmaster_horizon.mjs"), *args],
                          capture_output=True, text=True, encoding="utf-8")


def test_broomfield_both_queries_capped():
    r = run(str(FIX / "before.jsonl"))
    assert r.returncode == 1
    assert "39.9205,-105.0866 (20mi): 1000 raw of unknown at the API" in r.stderr
    assert "39.9205,-105.0866 (25mi): 1000 raw of unknown at the API" in r.stderr
    assert r.stdout.count("::error title=Ticketmaster query capped::") == 2


def test_glasgow_capped():
    r = run(str(FIX / "glasgow.jsonl"))
    assert r.returncode == 1
    assert "55.8642,-4.2518 (15mi): 1000 raw" in r.stderr


def test_moreno_under_cap_is_ok():
    r = run(str(FIX / "moreno.jsonl"))
    assert r.returncode == 0, r.stderr
    assert "ok: no query at the cap" in r.stdout


def test_no_file_means_no_query():
    assert run("").returncode == 0
    assert run(str(FIX / "does-not-exist.jsonl")).returncode == 0


def test_verify_dist_runs_it_as_a_blocking_check_since_a2():
    # A1 ran it as a warning (Broomfield and Glasgow were capped); A2 splits the windows, so a capped window now stops the deploy
    # (owner 2026-12-11: "When A2 is green, switch build.ticketmaster-capped to blocking").
    text = (ROOT / "scripts" / "verify_dist.sh").read_text(encoding="utf-8")
    assert 'check ticketmaster-capped node "$here/verify_ticketmaster_horizon.mjs" "${TM_HORIZON_FILE:-}"' in text
    assert 'warn ticketmaster-capped' not in text
    build = (ROOT / "scripts" / "build_verify.sh").read_text(encoding="utf-8")
    assert build.count(': > "$TM_HORIZON_FILE"; $build;') == 2  # emptied before the build and before the rebuild
