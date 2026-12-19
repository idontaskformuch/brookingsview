"""scrapers/parsers/chicago_elms_v1.py (Chicago C3, owner 19 Dec 2026): City Clerk eLMS meetings, LINK-ONLY.
Rows: tests/fixtures/chicago_elms_meetings_2026-12-19.json, two real rows of the 19 Dec API read (evidence
.claude/evidence/chicago-c3-meetings/elms-api-window.json): City Council 29 Dec 2026 (scheduled) and 9 Dec 2026 (cancelled)."""
import json
from pathlib import Path
from zoneinfo import ZoneInfo

from scrapers.base_parser import FetchResult
from scrapers.parsers.chicago_elms_v1 import KEEP, ChicagoElmsParser, meeting_page_url, to_record
from scrapers.runner import REGISTRY

ROWS = json.loads((Path(__file__).parent / "fixtures" / "chicago_elms_meetings_2026-12-19.json").read_text(encoding="utf-8"))
COUNCIL_29 = next(r for r in ROWS if r["meetingId"] == "9C1F24CE-7DF9-F111-A2CE-001DD800DBB0")
CANCELLED_9 = next(r for r in ROWS if r["meetingId"] == "93D04C47-98C8-F111-AAAE-001DD803847B")


def test_registered_and_config_uses_it():
    assert REGISTRY["chicago_elms"] == "scrapers.parsers.chicago_elms_v1:ChicagoElmsParser"
    cfg = json.loads(Path("configs/chicago_il.json").read_text(encoding="utf-8"))
    cm = cfg["data_sources"]["city_meetings"]
    assert cm["type"] == "chicago_elms" and cm["meetings_have_time"] is True


def test_council_row_is_the_real_instant_and_links_the_clerk_page():
    rec = to_record(COUNCIL_29)
    assert rec["body"] == "City Council"
    # 16:00Z = 10:00 AM Central, the clerk's own time for the 29 Dec meeting
    assert rec["meeting_date"].astimezone(ZoneInfo("America/Chicago")).strftime("%Y-%m-%d %I:%M %p") == "2026-12-29 10:00 AM"
    assert rec["raw_data"]["meeting_url"] == "https://chicityclerkelms.chicago.gov/Meeting/?meetingId=9C1F24CE-7DF9-F111-A2CE-001DD800DBB0"
    assert rec["raw_data"]["location"].startswith("City Council Chamber, 2nd Floor, City Hall, 121 North LaSalle Street")


def test_link_only_no_agenda_files_or_video_stored():
    for row in ROWS:
        rec = to_record(row)
        assert rec["agenda_url"] is None and rec["minutes_url"] is None
        assert set(rec["raw_data"]) <= set(KEEP) | {"meeting_url"}
        for banned in ("files", "agenda", "attendance", "videoLink", "transcriptLink"):
            assert banned not in rec["raw_data"]
        assert "blob.core" not in json.dumps(rec["raw_data"])  # the attachment PDFs


def test_cancelled_status_is_kept_for_the_site():
    assert to_record(CANCELLED_9)["raw_data"]["status"] == "Cancelled"


def test_identity_is_the_source_id():
    assert ChicagoElmsParser.identity_key == "meetingId"
    assert to_record(COUNCIL_29)["content_hash"] == to_record(dict(COUNCIL_29, status="Cancelled"))["content_hash"]


def test_row_without_instant_is_dropped():
    # the real 29 Dec row with only its date changed to a naive time (no zone = a guess)
    assert to_record(dict(COUNCIL_29, date="2026-12-29T10:00:00")) is None


def test_parse_uses_trimmed_snapshot():
    p = ChicagoElmsParser({"town_id": "chicago_il"}, {})
    trimmed = [{k: r.get(k) for k in KEEP} for r in ROWS]
    recs = p.parse(FetchResult(raw=json.dumps(trimmed).encode()))
    assert [r["raw_data"]["meetingId"] for r in recs] == [r["meetingId"] for r in ROWS]


def test_meeting_page_url_shape():
    assert meeting_page_url("X") == "https://chicityclerkelms.chicago.gov/Meeting/?meetingId=X"
