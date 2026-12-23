"""The NWS alert reader goes through the fetch guard (owner 23 Dec 2026, QA scrape.nws-through-guard). The answer is api.weather.gov's
real one for ILZ104 on 23 Dec 06:00Z (no active alert)."""
import json
from pathlib import Path

import pytest

from scrapers import polite_fetch as pf
from scrapers.parsers import nws_alerts
from tests.test_polite_fetch import FakeSession, urls

ROOT = Path(__file__).resolve().parent.parent
URL = "https://api.weather.gov/alerts/active?zone=ILZ104"
BODY = json.dumps({"type": "FeatureCollection", "features": [], "title": "Current watches, warnings, and advisories for Central Cook (ILZ104) IL",
                   "updated": "2026-12-23T06:00:06+00:00"})


def reader(monkeypatch, status=200):
    cfg = json.loads((ROOT / "configs" / "chicago_il.json").read_text(encoding="utf-8"))
    sess, ledger = FakeSession({URL: (status, BODY)}), pf.MemoryLedger()
    monkeypatch.delenv("USER_AGENT", raising=False)
    monkeypatch.setattr(nws_alerts, "PoliteFetcher",
                        lambda purpose, town, ua=None: pf.PoliteFetcher(purpose, town, ua=ua, session=sess, ledger=ledger, cache_dir=None, sleep=lambda s: None))
    return nws_alerts.NwsAlertsParser(cfg, cfg["data_sources"]["weather_alerts"]), sess, ledger


def test_one_logged_request_with_our_user_agent_and_no_robots_read(monkeypatch):
    p, sess, ledger = reader(monkeypatch)
    got = p.fetch()
    assert got.http_code == 200 and p.parse(got) == []
    assert urls(sess) == [URL] and {ua for _, ua in sess.calls} == {"ViewMediaBot (+https://thechicagoview.com/contact)"}
    assert "services-web-api" in ledger.entries()[-1]["note"]


def test_a_refusal_fails_the_run_instead_of_reading_as_no_alerts(monkeypatch):
    p, _, _ = reader(monkeypatch, status=500)
    with pytest.raises(RuntimeError):
        p.fetch()


def test_the_reader_has_no_other_way_out():
    src = (ROOT / "scrapers" / "parsers" / "nws_alerts.py").read_text(encoding="utf-8")
    assert "import requests" not in src and "requests.get" not in src
