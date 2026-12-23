"""NWS aktiva vädervarningar för orten.

Dokumenterat, nyckelfritt: GET api.weather.gov/alerts/active?zone={zone}
OBS (Stage 0, 2026-07-17): api.weather.gov skiljer på query-parametrarna
`area` (delstatskod, t.ex. "SD") och `zone` (specifik zon-/county-kod, t.ex.
"SDC011") — `?area=SDC011` gav 400 Bad Request. Configens fält heter
weather_alerts.area av historiska skäl, men värdet (en zon-/county-kod) MÅSTE
skickas som `zone`-parametern till API:et.
Zone/county-koden (t.ex. SDC011 för Brookings County) MÅSTE verifieras i Stage 0
och sättas i configens weather_alerts.area.

Skriver till events-tabellen som en tidsbegränsad "alert"-post (source='nws_alert'),
så frontend kan visa en lugn, tydlig banner utan eget schema.
"""
from __future__ import annotations

import json

from db.db import content_hash
from scrapers.alert_area import concerns_town
from scrapers.base_parser import BaseParser, FetchResult
from scrapers.polite_fetch import PoliteFetcher, source_body
from scrapers.user_agent import user_agent

API = "https://api.weather.gov/alerts/active"


class NwsAlertsParser(BaseParser):
    table = "events"
    platform = "nws"

    def _codes(self) -> tuple[list[str], list[str]]:
        return tuple([c.strip() for c in str(self.source_cfg.get(k) or "").split(",") if c.strip()] for k in ("area", "counties"))

    def fetch(self) -> FetchResult:
        zones, counties = self._codes()
        # Both or nothing: zones alone never return a county-based warning (tornado, severe thunderstorm, flash flood; QA scrape.nws-asks-county).
        if not zones or not counties:
            raise ValueError("weather_alerts.area (NWS zones) and weather_alerts.counties (NWS county) are both needed in the config")
        # Through the guard (owner 2026-12-23): NWS's API terms stand in for robots.txt (polite_fetch API_TERMS). GeoJSON is the default.
        got = PoliteFetcher("source", self.town_id, ua=user_agent(self.town_id)).get(API, params={"zone": ",".join(zones + counties)})
        return FetchResult(raw=source_body(got, "NWS alerts"), content_type="application/geo+json", url=got.url, http_code=got.status)

    def parse(self, fetched: FetchResult) -> list[dict]:
        data = json.loads(fetched.raw.decode("utf-8"))
        zones, counties = self._codes()
        out, seen = [], set()
        for feat in data.get("features", []):
            p = feat.get("properties", {})
            # Each alert once, and only the town's own (scrapers/alert_area.py).
            key = p.get("id") or p.get("@id")
            if key in seen or not concerns_town(feat, self.town_id, zones, counties):
                continue
            seen.add(key)
            out.append({
                "title": p.get("event"),
                "starts_at": p.get("onset") or p.get("effective"),
                "ends_at": p.get("ends") or p.get("expires"),
                "venue": p.get("areaDesc"),
                "source": "nws_alert",
                "url": p.get("@id"),
                "raw_data": {
                    "severity": p.get("severity"),
                    "headline": p.get("headline"),
                    "description": p.get("description"),
                    "instruction": p.get("instruction"),
                },
                "content_hash": content_hash("nws", p.get("id") or p.get("@id")),
            })
        return out
