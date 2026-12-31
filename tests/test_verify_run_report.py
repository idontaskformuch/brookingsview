"""scripts/verify_run_report.py (owner 3 dec (6), SPEC Fas 5 2b + 2d): one alert when the build checks are red twice, through alert_state
(new / daily reminder / resolved), never one per run; and one "kind":"run" line per run for the measurement week."""
import json
from contextlib import contextmanager
from datetime import datetime, timedelta, timezone
from pathlib import Path

import pytest

from scripts import verify_run_report as vr
from tests.test_alert_state import FakeConn

ROOT = Path(__file__).resolve().parent.parent
ENV = {"GITHUB_REPOSITORY": "owner/repo", "GITHUB_RUN_ID": "123", "GITHUB_SERVER_URL": "https://github.com", "GITHUB_REF_NAME": "main",
       "RUN_T0": "1000"}


def _outcome(tmp_path, outcome, failed=""):
    f = tmp_path / "verify-outcome.jsonl"
    f.write_text(json.dumps({"town": "broomfield_co", "outcome": outcome, "utc": "x", "run_id": "123", "seconds": 400, "failed": failed,
                             "first_red": failed}) + "\n", encoding="utf-8")
    return f


def _main(tmp_path, f, conn, built="true", env=ENV):
    sent = []

    @contextmanager
    def factory():
        yield conn

    vr.main(["--town", "broomfield_co", "--workflow", "broomfield-scrape", "--outcome-file", str(f), "--built", built,
             "--job-status", "failure"], env=dict(env), conn_factory=factory,
            send=lambda m, title=None, priority="default": sent.append((title, m)) or True)
    return sent


def test_red_twice_alerts_once_with_workflow_town_checks_and_run_link(tmp_path):
    conn = FakeConn()
    sent = _main(tmp_path, _outcome(tmp_path, "red-twice", "page-css nav-links"), conn)
    assert len(sent) == 1
    title, msg = sent[0]
    for part in ("broomfield_co", "broomfield-scrape", "page-css nav-links", "https://github.com/owner/repo/actions/runs/123", "no deploy"):
        assert part in title + msg, part
    assert "build-verify|broomfield_co|broomfield-scrape" in conn.rows
    # the next red run the same day: silent (alert_state), not one alert per run
    assert _main(tmp_path, _outcome(tmp_path, "red-twice", "page-css"), conn) == []


def test_green_build_resolves_the_open_alert_and_then_stays_silent(tmp_path):
    conn = FakeConn()
    _main(tmp_path, _outcome(tmp_path, "red-twice", "page-css"), conn)
    sent = _main(tmp_path, _outcome(tmp_path, "green-after-rebuild"), conn)
    assert len(sent) == 1 and "resolved" in sent[0][0]
    assert _main(tmp_path, _outcome(tmp_path, "green"), conn) == []


def test_daily_reminder_while_red(tmp_path):
    conn = FakeConn()
    _main(tmp_path, _outcome(tmp_path, "red-twice", "page-css"), conn)
    k = vr.alert_key("broomfield_co", "broomfield-scrape")
    conn.rows[k]["last"] = datetime.now(timezone.utc) - timedelta(hours=21)
    sent = _main(tmp_path, _outcome(tmp_path, "red-twice", "page-css"), conn)
    assert len(sent) == 1 and "still open" in sent[0][0]


def test_runs_that_did_not_decide_the_checks_neither_open_nor_close(tmp_path):
    conn = FakeConn()
    _main(tmp_path, _outcome(tmp_path, "red-twice", "page-css"), conn)
    for outcome, built in (("build-failed", "true"), ("build-failed-on-rebuild", "true"), ("green", "false")):
        assert _main(tmp_path, _outcome(tmp_path, outcome), conn, built=built) == []
    assert conn.rows[vr.alert_key("broomfield_co", "broomfield-scrape")]["resolved"] is None


def test_alert_is_sent_directly_when_the_state_cannot_be_kept(tmp_path):
    sent = _main(tmp_path, _outcome(tmp_path, "red-twice", "page-css"), FakeConn(fail=True))
    assert len(sent) == 1 and "page-css" in sent[0][1]
    assert _main(tmp_path, _outcome(tmp_path, "green"), FakeConn(fail=True)) == []  # nothing to say when green


def test_no_secret_or_odd_text_reaches_the_alert(tmp_path):
    env = dict(ENV, DATABASE_URL="postgres://user:hunter2@host/db", ALERT_WEBHOOK="https://ntfy.sh/secret-topic",
               GITHUB_REF_NAME="test/verify-red$(id)")
    sent = _main(tmp_path, _outcome(tmp_path, "red-twice", 'page-css"; curl x'), FakeConn(), env=env)
    text = sent[0][0] + sent[0][1]
    assert "hunter2" not in text and "secret-topic" not in text and "$(" not in text and '"' not in text and 'css";' not in text


def test_run_line_for_the_measurement_week(tmp_path, monkeypatch):
    monkeypatch.setattr(vr.time, "time", lambda: 1250.0)
    f = _outcome(tmp_path, "green-after-rebuild")
    _main(tmp_path, f, FakeConn())
    run = json.loads(f.read_text(encoding="utf-8").splitlines()[-1])
    assert run["kind"] == "run" and run["seconds"] == 250 and run["built"] is True
    assert (run["outcome"], run["verify_seconds"], run["workflow"], run["job_status"]) == ("green-after-rebuild", 400, "broomfield-scrape", "failure")
    # a run that did not build is still measured (the baseline counts every run)
    g = tmp_path / "none" / "verify-outcome.jsonl"
    _main(tmp_path, g, FakeConn(), built="false")
    run = json.loads(g.read_text(encoding="utf-8"))
    assert (run["outcome"], run["built"], run["seconds"]) == ("not-built", False, 250)
    # the run line itself is never read back as a check outcome
    assert vr.last_outcome(f, "broomfield_co")["outcome"] == "green-after-rebuild"


# Broomfield since 2a-2d (owner 3 dec (6)-(7)); the other towns from 2e (owner 10 dec): town -> (scrape workflow, deploy workflow).
TOWNS = {"broomfield_co": ("broomfield-scrape", "broomfield-deploy"), "brookings_sd": ("scrape", "deploy"),
         "moreno_valley_ca": ("moval-scrape", "moval-deploy"), "glasgow": ("glasgow-scrape", "glasgow-deploy"),
         "greater_manchester": ("manchester-scrape", "manchester-deploy")}


@pytest.mark.parametrize("town,scrape,deploy", [(t, s, d) for t, (s, d) in TOWNS.items()])
def test_deploy_alerts_too_under_its_own_key(town, scrape, deploy):
    """Owner 3 dec (7) point 4: same alert on the deploy path, own alert_state key (a green scrape never closes a red deploy)."""
    text = (ROOT / ".github" / "workflows" / f"{deploy}.yml").read_text(encoding="utf-8")
    assert text.index('RUN_T0=$(date +%s)') < text.index("uses: actions/checkout")
    i_build = text.index(f"run: bash ../scripts/build_verify.sh {town}")
    i_report = text.index(f"python -m scripts.verify_run_report --town {town} --workflow {deploy}\n")
    i_upload = text.index(f"name: verify-outcome-{town}-${{{{ github.run_id }}}}")
    assert i_build < i_report < i_upload
    assert "if: always()" in text[text.rindex("- name:", 0, i_report):i_report]
    assert "ALERT_WEBHOOK: ${{ secrets.ALERT_WEBHOOK }}" in text
    assert vr.alert_key(town, deploy) != vr.alert_key(town, scrape)


def test_scrape_and_deploy_alerts_do_not_close_each_other(tmp_path):
    conn = FakeConn()
    _main(tmp_path, _outcome(tmp_path, "red-twice", "page-css"), conn)  # broomfield-scrape red
    sent = []

    @contextmanager
    def factory():
        yield conn

    vr.main(["--town", "broomfield_co", "--workflow", "broomfield-deploy", "--outcome-file", str(_outcome(tmp_path, "green")),
             "--built", "true"], env=dict(ENV), conn_factory=factory,
            send=lambda m, title=None, priority="default": sent.append(m) or True)
    assert sent == [] and conn.rows[vr.alert_key("broomfield_co", "broomfield-scrape")]["resolved"] is None


@pytest.mark.parametrize("town,scrape", [(t, s) for t, (s, _) in TOWNS.items()])
def test_scrape_reports_and_uploads_after_everything_always(town, scrape):
    text = (ROOT / ".github" / "workflows" / f"{scrape}.yml").read_text(encoding="utf-8")
    assert text.index('RUN_T0=$(date +%s)') < text.index("uses: actions/checkout")
    i_report = text.index(f"python -m scripts.verify_run_report --town {town} --workflow {scrape}\n")
    i_upload = text.index(f"name: verify-outcome-{town}-${{{{ github.run_id }}}}")
    assert text.rindex("scripts.check_deployed_content") < i_report < i_upload
    assert "ALERT_WEBHOOK:" in text
    for i in (i_report, i_upload):
        step = text[text.rindex("- name:", 0, i):i]
        assert "if: always()" in step
