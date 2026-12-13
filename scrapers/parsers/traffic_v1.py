"""Trafikincidenter/vägavstängningar per ort.

MORENO VALLEY -- CALTRANS QUICKMAP (verifierat 2026-08-10):
quickmap.dot.ca.gov är Caltrans egen, publika trafikkarta. Till skillnad
från vad ett tidigt utkast antog ("IE511/Caltrans kräver en gratis
utvecklarnyckel") visade research att den bakomliggande datan är HELT ÖPPEN,
ingen nyckel, ingen inloggning:
  - https://quickmap.dot.ca.gov/data/lcs2way.kml   (vägarbeten/avstängningar,
    hela delstaten, uppdateras var 5:e minut enligt Caltrans egen
    dokumentation)
  - https://quickmap.dot.ca.gov/data/chp-only.kml  (CHP-incidenter --
    olyckor, faror -- hela delstaten)
200 OK med sajtens vanliga User-Agent, /robots.txt returnerar bara SPA:ns
egen index.html (inget robots.txt deklarerat -- samma "inget uttryckligt
förbud" som MLB Stats API/Thrillshare). Båda filerna är delstatstäckande,
så parsern filtrerar geografiskt till en boundingbox runt orten (se
_within_bbox) -- annars skulle varje körning dra in hundratals incidenter
från hela Kalifornien.

BROOKINGS -- SD511: INGEN öppen källa hittad denna session. SD511.org har
ingen publik developer/API-sida (till skillnad från flera andra staters
511-tjänster som körs på ibi511.com-plattformen, t.ex. 511GA, som HAR en
kontobaserad utvecklarnyckel-portal -- SD511 verkar inte köra på samma
plattform). South Dakota DOT:s egen ArcGIS-tjänst (sdgis.sd.gov) kunde inte
nås från den här miljön (anslutning vägrades/timeout) -- oklart om det är en
tillfällig nätverksbegränsning här eller en riktig blockering på källans
sida. enabled=false i configen tills detta är utrett -- se _notes.

Källorna har helt olika form (KML+CDATA-HTML vs. en framtida SD511-källa),
så dispatchen sker på source_cfg["source"] precis som school_alerts_v1.py.

DEDUP/UPPDATERING: en incident kan legitimt uppdateras (ny loggrad, ändrad
sluttid) för SAMMA post -- samma "mutable record"-resonemang som
regional_sports_v1.py. conflict_columns/update_columns styr
db.upsert_records() mot ON CONFLICT (town_id, external_incident_id) DO
UPDATE i stället för standardbeteendet DO NOTHING.
"""
from __future__ import annotations

import os
import re
import warnings
from datetime import datetime, timezone
from zoneinfo import ZoneInfo

from bs4 import BeautifulSoup, XMLParsedAsHTMLWarning

# Caltrans tidsstämplar (både "Expected to end at" och "Last updated") är
# lokal Kalifornien-tid, INTE UTC -- att bara stämpla siffrorna med
# timezone.utc (upptäckt vid liveverifiering: gav en artificiell ~7-9h
# förskjutning som fick FÄRSKA incidenter att se ut som redan för gamla för
# 3-timmarsfönstret i getActiveTrafficIncidents) skulle tyst räkna om
# klockan fel. DST-medveten korrekt konvertering via zoneinfo i stället.
_PACIFIC = ZoneInfo("America/Los_Angeles")

# Medvetet val (se moduldocstring vid _parse_kml): html.parser i stället för
# lxml/"xml" för att slippa en ny beroende. bs4 varnar annars vid VARJE
# körning om att KML:en "ser ut som XML" -- redan känt och avsiktligt.
warnings.filterwarnings("ignore", category=XMLParsedAsHTMLWarning)

from db.db import content_hash
from scrapers.base_parser import BaseParser, FetchResult
from scrapers.traffic_versions import TrafficVersionsMixin
from scrapers.polite_fetch import PoliteFetcher, source_body
from scrapers.user_agent import user_agent

# Källans egna sluttidsformat, t.ex. "6:01pm Aug 31, 2026"
_END_TIME_RE = re.compile(
    r"Expected to end at\s+(\d{1,2}:\d{2}[ap]m)\s+(\w+ \d{1,2}, \d{4})", re.IGNORECASE
)
_CLOSURE_ID_RE = re.compile(r"Closure ID:\s*([^,]+),\s*Log Number:\s*(\S+)")
_CHP_ID_RE = re.compile(r"CHP Incident\s+(\S+)")


# TrafficVersionsMixin (Phase 1A, owner 13 Dec 2026): road_key on every row, a version row per changed incident (migration 083).
class TrafficParser(TrafficVersionsMixin, BaseParser):
    table = "traffic_incidents"
    platform = "traffic"
    # Se moduldocstring: en incident uppdateras (loggrad/sluttid) för SAMMA
    # post i stället för att vara oföränderlig källdata som möten/event.
    conflict_columns = ("town_id", "external_incident_id")
    update_columns = ["description", "road", "road_key", "severity", "ends_at", "last_seen_at", "raw_data", "content_hash"]

    def _headers(self) -> dict:
        return {"User-Agent": user_agent(self.town_id)}

    def fetch(self) -> FetchResult:
        source = self.source_cfg.get("source", "")
        if source == "caltrans_quickmap":
            return self._fetch_caltrans()
        raise ValueError(f"okänd traffic source: {source!r}")

    def _fetch_caltrans(self) -> FetchResult:
        urls = self.source_cfg["urls"]  # {"lane_closures": "...", "chp_incidents": "..."}
        payloads = {}
        # Every request through scrapers/polite_fetch.py (owner 2026-11-19): robots.txt, fetch log, one UA, the 1.5 MB cap -- a feed
        # that reaches the cap fails the run (source_body), it is never parsed cut. lcs2way.kml + chp-only.kml together were 1.30 MB
        # at most in the 14 days to 19 Nov 2026 (watch point in the spec).
        fetcher = PoliteFetcher("source", self.town_id, ua=self._headers()["User-Agent"])
        for kind, url in urls.items():
            payloads[kind] = source_body(fetcher.get(url), f"traffic {kind}").decode("utf-8", errors="replace")
        self._payloads = payloads
        # sparas som en enda snapshot -- kombinerad text räcker för proveniens
        raw = "\n".join(payloads.values()).encode("utf-8")
        return FetchResult(raw=raw, content_type="application/vnd.google-earth.kml+xml",
                           url=next(iter(urls.values())), http_code=200)

    def parse(self, fetched: FetchResult) -> list[dict]:
        source = self.source_cfg.get("source", "")
        if source == "caltrans_quickmap":
            return self.with_road_keys(self._parse_caltrans())
        raise ValueError(f"okänd traffic source: {source!r}")

    def _bbox(self) -> tuple[float, float, float, float]:
        """(min_lat, max_lat, min_lon, max_lon). Boundingbox runt orten --
        Caltrans-feeden är delstatstäckande, så det här är den enda
        filtreringen mellan "hela Kalifornien" och "relevant för orten".
        Generöst tilltagen (~±0.15-0.2 grader, ett par mil) för att fånga
        närliggande motorvägssträckor (SR-60, I-215) som passerar precis
        utanför stadsgränsen men fortfarande är pendlingsrelevanta."""
        bbox = self.source_cfg.get("bbox")
        if bbox:
            return tuple(bbox)
        lat, lon = self.cfg["coordinates"]["lat"], self.cfg["coordinates"]["lon"]
        return (lat - 0.15, lat + 0.15, lon - 0.20, lon + 0.20)

    def _within_bbox(self, lat: float, lon: float) -> bool:
        min_lat, max_lat, min_lon, max_lon = self._bbox()
        return min_lat <= lat <= max_lat and min_lon <= lon <= max_lon

    def _parse_caltrans(self) -> list[dict]:
        rows: list[dict] = []
        payloads = getattr(self, "_payloads", None)
        if payloads is None:
            raise RuntimeError("_parse_caltrans anropad utan föregående fetch() i samma process")

        if "lane_closures" in payloads:
            rows += self._parse_kml(payloads["lane_closures"], "lane_closure")
        if "chp_incidents" in payloads:
            rows += _dedupe_fsp_companions(self._parse_kml(payloads["chp_incidents"], "chp_incident"))
        return rows

    def _parse_kml(self, kml_text: str, incident_type: str) -> list[dict]:
        # "html.parser" i stället för "xml" (lxml) -- KML:en har ingen
        # namnrymdsanvändning våra selektorer bryr sig om, och html.parser
        # är redan projektets standardparser (se county_alerts.py m.fl.),
        # så ingen ny beroende (lxml) behöver läggas till i requirements.txt.
        soup = BeautifulSoup(kml_text, "html.parser")
        rows = []
        # html.parser normaliserar alla tagg-namn till gemener (verifierat --
        # KML-attributen <Placemark>/<Point> matchar INTE med versal-namn).
        for placemark in soup.find_all("placemark"):
            desc_tag = placemark.find("description")
            point_tag = placemark.find("point")
            # Placemarks utan description är bara linjegeometri för att rita
            # ut en avstängd sträcka på kartan (se t.ex. "C1TA Log 10 path" i
            # moduldocstringens exempel) -- inte en egen incident.
            if not desc_tag or not point_tag:
                continue

            coords_tag = point_tag.find("coordinates")
            if not coords_tag or not coords_tag.text.strip():
                continue
            lon_s, lat_s, *_ = coords_tag.text.strip().split(",")
            lat, lon = float(lat_s), float(lon_s)
            if not self._within_bbox(lat, lon):
                continue

            desc_html = desc_tag.text
            body = BeautifulSoup(desc_html, "html.parser")
            title_el = body.select_one(".iw-title")
            text_els = body.select(".iw-text")
            title = title_el.get_text(" ", strip=True) if title_el else None
            description = " / ".join(t.get_text(" ", strip=True) for t in text_els) if text_els else None
            if not title:
                continue

            if incident_type == "lane_closure":
                m = _CLOSURE_ID_RE.search(desc_html)
                # Only the Closure ID is a stable identifier -- "Log
                # Number" turned out to be a revision/re-log counter that
                # increments every time Caltrans touches the SAME closure
                # record, including routine daily re-affirmation of a
                # still-ongoing multi-day closure (confirmed live,
                # 2026-09-10: one real recurring lane closure, "C38BA",
                # produced 27 separate DB rows over two weeks purely from
                # its Log Number incrementing daily -- see
                # NEEDS-HUMAN-REVIEW.md). Combining Closure ID with it
                # defeated the whole point of ON CONFLICT DO UPDATE. The
                # coordinates stay part of the key because a single
                # Closure ID can legitimately cover several distinct
                # physical points along one corridor (also confirmed
                # live -- "C38BA" alone spans 4 different lat/lon pairs).
                external_id = f"{m.group(1).strip()}-{lat}:{lon}" if m else None
            else:
                m = _CHP_ID_RE.search(desc_html)
                external_id = m.group(1).strip() if m else None
            if not external_id:
                # inget stabilt id att dedupa mot -- hoppa hellre över än
                # riskera en duplicerad rad varje körning.
                continue

            ends_at = None
            m = _END_TIME_RE.search(desc_html)
            if m:
                ends_at = _parse_caltrans_dt(f"{m.group(2)} {m.group(1)}", "%b %d, %Y %I:%M%p")

            # last_seen_at = NÄR VI SKRAPADE, inte källans egna "Last
            # updated"-fält. Semantiskt räcker det (frågan är "ser
            # scrapern fortfarande den här incidenten i det LIVE flödet",
            # inte exakt när Caltrans senast internt tidsstämplade posten),
            # och slipper därmed ett andra tillfälle att göra samma
            # tidszonsmiss som ends_at nästan gjorde.
            last_seen_at = datetime.now(timezone.utc)

            rows.append({
                "incident_type": incident_type,
                "title": title,
                "description": description,
                "road": _road_from_title(title),
                "severity": _classify_severity(incident_type, title, description),
                "lat": lat,
                "lon": lon,
                "starts_at": None,
                "ends_at": ends_at,
                "last_seen_at": last_seen_at,
                "source": "caltrans_quickmap",
                "external_incident_id": external_id,
                "raw_data": {"title": title, "description": description, "lat": lat, "lon": lon},
                "content_hash": content_hash("traffic", external_id, title, description, str(ends_at)),
            })
        return rows


def _dedupe_fsp_companions(rows: list[dict]) -> list[dict]:
    """Caltrans' CHP feed emits a SEPARATE placemark, at the identical
    coordinates, for a Freeway Service Patrol unit responding to an
    already-logged incident -- structurally a companion record for the
    same real-world incident, not a second one. Confirmed live,
    2026-09-10: "260902IN0210" and "260902INFSP0087" shared the exact
    same coordinates (34.045381, -117.310832) and overlapping description
    text/timestamps, but have entirely unrelated external id numbers
    (Caltrans assigns FSP its own separate log, not a suffix of the CHP
    incident number), so the (town_id, external_incident_id) dedup key
    can't catch this case at all -- it needs a location-based pass instead.

    Matches on EXACT (not rounded) coordinates deliberately -- unlike the
    lane-closure case, two independent real incidents landing on the
    identical float lat/lon down to 6 decimals is not a realistic
    coincidence, so this stays conservative (never merges two genuinely
    different incidents) at the cost of only catching companions that
    share Caltrans' own anchor point precisely.
    """
    by_point: dict[tuple[float, float], list[dict]] = {}
    for row in rows:
        by_point.setdefault((row["lat"], row["lon"]), []).append(row)

    deduped: list[dict] = []
    for point_rows in by_point.values():
        if len(point_rows) == 1:
            deduped.append(point_rows[0])
            continue
        primary = [r for r in point_rows if "FSP" not in r["external_incident_id"]]
        # Keep every non-FSP record at this point (a genuine second
        # incident at the same spot is vanishingly unlikely but not worth
        # silently dropping) plus, only if NONE of them is a primary
        # record, the first FSP one -- never lose the only data point.
        deduped.extend(primary if primary else point_rows[:1])
    return deduped


# FAS 2: "Route \d+" matchade nästan ingenting live -- riktiga Caltrans-
# titlar ser ut som "Northbound 215 Off Ramp Full Closure" eller
# "C74-R12 WB 91 FROM ADAMS TO VB 3/4 LNS CLOSED", aldrig "Route 60".
# Bredare mönster: riktning+ruttnummer, I-/SR-/US-prefix, eller ett namngivet
# gatunamn precis före "Ramp"/"Ave"/"Blvd"/"St". Ingen träff -> None (döljs i
# tabellen i stället för att visa "—", se husregel 4).
_DIRECTIONAL_ROUTE_RE = re.compile(
    r"\b((?:North|South|East|West)bound\s+\d+[A-Z]?)\b", re.IGNORECASE
)
_HIGHWAY_PREFIX_RE = re.compile(r"\b((?:I|SR|US)-\d+[A-Z]?)\b", re.IGNORECASE)
_ROUTE_WORD_RE = re.compile(r"\b(Route\s+\d+)\b", re.IGNORECASE)
_NAMED_STREET_RE = re.compile(
    r"\b([A-Z][a-zA-Z]+(?:\s[A-Z][a-zA-Z]+)?\s(?:Ave|Blvd|St|Rd|Dr|Ramp|Fwy|Hwy))\b"
)


def _road_from_title(title: str) -> str | None:
    for pattern in (_DIRECTIONAL_ROUTE_RE, _HIGHWAY_PREFIX_RE, _ROUTE_WORD_RE, _NAMED_STREET_RE):
        m = pattern.search(title)
        if m:
            return m.group(1)
    return None


# FAS 2: severity fanns som kolumn (se migration 011) men skrevs aldrig --
# alltid None. Caltrans/CHP ger ingen egen allvarlighetsgrad, så det här är
# regelbaserad klassificering på titel/beskrivning, i fallande allvar:
# closure > injury > incident > planned. Används för sortering + en
# statuschip i frontend (se lib/db.ts/traffic.astro).
_INJURY_KEYWORDS = ("INJ", "TC", "OVERTURNED", "FATAL", "AMBULANCE")
_CLOSURE_KEYWORDS = ("CLOSED", "CLOSURE", "FULL CLOSURE")
_PLANNED_KEYWORDS = ("SCHEDULED", "PLANNED", "UPCOMING")


def _classify_severity(incident_type: str, title: str, description: str | None) -> str:
    text = f"{title} {description or ''}".upper()
    if any(k in text for k in _CLOSURE_KEYWORDS):
        return "closure"
    if incident_type == "chp_incident" and any(k in text for k in _INJURY_KEYWORDS):
        return "injury"
    if any(k in text for k in _PLANNED_KEYWORDS):
        return "planned"
    return "incident"


def _parse_caltrans_dt(s: str, fmt: str) -> datetime | None:
    try:
        dt = datetime.strptime(s.strip(), fmt)
        # Lokalisera till Pacific INNAN konvertering till UTC -- se
        # _PACIFIC-kommentaren högst upp i filen för bakgrunden (en
        # liveverifiering fångade att bara stämpla siffrorna med
        # timezone.utc rakt av gav en felaktig ~7-9h förskjutning).
        return dt.replace(tzinfo=_PACIFIC).astimezone(timezone.utc)
    except ValueError:
        return None
