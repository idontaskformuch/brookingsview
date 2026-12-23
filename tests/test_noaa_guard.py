"""The NWS forecast reader goes through the fetch guard (owner 23 Dec 2026, QA scrape.nws-forecast-through-guard), and every US town has
the same forecast setup (QA build.us-weather-same-setup). URLs and the first period are the real ones for Chicago, 23 Dec 2026 11:10Z."""
import json
import re
from pathlib import Path

import pytest

from scrapers import polite_fetch as pf
from scrapers.parsers import noaa
from tests.test_polite_fetch import FakeSession, urls

ROOT = Path(__file__).resolve().parent.parent
API = "https://api.weather.gov"
GRID = f"{API}/gridpoints/LOT/74,71"
POINTS = json.dumps({"properties": {"forecast": f"{GRID}/forecast", "forecastHourly": f"{GRID}/forecast/hourly", "forecastGridData": GRID}})
PERIODS = json.dumps({"properties": {"periods": [
    {"name": "Wednesday", "startTime": "2026-12-23T06:00:00-06:00", "temperature": 58, "temperatureUnit": "F", "shortForecast": "Rain Showers",
     "windSpeed": "15 to 20 mph", "isDaytime": True, "probabilityOfPrecipitation": {"unitCode": "wmoUnit:percent", "value": 91}}]}})
ROUTES = {f"{API}/points/41.8372,-87.686": (200, POINTS), f"{GRID}/forecast": (200, PERIODS), f"{GRID}/forecast/hourly": (200, PERIODS),
          GRID: (200, json.dumps({"properties": {"windGust": {"values": []}}}))}
US_TOWNS = [p.stem for p in sorted((ROOT / "configs").glob("*.json"))
            if json.loads(p.read_text(encoding="utf-8"))["data_sources"].get("weather_alerts", {}).get("provider") == "nws"]


def reader(monkeypatch, **changed):
    cfg = json.loads((ROOT / "configs" / "chicago_il.json").read_text(encoding="utf-8"))
    sess, ledger = FakeSession({**ROUTES, **changed.get("routes", {})}), pf.MemoryLedger()
    monkeypatch.delenv("USER_AGENT", raising=False)
    monkeypatch.setattr(noaa, "PoliteFetcher",
                        lambda purpose, town, ua=None: pf.PoliteFetcher(purpose, town, ua=ua, session=sess, ledger=ledger, cache_dir=None, sleep=lambda s: None))
    return noaa.NoaaParser(cfg, cfg["data_sources"]["weather"]), sess, ledger


def test_four_logged_requests_with_our_user_agent_and_no_robots_read(monkeypatch):
    p, sess, ledger = reader(monkeypatch)
    payload = p.parse(p.fetch())[0]["payload"]
    assert payload["periods"][0]["temp"] == 58 and payload["periods"][0]["pop"] == 91 and len(payload["hourly"]) == 1
    assert urls(sess) == list(ROUTES) and {ua for _, ua in sess.calls} == {"ViewMediaBot (+https://thechicagoview.com/contact)"}
    assert len(ledger.entries()) == 4 and all("services-web-api" in e["note"] for e in ledger.entries())


def test_without_a_forecast_the_run_fails_and_stores_nothing(monkeypatch):
    p, _, _ = reader(monkeypatch, routes={f"{GRID}/forecast": (500, "")})
    with pytest.raises(RuntimeError):
        p.fetch()


def test_missing_gridpoints_leave_the_forecast_as_it_is(monkeypatch):
    p, _, _ = reader(monkeypatch, routes={GRID: (500, "")})
    assert p.parse(p.fetch())[0]["payload"]["periods"][0]["short"] == "Rain Showers"


def test_the_reader_has_no_other_way_out():
    src = (ROOT / "scrapers" / "parsers" / "noaa.py").read_text(encoding="utf-8")
    assert "import requests" not in src and "requests.get" not in src


def test_every_us_town_has_the_same_forecast_setup():
    worker = (ROOT / "cron-dispatcher" / "src" / "weather" / "towns.ts").read_text(encoding="utf-8")
    assert "chicago_il" in US_TOWNS and len(US_TOWNS) == 4
    for town in US_TOWNS:
        cfg = json.loads((ROOT / "configs" / f"{town}.json").read_text(encoding="utf-8"))
        w, at = cfg["data_sources"]["weather"], cfg["coordinates"]
        assert (w["enabled"], w["provider"], w["lat"], w["lon"]) == (True, "noaa", at["lat"], at["lon"]), town
        assert re.search(rf"townId: '{town}', kind: 'nws', lat: {at['lat']}, lon: {at['lon']}", worker), town
