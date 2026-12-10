"""Owner 2026-12-10, alt 2: freshness-check's report step alerts only on a crash. scripts/check_freshness.main writes an end-of-run marker
after the checks, the issue step and ntfy, whatever its exit code; scripts/ci_status_report.py --done-file turns a red job with the
marker into success (no workflow alert, an old crash alert resolves). Owner 3 dec (3) A still holds: a NEW finding is a red run.

Real values: the finding is HOURS_21 (issue #21, tests/test_freshness_new_only.py); the crash is the KeyError('last_break') of runs
48291490617 / 48461550555 (2026-12-09/10)."""
from contextlib import contextmanager

import pytest

from scripts import check_freshness as cf
from scripts import ci_status_report as ci
from tests.test_alert_state import FakeConn
from tests.test_freshness_new_only import HOURS_21

URL = "https://github.com/idontaskformuch/brookingsview/actions/runs/48461550555"


@pytest.fixture
def done_file(tmp_path, monkeypatch):
    path = tmp_path / "freshness-done"
    monkeypatch.setenv(cf.DONE_FILE_ENV, str(path))
    monkeypatch.delenv("GITHUB_STEP_SUMMARY", raising=False)
    monkeypatch.setattr("sys.argv", ["check_freshness"])

    @contextmanager
    def no_db():
        yield object()

    monkeypatch.setattr(cf, "get_conn", no_db)
    monkeypatch.setattr(cf, "notify", lambda conn, findings, only: None)
    return path


def workflow_report(conn, job_status: str, done_file) -> tuple[str, list]:
    """What the report step does: --results check=<job.status> --done-file <marker>."""
    sent = []
    results = ci.parse_results(ci.results_with_done_file(f"check={job_status}", str(done_file)))
    verdict = ci.report(conn, "freshness-check.yml", results, URL, send=lambda m, title=None, priority="default": sent.append((title, m)) or True)
    return verdict, sent


def test_new_finding_red_run_marker_written_no_workflow_alert(done_file, monkeypatch):
    monkeypatch.setattr(cf, "collect", lambda conn, now, only, today: ([HOURS_21], []))
    monkeypatch.setattr(cf, "report_tracked", lambda *a, **kw: (None, {}))  # issues readable, none tracks it: a NEW finding
    assert cf.main() == 1  # red run (3 dec (3) A)
    assert done_file.is_file()
    verdict, sent = workflow_report(FakeConn(), "failure", done_file)
    assert verdict == "green" and sent == []


def test_crash_no_marker_workflow_alert(done_file, monkeypatch):
    done_file.write_text("done\n", encoding="utf-8")  # left by an earlier run: must not count

    def crash(conn, now, only, today):
        raise KeyError("last_break")

    monkeypatch.setattr(cf, "collect", crash)
    with pytest.raises(KeyError):
        cf.main()
    assert not done_file.exists()
    conn = FakeConn()
    verdict, sent = workflow_report(conn, "failure", done_file)
    assert verdict == "red" and len(sent) == 1
    assert sent[0][0] == "[ci] freshness-check.yml red on main" and URL in sent[0][1]
    # the next run that gets to its end (here: clean) resolves the crash alert
    monkeypatch.setattr(cf, "collect", lambda conn, now, only, today: ([], []))
    monkeypatch.setattr(cf, "report_tracked", lambda *a, **kw: (None, {}))
    assert cf.main() == 0 and done_file.is_file()
    verdict, sent = workflow_report(conn, "success", done_file)
    assert verdict == "green" and len(sent) == 1 and sent[0][0].endswith("-- resolved")


def test_issues_unreadable_red_run_marker_written_no_workflow_alert(done_file, monkeypatch):
    def no_github(*a, **kw):
        raise RuntimeError("GitHub API unreachable")

    monkeypatch.setattr(cf, "collect", lambda conn, now, only, today: ([HOURS_21], []))
    monkeypatch.setattr(cf, "report_tracked", no_github)
    assert cf.main() == 1  # tracked=None: red on any finding -- the red X and GitHub's mail are the fallback
    assert done_file.is_file()
    verdict, sent = workflow_report(FakeConn(), "failure", done_file)
    assert verdict == "green" and sent == []


def test_tests_yml_without_done_file_is_unchanged():
    assert ci.results_with_done_file("pytest=failure,astro-check=success", "") == "pytest=failure,astro-check=success"
