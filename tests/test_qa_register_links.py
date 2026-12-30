"""QA web.register-links (owner 30 Dec 2026): the alarm files its issue also while QA_REPORT_ONLY is on, and only a fully read sample closes it."""
import json

import qa.report as m

FINDING = {"check": "web.register-links", "town": "chicago_il", "path": "/sports/", "message": "3 of 20 registration links do not lead to their activity"}


def run(monkeypatch, tmp_path, findings, plan):
    calls = []
    monkeypatch.setenv("QA_REPORT_ONLY", "1")
    monkeypatch.setattr(m, "report", lambda f, **k: calls.append((f, k["report_only"], k["scope_checks"]("web.register-links"))))
    p = tmp_path / "r.json"
    p.write_text(json.dumps({"town": "chicago_il", "findings": findings, "requests_total": 1, "user_agent": "x", "bypass_header": True, "link_plan": plan}), encoding="utf-8")
    monkeypatch.setattr("sys.argv", ["report", "--in", str(p)])
    m.main()
    return calls


def plan(**k):
    return {"part": 1, "internal": 50, "external": 400, "of": 1400, "register": 20, "register_of": 1300, "register_ok": 20, "register_wrong": 0, "register_unread": 0, **k}


def test_the_alarm_is_filed_in_report_only_mode(monkeypatch, tmp_path):
    assert run(monkeypatch, tmp_path, [FINDING], plan(register_ok=17, register_wrong=3)) == [([], True, False), ([FINDING], False, True)]


def test_only_a_fully_read_sample_counts_as_clean(monkeypatch, tmp_path):
    assert len(run(monkeypatch, tmp_path, [], plan())) == 2
    assert len(run(monkeypatch, tmp_path, [], plan(register_ok=19, register_unread=1))) == 1
    assert len(run(monkeypatch, tmp_path, [], plan(register=0, register_ok=0))) == 1
    assert len(run(monkeypatch, tmp_path, [], None)) == 1
