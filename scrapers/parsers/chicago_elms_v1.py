"""Chicago City Council and committee meetings from the City Clerk's eLMS API (Chicago C3, owner 19 Dec 2026; plan
.claude/specs/chicago-a9-plan.md "Owner tasks 19 Dec (seventh message)").

    GET https://api.chicityclerkelms.chicago.gov/meeting?filter=date gt <from> and date lt <to>&sort=date asc&top=100&skip=N

C0 (17 Dec): no robots.txt on either host (404) = allowed; 200 JSON. The clerk's own meetings page
(chicityclerkelms.chicago.gov/Meetings/, read 19 Dec, evidence .claude/evidence/chicago-c3-meetings/) uses the same endpoint with the
same `filter` syntax and links each meeting to /Meeting?meetingId=<meetingId>; that page answered 200 on 19 Dec. eLMS Terms of service
(read 19 Dec): no restriction on reading the public API beyond "not overburden"; one request per page, PoliteFetcher's gap.

LINK-ONLY (owner 19 Dec): we store when, which body, where and the status, and link the clerk's own meeting page. Agendas, attachments
(`files`), attendance, video and transcript links are NOT stored and never shown: raw_data keeps only the fields listed in KEEP.

`date` is a real UTC instant ("2026-12-29T16:00:00+00:00" = 10:00 CST; the clerk's own comment "Change of Times Only to 10:00 AM" on a
16:00Z row confirms it), so the source sets meetings_have_time.
Identity: meetingId (the source's own GUID), never content_hash alone (db.upsert_records identity_key)."""
from __future__ import annotations

import json
from datetime import datetime, timedelta, timezone

from db.db import content_hash
from scrapers.base_parser import BaseParser, FetchResult
from scrapers.polite_fetch import PoliteFetcher, source_body
from scrapers.user_agent import user_agent

API = "https://api.chicityclerkelms.chicago.gov/meeting"
MEETING_PAGE = "https://chicityclerkelms.chicago.gov/Meeting/?meetingId={id}"
DAYS_BACK = 14
DAYS_FORWARD = 90
PAGE_SIZE = 100
MAX_PAGES = 5  # 23 meetings in a 74-day window on 19 Dec; 500 would be a broken filter, not a busy council
# The only fields kept. Never: files, agenda, attendance, videoLink, transcriptLink (link-only, owner 19 Dec).
KEEP = ("meetingId", "bodyId", "body", "status", "location", "comment", "date", "lastPublicationDate")


def meeting_page_url(meeting_id: str) -> str:
    return MEETING_PAGE.format(id=meeting_id)


def parse_date(value: str | None) -> datetime | None:
    if not value:
        return None
    try:
        dt = datetime.fromisoformat(str(value).replace("Z", "+00:00"))
    except ValueError:
        return None
    return dt if dt.tzinfo else None  # a naive time would be a guess at the zone: dropped


def to_record(m: dict) -> dict | None:
    """One API meeting -> one meetings row, or None when it has no id, body or real instant."""
    mid, body, when = m.get("meetingId"), (m.get("body") or "").strip(), parse_date(m.get("date"))
    if not mid or not body or when is None:
        return None
    raw = {k: m.get(k) for k in KEEP if m.get(k) not in (None, "")}
    raw["body"] = body
    raw["meeting_url"] = meeting_page_url(mid)
    return {
        "body": body,
        "meeting_date": when,
        "agenda_url": None,
        "minutes_url": None,
        "raw_data": raw,
        "content_hash": content_hash("chicago_elms", mid),
    }


class ChicagoElmsParser(BaseParser):
    table = "meetings"
    platform = "chicago_elms"
    conflict_columns = ("town_id", "content_hash")
    # status (Scheduled -> Cancelled), time and place change on the same meeting
    update_columns = ["body", "meeting_date", "raw_data", "snapshot_id"]
    identity_key = "meetingId"

    def _fetcher(self) -> PoliteFetcher:
        import requests  # only the session object; every request goes through PoliteFetcher
        session = requests.Session()
        session.headers["Accept"] = "application/json"
        return PoliteFetcher("source", self.town_id, session=session, ua=user_agent(self.town_id))

    def fetch(self, now: datetime | None = None) -> FetchResult:
        now = now or datetime.now(timezone.utc)
        start = (now - timedelta(days=DAYS_BACK)).strftime("%Y-%m-%dT00:00:00Z")
        end = (now + timedelta(days=DAYS_FORWARD)).strftime("%Y-%m-%dT00:00:00Z")
        fetcher = self._fetcher()
        rows: list[dict] = []
        url = API
        for page in range(MAX_PAGES):
            params = {"filter": f"date gt {start} and date lt {end}", "sort": "date asc", "top": str(PAGE_SIZE), "skip": str(page * PAGE_SIZE)}
            got = fetcher.get(API, params=params)
            if page == 0:
                url = getattr(got, "url", API)
            doc = json.loads(source_body(got, "chicago eLMS meetings"))  # Refused (403/challenge) or non-200: the run fails, logged
            data = doc.get("data") or []
            rows.extend(data)
            count = int((doc.get("meta") or {}).get("count") or 0)
            if len(rows) >= count or not data:
                break
        else:
            raise RuntimeError(f"chicago eLMS meetings: more than {MAX_PAGES * PAGE_SIZE} meetings in the window; filter broken?")
        # The saved snapshot holds the kept fields only: no attachment list, agenda or video link is stored anywhere.
        rows = [{k: m.get(k) for k in KEEP} for m in rows]
        self._rows = rows
        return FetchResult(raw=json.dumps(rows).encode("utf-8"), content_type="application/json", url=url, http_code=200)

    def parse(self, fetched: FetchResult) -> list[dict]:
        rows = getattr(self, "_rows", None)
        if rows is None:
            rows = json.loads(fetched.raw.decode("utf-8"))
        return [r for r in (to_record(m) for m in rows) if r is not None]
