"""scrapers/parsers/cta_alerts_v1.py (Chicago C3, owner 19 Dec 2026). Rows: tests/fixtures/cta_alerts_2026-12-17.json, three real alerts of
the C0 read (evidence .claude/evidence/chicago-c0/cta-alerts.json): 93306 (bus stop change, TBD end), 118935 (Argyle elevator, Red Line
station), 110419 (#125 reroute ending on a bare date, 2027-11-26)."""
import json
from datetime import datetime, timezone
from pathlib import Path
from zoneinfo import ZoneInfo

from scrapers.base_parser import FetchResult
from scrapers.parsers.cta_alerts_v1 import CtaAlertsParser, local_time
from scrapers.runner import REGISTRY

RAW = (Path(__file__).parent / "fixtures" / "cta_alerts_2026-12-17.json").read_bytes()
NOW = datetime(2026, 12, 19, 12, 0, tzinfo=timezone.utc)
CHI = ZoneInfo("America/Chicago")


def recs():
    return {r["external_incident_id"]: r for r in CtaAlertsParser({"town_id": "chicago_il"}, {}).parse(FetchResult(raw=RAW), now=NOW)}


def test_registered_and_enabled_for_chicago():
    assert REGISTRY["cta_alerts"] == "scrapers.parsers.cta_alerts_v1:CtaAlertsParser"
    cfg = json.loads(Path("configs/chicago_il.json").read_text(encoding="utf-8"))
    assert cfg["data_sources"]["transit_alerts"]["type"] == "cta_alerts"


def test_bus_stop_change_tbd_has_no_end_and_bus_labels():
    r = recs()["cta:93306"]
    assert r["incident_type"] == "transit_alert" and r["source"] == "cta_alerts"
    assert r["title"] == "Temporary Bus Stop Change"
    assert r["road"] == "#22 Clark; #24 Wentworth"
    assert r["ends_at"] is None
    assert r["starts_at"].astimezone(CHI).strftime("%Y-%m-%d %H:%M") == "2022-07-11 09:00"
    assert r["last_seen_at"] == NOW


def test_elevator_alert_is_a_station_and_rail_line():
    r = recs()["cta:118935"]
    kinds = [s["kind"] for s in r["raw_data"]["services"]]
    assert kinds == ["station", "rail"] and r["road"] == "Argyle; Red Line"


def test_bare_date_end_means_through_that_day():
    r = recs()["cta:110419"]
    assert r["ends_at"].astimezone(CHI).strftime("%Y-%m-%d %H:%M:%S") == "2027-11-26 23:59:59"


def test_full_description_never_stored():
    for r in recs().values():
        assert "FullDescription" not in json.dumps(r["raw_data"]) and "<p>" not in json.dumps(r["raw_data"])


def test_local_time_floating_is_chicago():
    assert local_time("2026-12-31").astimezone(timezone.utc).isoformat() == "2026-12-31T06:00:00+00:00"
    assert local_time("") is None and local_time("garbage") is None
