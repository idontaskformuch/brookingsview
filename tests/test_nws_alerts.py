"""The NWS alert reader goes through the fetch guard (owner 23 Dec 2026, QA scrape.nws-through-guard). The answer is api.weather.gov's
real one for ILZ104 on 23 Dec 06:00Z (no active alert)."""
import json
from pathlib import Path

import pytest

from scrapers import polite_fetch as pf
from scrapers.parsers import nws_alerts
from tests.test_polite_fetch import FakeSession, urls

ROOT = Path(__file__).resolve().parent.parent
URL = "https://api.weather.gov/alerts/active?zone=ILZ104%2CILZ014%2CILC031"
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


# --- zones and county, and whose alert it is (owner 23 Dec 2026, QA scrape.nws-asks-county) -------------------------------------------

STORED = json.loads((ROOT / "tests" / "fixtures" / "nws_county_alerts_2026-08.json").read_text(encoding="utf-8"))["alerts"]
US_TOWNS = [p.stem for p in sorted((ROOT / "configs").glob("*.json"))
            if json.loads(p.read_text(encoding="utf-8"))["data_sources"].get("weather_alerts", {}).get("provider") == "nws"]


def source(town):
    cfg = json.loads((ROOT / "configs" / f"{town}.json").read_text(encoding="utf-8"))
    return cfg, cfg["data_sources"]["weather_alerts"]


def parsed(town, features):
    raw = json.dumps({"features": features}).encode()
    return nws_alerts.NwsAlertsParser(*source(town)).parse(nws_alerts.FetchResult(raw=raw, content_type="", url="", http_code=200))


def of(town, kind):
    return [a["feature"] for a in STORED if a["town"] == town and a["kind"] == kind]


def test_every_us_town_asks_for_its_zones_and_its_county():
    assert US_TOWNS == ["brookings_sd", "broomfield_co", "chicago_il", "moreno_valley_ca"]
    for town in US_TOWNS:
        _, src = source(town)
        zones, counties = src["area"].split(","), src["counties"].split(",")
        assert all(z[2] == "Z" for z in zones) and all(c[2] == "C" and c[:2] == zones[0][:2] for c in counties), town


@pytest.mark.parametrize("missing", ["area", "counties"])
def test_half_a_query_is_refused(missing):
    cfg, src = source("chicago_il")
    with pytest.raises(ValueError):
        nws_alerts.NwsAlertsParser(cfg, {k: v for k, v in src.items() if k != missing}).fetch()


def test_the_17_out_of_town_moreno_alerts_stay_hidden():
    alerts = of("moreno_valley_ca", "county-only")
    assert len(alerts) == 17 and parsed("moreno_valley_ca", alerts) == []


def test_county_alerts_over_the_town_are_kept():
    got = [(r["title"], r["starts_at"][:10]) for r in parsed("brookings_sd", of("brookings_sd", "county-only"))]
    assert got == [("Severe Thunderstorm Watch", "2026-07-25")] * 2 + [("Severe Thunderstorm Warning", "2026-08-07"), ("Severe Thunderstorm Watch", "2026-08-09")]
    assert len(parsed("broomfield_co", of("broomfield_co", "county-only"))) == 2


def test_another_zone_of_the_county_is_not_the_town():
    assert len(parsed("moreno_valley_ca", of("moreno_valley_ca", "our-zone"))) == 3
    assert parsed("moreno_valley_ca", of("moreno_valley_ca", "other-zone")) == []


@pytest.mark.parametrize("geometry", [None, {}, {"type": "Point", "coordinates": [1, 2]}, {"type": "Polygon", "coordinates": []},
                                      {"type": "Polygon", "coordinates": [[["x", "y"], [1, 2], [3, 4], [1, 2]]]}])
def test_no_readable_mapped_area_is_shown(geometry):
    """A real hidden alert with only its geometry changed."""
    assert len(parsed("moreno_valley_ca", [{**of("moreno_valley_ca", "county-only")[0], "geometry": geometry}])) == 1


def test_an_alert_returned_twice_is_one_record():
    a = of("brookings_sd", "county-only")[2]
    assert len(parsed("brookings_sd", [a, a])) == 1
