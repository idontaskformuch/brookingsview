"""runner.py's repeated-failure alert goes through alert_state (owner 2026-12-05 p3): one "new problem", silence on the next runs the
same day, and one "resolved" when the source runs without an error again or is turned off/paused in config.

Real data: Moreno Valley's school_alerts got this error on every run from 2026-12-01 23:01 UTC (scrape_runs 16138 is the 10th, on
2026-12-05 11:01 UTC); before this change runner._alert sent it again on every one of those runs. The config block is the real one
from configs/moreno_valley_ca.json (paused 2026-12-05, 0f31756a)."""
import contextlib
import json
from datetime import datetime, timezone
from pathlib import Path

from scrapers import alert_state, runner
from scrapers.base_parser import BaseParser, FetchResult
from tests.test_alert_state import FakeConn

ROOT = Path(__file__).resolve().parents[1]
TOWN, SRC = "moreno_valley_ca", "school_alerts"
ERR_16138 = "HTTPError: 403 Client Error: Forbidden for url: https://www.mvusd.net/engage/news"
KEY = "scrape|moreno_valley_ca|school_alerts|"
MV_CFG = json.loads((ROOT / "configs" / "moreno_valley_ca.json").read_text(encoding="utf-8"))


@contextlib.contextmanager
def capture(monkeypatch):
    sent = []
    fake = lambda m, title=None, priority="default": sent.append((title, m)) or True  # noqa: E731
    monkeypatch.setattr(alert_state, "send_alert", fake)
    monkeypatch.setattr(runner, "send_alert", fake)
    orig = alert_state.reconcile
    monkeypatch.setattr(runner, "reconcile", lambda conn, scope, active, title, **kw: orig(conn, scope, active, title, send=fake, **kw))
    yield sent


def test_key_is_one_source_and_does_not_prefix_match_another():
    assert runner.scrape_alert_key(TOWN, SRC) == KEY
    assert not runner.scrape_alert_key(TOWN, "events_x").startswith(runner.scrape_alert_key(TOWN, "events"))


def test_failure_alerts_once_not_on_every_run(monkeypatch):
    conn = FakeConn()
    with capture(monkeypatch) as sent:
        for fails in (3, 4, 5):  # three failing runs the same day (the old code sent three messages)
            runner.report_failure(conn, TOWN, SRC, fails, ERR_16138)
    assert len(sent) == 1 and "New problem" in sent[0][1] and ERR_16138 in sent[0][1]
    assert sent[0][0] == "[moreno_valley_ca] scraper school_alerts"
    assert conn.rows[KEY]["resolved"] is None


def test_a_clean_run_resolves_the_open_alert(monkeypatch):
    conn = FakeConn()

    class OkParser(BaseParser):
        table = "school_alerts"
        platform = "fake"

        def fetch(self):
            return FetchResult(raw=b"{}", content_type="text/html")

        def parse(self, fetched):
            return []

    from tests.test_runner_doc_errors import _RecordingDb
    monkeypatch.setattr(runner, "db", _RecordingDb())
    monkeypatch.setattr(runner, "_load_parser", lambda dotted, cfg, source_cfg: OkParser(cfg, source_cfg))
    with capture(monkeypatch) as sent:
        runner.report_failure(conn, TOWN, SRC, 3, ERR_16138)
        runner.run_source(conn, {"town_id": TOWN}, SRC, {"type": "school_alerts", "enabled": True}, runner.open_alert_keys(conn, TOWN))
    assert [t for t, _ in sent] == ["[moreno_valley_ca] scraper school_alerts", "[moreno_valley_ca] scraper school_alerts -- resolved"]
    assert ERR_16138 in sent[1][1]
    assert conn.rows[KEY]["resolved"] is not None


def test_pausing_the_source_in_config_resolves_its_alert(monkeypatch, tmp_path):
    block = MV_CFG["data_sources"][SRC]
    assert block["enabled"] is False and block["paused"]["since"] == "2026-12-05"  # today's real config
    assert runner.source_runs(block) is False
    cfg = {"town_id": TOWN, "display_name": "Moreno Valley", "data_sources": {SRC: block}}
    path = tmp_path / "cfg.json"
    path.write_text(json.dumps(cfg), encoding="utf-8")

    conn = FakeConn()
    conn.rows[KEY] = {"first": datetime(2026, 12, 2, 11, 1, tzinfo=timezone.utc), "last": datetime(2026, 12, 4, 11, 1, tzinfo=timezone.utc),
                      "msg": f"[{TOWN}] scraper '{SRC}' failat 10 ggr i rad: {ERR_16138}", "n": 3, "resolved": None}
    monkeypatch.setattr(runner.db, "get_conn", lambda: contextlib.nullcontext(conn))
    monkeypatch.setattr(runner.db, "ensure_town", lambda conn, cfg: None)
    ran = []
    monkeypatch.setattr(runner, "run_source", lambda *a, **k: ran.append(a))
    monkeypatch.setattr("sys.argv", ["runner", "--config", str(path), "--only", SRC])
    with capture(monkeypatch) as sent:
        assert runner.main() == 0
    assert ran == []  # not fetched
    assert len(sent) == 1 and sent[0][0].endswith("-- resolved") and ERR_16138 in sent[0][1]
    assert conn.rows[KEY]["resolved"] is not None


def test_enabled_but_paused_at_top_level_is_not_run():
    assert runner.source_runs({"enabled": True, "paused": {"since": "2026-12-05", "reason": "x"}}) is False
    assert runner.source_runs({"enabled": True}) is True


def test_unreachable_alert_state_falls_back_to_the_old_alert(monkeypatch):
    conn = FakeConn(fail=True)
    with capture(monkeypatch) as sent:
        runner.report_failure(conn, TOWN, SRC, 3, ERR_16138)
    assert sent == [("[moreno_valley_ca] scraper school_alerts", f"[{TOWN}] scraper '{SRC}' failat 3 ggr i rad: {ERR_16138}")]
    assert runner.open_alert_keys(conn, TOWN) is None
