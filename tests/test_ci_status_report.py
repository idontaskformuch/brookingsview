"""scripts/ci_status_report.py (owner 2026-12-08 p3): ntfy when tests.yml is red on main, "resolved" on the next green run.
Real case: run 47623471205 (66ad623, 2026-12-06) had pytest success, cron-dispatcher failure, astro-check success, and nothing alerted."""
from datetime import datetime, timedelta, timezone
from pathlib import Path

from scripts import ci_status_report as ci
from tests.test_alert_state import FakeConn

T0 = datetime(2026, 12, 6, 7, 40, tzinfo=timezone.utc)
RUN_47623471205 = "pytest=success,cron-dispatcher=failure,astro-check=success"
URL = "https://github.com/idontaskformuch/brookingsview/actions/runs/47623471205"
ROOT = Path(__file__).resolve().parents[1]


def run(conn, results, now):
    sent = []
    import scrapers.alert_state as st
    orig = st.reconcile
    ci.reconcile = lambda c, scope, active, title, **kw: orig(c, scope, active, title, now=now, **kw)
    try:
        verdict = ci.report(conn, "tests.yml", ci.parse_results(results), URL, send=lambda m, title=None, priority="default": sent.append((title, m)) or True)
    finally:
        ci.reconcile = orig
    return verdict, sent


def test_red_run_alerts_once_and_the_next_green_run_resolves():
    conn = FakeConn()
    verdict, sent = run(conn, RUN_47623471205, T0)
    assert verdict == "red" and len(sent) == 1
    assert sent[0][0] == "[ci] tests.yml red on main" and "cron-dispatcher" in sent[0][1] and URL in sent[0][1]
    assert run(conn, RUN_47623471205, T0 + timedelta(hours=1))[1] == []  # the same fault on the next push: silent
    verdict, sent = run(conn, "pytest=success,cron-dispatcher=success,astro-check=success", T0 + timedelta(hours=2))
    assert verdict == "green" and len(sent) == 1 and sent[0][0].endswith("-- resolved")
    assert conn.rows["ci|tests.yml|"]["resolved"] is not None


def test_a_cancelled_job_reports_nothing():
    conn = FakeConn()
    run(conn, RUN_47623471205, T0)
    verdict, sent = run(conn, "pytest=cancelled,cron-dispatcher=success,astro-check=success", T0 + timedelta(hours=1))
    assert verdict == "cancelled" and sent == [] and conn.rows["ci|tests.yml|"]["resolved"] is None


def test_unreachable_alert_state_still_alerts_on_red():
    verdict, sent = run(FakeConn(fail=True), RUN_47623471205, T0)
    assert verdict == "red" and len(sent) == 1 and "cron-dispatcher" in sent[0][1]


def test_results_are_reduced_to_safe_slugs():
    assert ci.parse_results("pytest=success, cron-dispatcher=FAILURE ,x$(id)=success") == {"pytest": "success", "cron-dispatcher": "failure", "xid": "success"}


def test_the_workflow_reports_only_pushes_to_main_after_all_jobs():
    yml = (ROOT / ".github" / "workflows" / "tests.yml").read_text(encoding="utf-8")
    assert "needs: [pytest, cron-dispatcher, astro-check]" in yml
    assert "if: always() && github.event_name == 'push' && github.ref == 'refs/heads/main'" in yml
    assert "python -m scripts.ci_status_report --workflow tests.yml" in yml
    for job in ("pytest", "cron-dispatcher", "astro-check"):
        assert f"{job}=${{{{ needs.{job}.result }}}}" in yml


def test_freshness_check_reports_its_one_job_last_on_main():
    # Owner 2026-12-10: freshness-check crashed (KeyError, runs 48291490617 / 48461550555) before its own alerts; nothing alerted.
    yml = (ROOT / ".github" / "workflows" / "freshness-check.yml").read_text(encoding="utf-8")
    steps = yml.split("\n      - ")
    assert "python -m scripts.ci_status_report --workflow freshness-check.yml" in steps[-1]
    assert "if: always() && github.ref == 'refs/heads/main'" in steps[-1]
    assert '--results "check=${{ job.status }}"' in steps[-1]
    # alt 2 (owner 2026-12-10): the report step and the check step use the same end-of-run marker
    assert '--done-file "${{ runner.temp }}/freshness-done"' in steps[-1]
    assert "FRESHNESS_DONE_FILE: ${{ runner.temp }}/freshness-done" in yml
    # the real crash: the check step failed -> red, one alert; the next green run resolves it
    assert ci.decide(ci.parse_results("check=failure")) == ("red", ["check"])
    assert ci.decide(ci.parse_results("check=success")) == ("green", [])
