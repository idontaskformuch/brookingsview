"""CTA service alerts (Chicago C3, owner 19 Dec 2026; plan .claude/specs/chicago-a9-plan.md "Owner tasks 19 Dec (seventh message)").

    GET https://www.transitchicago.com/api/1.0/alerts.aspx?outputType=JSON

C0 (17 Dec, evidence .claude/evidence/chicago-c0/cta-alerts.json + cta-terms.html): robots.txt allows it, no key, 200 JSON. CTA Developer
License Agreement: data may be displayed and cached "for the sole purpose of assisting mass transportation riders", with reasonable
efforts to keep it up to date; a credit line is optional ("Data provided by CTA"); we must not express or imply any affiliation,
sponsorship or endorsement, and never use CTA's brand assets (logos, route colours are not used as branding either).

Stored in traffic_incidents (no migration; Chicago has no road source): incident_type 'transit_alert', source 'cta_alerts',
external_incident_id 'cta:<AlertId>'. Each read stamps last_seen_at, so the page lists exactly what the latest read listed (as /traffic/
does). Only the short description is kept: FullDescription (CTA's long HTML) is not stored or shown; every alert links CTA's own page.
EventStart/EventEnd are floating Chicago local times; a date-only EventEnd means "through that day"."""
from __future__ import annotations

import json
from datetime import datetime, time, timezone
from zoneinfo import ZoneInfo

from db.db import content_hash
from scrapers.base_parser import BaseParser, FetchResult
from scrapers.polite_fetch import PoliteFetcher, source_body
from scrapers.user_agent import user_agent

API = "https://www.transitchicago.com/api/1.0/alerts.aspx"
TZ = ZoneInfo("America/Chicago")
SERVICE_KINDS = {"B": "bus", "R": "rail", "T": "station", "X": "system"}


def _cdata(v) -> str | None:
    if isinstance(v, dict):
        v = v.get("#cdata-section")
    v = (v or "").strip() if isinstance(v, str) else None
    return v or None


def local_time(value: str | None, end_of_day: bool = False) -> datetime | None:
    """A floating CTA time ("2025-10-06T09:00:00" or "2026-12-31") as an aware Chicago instant; a bare date is the start of the
    day, or its last second for an end."""
    if not value:
        return None
    s = str(value).strip()
    try:
        if "T" in s:
            dt = datetime.fromisoformat(s)
            return dt.replace(tzinfo=TZ) if dt.tzinfo is None else dt
        d = datetime.fromisoformat(s).date()
    except ValueError:
        return None
    return datetime.combine(d, time(23, 59, 59) if end_of_day else time(0, 0), tzinfo=TZ)


def services(alert: dict) -> list[dict]:
    raw = (alert.get("ImpactedService") or {}).get("Service") or []
    raw = raw if isinstance(raw, list) else [raw]
    out = []
    for s in raw:
        if not isinstance(s, dict):
            continue
        out.append({
            "kind": SERVICE_KINDS.get(str(s.get("ServiceType") or ""), "other"),
            "id": (s.get("ServiceId") or "").strip() or None,
            "name": (s.get("ServiceName") or "").strip() or None,
            "url": _cdata(s.get("ServiceURL")),
        })
    return out


def service_label(s: dict) -> str:
    """'#22 Clark' for a bus route, the name for a train line or station."""
    if s["kind"] == "bus" and s["id"]:
        return f"#{s['id']} {s['name']}" if s["name"] else f"#{s['id']}"
    return s["name"] or s["id"] or ""


def to_record(alert: dict, seen_at: datetime) -> dict | None:
    aid = str(alert.get("AlertId") or "").strip()
    headline = (alert.get("Headline") or "").strip()
    if not aid or not headline:
        return None
    svc = services(alert)
    tbd = str(alert.get("TBD") or "0") == "1"
    raw = {
        "alert_id": aid,
        "headline": headline,
        "short": (alert.get("ShortDescription") or "").strip() or None,
        "impact": (alert.get("Impact") or "").strip() or None,
        "severity_css": (alert.get("SeverityCSS") or "").strip() or None,
        "severity_score": alert.get("SeverityScore"),
        "major": str(alert.get("MajorAlert") or "0") == "1",
        "event_start": alert.get("EventStart"),
        "event_end": alert.get("EventEnd"),
        "tbd": tbd,
        "url": _cdata(alert.get("AlertURL")),
        "services": svc,
    }
    road = "; ".join(x for x in (service_label(s) for s in svc) if x) or None
    return {
        "incident_type": "transit_alert",
        "title": headline,
        "description": raw["short"],
        "road": road,
        "severity": "major" if raw["major"] else (raw["severity_css"] or "planned"),
        "lat": None,
        "lon": None,
        "starts_at": local_time(alert.get("EventStart")),
        "ends_at": None if tbd else local_time(alert.get("EventEnd"), end_of_day=True),
        "last_seen_at": seen_at,
        "source": "cta_alerts",
        "external_incident_id": f"cta:{aid}",
        "raw_data": raw,
        "content_hash": content_hash("cta_alerts", aid, headline, raw["short"], alert.get("EventStart"), alert.get("EventEnd"), road),
    }


class CtaAlertsParser(BaseParser):
    table = "traffic_incidents"
    platform = "cta_alerts"
    conflict_columns = ("town_id", "external_incident_id")
    update_columns = ["title", "description", "road", "severity", "starts_at", "ends_at", "last_seen_at", "raw_data", "content_hash", "snapshot_id"]

    def fetch(self) -> FetchResult:
        fetcher = PoliteFetcher("source", self.town_id, ua=user_agent(self.town_id))
        got = fetcher.get(API, params={"outputType": "JSON"})
        body = source_body(got, "CTA alerts")
        doc = json.loads(body)
        root = doc.get("CTAAlerts") or {}
        if str(root.get("ErrorCode") or "0") != "0":
            raise RuntimeError(f"CTA alerts: ErrorCode {root.get('ErrorCode')} {root.get('ErrorMessage')}")
        return FetchResult(raw=body, content_type="application/json", url=got.url, http_code=got.status)

    def parse(self, fetched: FetchResult, now: datetime | None = None) -> list[dict]:
        root = json.loads(fetched.raw.decode("utf-8")).get("CTAAlerts") or {}
        alerts = root.get("Alert") or []
        alerts = alerts if isinstance(alerts, list) else [alerts]
        seen = now or datetime.now(timezone.utc)
        return [r for r in (to_record(a, seen) for a in alerts if isinstance(a, dict)) if r is not None]
