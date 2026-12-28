"""County meetings from a CivicPlus Agenda Center (brookingscountysd.gov/AgendaCenter).

One request for the Agenda Center's own search page (every committee, DAYS_BACK .. DAYS_FORWARD), then one per meeting for the agenda's text.
Everything goes through PoliteFetcher: our own User-Agent, robots.txt with its Crawl-delay (10 s), and a 403 or a challenge is a no
(CLAUDE.md rule 13): the run fails, or the agendas after it are left out.

Until 28 Dec 2026 the open source library civic-scraper read the page. It sent a browser's User-Agent, and it took the date from the
title link's `name`. On 7 Dec the county's page had changed that to the bare number ("1312", before "_12292026-1312") and every run
failed with "'NoneType' object has no attribute 'groups'". The date and number still stand in the row's h3 id, "_12292026-1312".

Each row (tr.catAgendaRow) holds its links: the agenda as HTML, as PDF and as a packet, and the minutes when they are out. raw_data keeps
them as `assets` with the ids the library made ("civicplus_www_12292026-1312"), so a meeting stored before the change keeps its content_hash.
The agenda's text goes in raw_data.agenda_text for the extractive summary.
"""
from __future__ import annotations

import json
import re
from datetime import date, datetime, timedelta
from io import BytesIO
from urllib.parse import urljoin, urlparse

from bs4 import BeautifulSoup

from db.db import content_hash
from scrapers.base_parser import BaseParser, FetchResult
from scrapers.polite_fetch import PoliteFetcher, Refused, source_body
from scrapers.user_agent import user_agent

DAYS_BACK = 14
DAYS_FORWARD = 45
MAX_AGENDA_TEXT_CHARS = 20_000
MAX_AGENDA_BYTES = 8_000_000

_ROW_ID = re.compile(r"^_(\d{2})(\d{2})(\d{4})-(\d+)$")
_ASSET_TYPES = {"agenda", "minutes"}


def parse_listing(html: str, base_url: str) -> list[dict]:
    """The links of every meeting on an Agenda Center page, one dict per link, in the page's order. A row whose id has no date raises: a
    changed page is an error, not an empty calendar."""
    subdomain = urlparse(base_url).netloc.split(".")[0]
    out: list[dict] = []
    for div in BeautifulSoup(html, "html.parser").find_all("div", id=re.compile(r"^cat\d+$")):
        heading = div.find(["h2", "h3"])
        for span in heading.find_all("span") if heading else []:
            span.extract()  # the arrow that opens the list
        for row in div.find_all("tr", class_="catAgendaRow"):
            h3 = row.find("h3", id=True)
            m = _ROW_ID.match(h3["id"]) if h3 else None
            if m is None or heading is None:
                raise ValueError(f"Agenda Center row {row.get('id')!r}: no date in the id of its heading ({h3['id'] if h3 else None!r})")
            when = datetime(int(m.group(3)), int(m.group(1)), int(m.group(2)))
            seen: set[str] = set()
            for a in row.find_all("a", href=True):
                path = a["href"]
                if not path.startswith("/AgendaCenter/ViewFile/") or path in seen:
                    continue
                seen.add(path)
                kind = "agenda_packet" if path.endswith("packet=true") else path.split("/")[3].lower()
                if kind != "agenda_packet" and kind not in _ASSET_TYPES:
                    continue
                out.append({"url": urljoin(base_url, path), "asset_name": " ".join(row.p.get_text(" ", strip=True).split()) if row.p else None,
                            "committee_name": " ".join(heading.get_text(" ", strip=True).split()), "asset_type": kind, "meeting_date": when,
                            "meeting_id": f"civicplus_{subdomain}_{h3['id'].lstrip('_')}"})
    return out


class CivicEngageParser(BaseParser):
    table = "meetings"
    platform = "civicengage"

    def _fetcher(self) -> PoliteFetcher:
        return PoliteFetcher("source", self.town_id, ua=user_agent(self.town_id))

    def fetch(self) -> FetchResult:
        url = self.source_cfg.get("url")
        if not url:
            raise ValueError("civicengage_agenda_center.url saknas i config (Stage 0)")
        today = date.today()
        fetcher = self._fetcher()
        got = fetcher.get(url.rstrip("/") + "/Search/", params={
            "term": "", "CIDs": "all", "startDate": (today - timedelta(days=DAYS_BACK)).strftime("%m/%d/%Y"),
            "endDate": (today + timedelta(days=DAYS_FORWARD)).strftime("%m/%d/%Y"), "dateRange": "", "dateSelector": ""})
        assets = parse_listing(source_body(got, "Agenda Center").decode("utf-8", errors="replace"), url)

        # the first agenda link of each meeting: the HTML view when the county has one, else the PDF
        texts: dict[str, str] = {}
        failed, last_error = 0, None
        agendas = {a["meeting_id"]: a["url"] for a in reversed(assets) if a["asset_type"] == "agenda"}
        tried = 0
        for meeting_id, agenda_url in agendas.items():
            tried += 1
            doc = fetcher.get(agenda_url, max_bytes=MAX_AGENDA_BYTES)
            if isinstance(doc, Refused) or doc.status != 200 or doc.cut:
                failed += 1
                last_error = f"{meeting_id}: {doc.reason if isinstance(doc, Refused) else 'too large' if doc.cut else f'HTTP {doc.status}'}"
                if isinstance(doc, Refused) and doc.link_only:
                    break  # a 403/challenge: no further request to the host
                continue
            text = _extract_pdf_bytes_text(doc.body) if doc.body[:5] == b"%PDF-" else _extract_html_agenda_text(doc.text)
            if text:
                texts[meeting_id] = text[:MAX_AGENDA_TEXT_CHARS]
        self._found = {"assets": assets, "texts": texts}
        return FetchResult(raw=json.dumps(self._found, default=str).encode("utf-8"), content_type="application/json", url=url, http_code=got.status,
                           docs_attempted=tried, docs_failed=failed, docs_last_error=last_error)

    def parse(self, fetched: FetchResult) -> list[dict]:
        found = getattr(self, "_found", None) or json.loads(fetched.raw.decode("utf-8"))
        meetings: dict[tuple, dict] = {}
        for a in found["assets"]:
            key = (a["committee_name"], a["meeting_date"], a["meeting_id"])
            rec = meetings.setdefault(key, {"body": key[0], "meeting_date": key[1], "agenda_url": None, "minutes_url": None,
                                            "raw_data": {"assets": []}, "content_hash": content_hash("civicengage", *key)})
            rec["raw_data"]["assets"].append(a)
            if a["asset_type"] in _ASSET_TYPES and not rec[f"{a['asset_type']}_url"]:
                rec[f"{a['asset_type']}_url"] = a["url"]
            if a["meeting_id"] in found["texts"]:
                rec["raw_data"]["agenda_text"] = found["texts"][a["meeting_id"]]
        return list(meetings.values())


def _extract_html_agenda_text(html: str) -> str | None:
    try:
        from bs4 import BeautifulSoup
    except ImportError:
        return None
    try:
        soup = BeautifulSoup(html, "html.parser")
        container = soup.find(id="divItems") or soup.body or soup
        text = container.get_text("\n", strip=True)
        return text or None
    except Exception:  # noqa: BLE001
        return None


def _extract_pdf_bytes_text(raw: bytes) -> str | None:
    try:
        import pdfplumber
    except ImportError:
        return None
    try:
        text_parts = []
        with pdfplumber.open(BytesIO(raw)) as pdf:
            for page in pdf.pages[:15]:  # rimligt tak för en agenda
                t = page.extract_text()
                if t:
                    text_parts.append(t)
        return "\n".join(text_parts) if text_parts else None
    except Exception:  # noqa: BLE001 — trasig/skannad PDF utan textlager, inte kritiskt
        return None
