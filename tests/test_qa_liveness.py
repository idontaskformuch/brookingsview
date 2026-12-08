"""scripts/check_qa_liveness.py -- the pure parts (response parsing, threshold)."""
from datetime import datetime, timedelta, timezone

from scripts.check_qa_liveness import MAX_HOURS, is_stale, latest_success

NOW = datetime(2026, 10, 28, 12, 0, tzinfo=timezone.utc)


def test_limit_is_30_hours():
    assert MAX_HOURS == 30


def test_no_green_run_is_stale():
    assert is_stale(latest_success({"workflow_runs": []}), NOW)
    assert is_stale(None, NOW)


def test_only_successful_runs_count_and_the_newest_wins():
    payload = {"workflow_runs": [
        {"conclusion": "failure", "updated_at": "2026-10-28T07:00:00Z"},
        {"conclusion": "success", "updated_at": "2026-10-26T07:05:00Z"},
        {"conclusion": "success", "updated_at": "2026-10-27T07:10:00Z"},
    ]}
    assert latest_success(payload) == datetime(2026, 10, 27, 7, 10, tzinfo=timezone.utc)


def test_threshold_edges():
    assert not is_stale(NOW - timedelta(hours=MAX_HOURS), NOW)
    assert is_stale(NOW - timedelta(hours=MAX_HOURS, minutes=1), NOW)
    assert not is_stale(NOW - timedelta(hours=5), NOW)


# Real GitHub list rows for qa-daily.yml (read 2026-12-08), id: conclusion, updated_at. Issue #28: at the watchdog run of
# 2026-12-07 23:11:35 UTC the status=success list left out 47905521848 and the check reported 31.3 h; the unfiltered list has it.
UNFILTERED = {"workflow_runs": [
    {"id": 47905521848, "status": "completed", "conclusion": "success", "updated_at": "2026-12-07T20:00:16Z"},
    {"id": 47669261814, "status": "completed", "conclusion": "success", "updated_at": "2026-12-06T15:51:30Z"},
    {"id": 47538282963, "status": "completed", "conclusion": "success", "updated_at": "2026-12-05T15:50:29Z"},
]}
FILTERED_AS_SEEN = {"workflow_runs": [r for r in UNFILTERED["workflow_runs"] if r["id"] != 47905521848]}
CHECK_AT = datetime(2026, 12, 7, 23, 11, 35, tzinfo=timezone.utc)


def test_issue_28_the_unfiltered_list_sees_the_green_run_of_7_dec():
    assert latest_success(UNFILTERED) == datetime(2026, 12, 7, 20, 0, 16, tzinfo=timezone.utc)
    assert not is_stale(latest_success(UNFILTERED), CHECK_AT)
    assert is_stale(latest_success(FILTERED_AS_SEEN), CHECK_AT)  # what the filtered list made the check say


def test_main_reads_the_runs_without_a_status_filter(monkeypatch):
    import scripts.check_qa_liveness as m
    seen = {}

    class Resp:
        def raise_for_status(self):
            pass

        def json(self):
            return UNFILTERED

    def fake_get(url, params=None, **kw):
        seen["params"] = params
        return Resp()

    monkeypatch.setenv("GITHUB_TOKEN", "x")
    monkeypatch.setenv("GITHUB_REPOSITORY", "o/r")
    monkeypatch.setattr(m.requests, "get", fake_get)
    monkeypatch.setattr(m, "report", lambda *a, **k: None)
    m.main()
    assert "status" not in seen["params"] and seen["params"]["per_page"] >= 10
