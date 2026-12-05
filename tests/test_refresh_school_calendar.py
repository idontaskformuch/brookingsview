"""scripts/refresh_school_calendar.py (owner 2026-12-05 p2b). Fixtures are the real responses read 2026-12-05 through PoliteFetcher:
the Thrillshare "District Calendar" section 256683 (Brookings School District 05-1) and the term part of sdstate.edu's academic
calendar (llm_excluded: parsed deterministically, never sent to a model)."""
import json
from pathlib import Path

import pytest

from scripts import refresh_school_calendar as rsc

FIX = Path(__file__).parent / "fixtures" / "school_calendar"
API = json.loads((FIX / "thrillshare_256683_2026-12-05.json").read_text(encoding="utf-8"))
SDSU = (FIX / "sdstate_academic_calendar_2026-12-05.html").read_text(encoding="utf-8")


def test_district_rows_and_kinds():
    rows = rsc.parse_thrillshare(API)
    assert len(rows) == 15
    by_id = {r["id"]: r for r in rows}
    # 39356468 "No School - Winter Break": all day, inclusive end (the district shows "DEC 23 - JAN 4")
    assert by_id[39356468] == {"id": 39356468, "title": "No School - Winter Break", "kind": "no_school",
                               "start": "2026-12-23", "end": "2027-01-04", "allDay": True}
    # 39356474 MLK: start_at = end_at, one day
    assert (by_id[39356474]["start"], by_id[39356474]["end"]) == ("2027-01-18", "2027-01-18")
    # part of the district: the title says so, kept as the district wrote it
    assert by_id[39356515]["title"] == "No School (ECE-5th Grade) - Comp. Day for Evening Conferences" and by_id[39356515]["kind"] == "no_school"
    assert by_id[39356460] == {"id": 39356460, "title": "End of 2nd Quarter - Noon Dismissal", "kind": "early_dismissal",
                               "start": "2026-12-22", "end": "2026-12-22", "allDay": False, "startTime": "12:00", "endTime": "16:00"}
    assert by_id[39356469]["kind"] == "date"  # "Teacher Work Day": no claim about students either way
    assert [r["title"] for r in rows if r["kind"] == "no_school"] == [
        "No School - Winter Break", "No School - Martin Luther King Jr. Day", "No School (ECE-5th Grade) - Comp. Day for Evening Conferences",
        "No School - Presidents' Day", "No School - March Spring Break", "No School - April Spring Break"]


def test_sdsu_dates_planned_around_only():
    rows = rsc.parse_sdsu(SDSU)
    texts = [(r["term"], r["text"], r["start"], r["end"], r["kind"]) for r in rows]
    assert ("2026 Fall Term", "Thanksgiving recess", "2026-11-25", "2026-11-29", "no_classes") in texts
    assert ("2026 Fall Term", "Final exams", "2026-12-10", "2026-12-16", "finals") in texts
    assert ("2027 Spring Term", "Start date/instruction begins", "2027-01-11", "2027-01-11", "start") in texts
    assert ("2027 Spring Term", "Spring break", "2027-03-15", "2027-03-19", "no_classes") in texts
    assert ("2027 Spring Term", "Easter recess", "2027-03-26", "2027-03-28", "no_classes") in texts
    assert not any("fees" in t or "drop" in t.lower() or "Grades due" in t for _, t, *_ in texts)  # administrative dates left out
    assert all(r["start"] <= r["end"] for r in rows)


def test_refuses_to_write_when_a_source_changes_shape():
    with pytest.raises(SystemExit):
        rsc.build("brookings_sd", lambda url: json.dumps({"events": []}) if "thrillshare" in url else SDSU)
    with pytest.raises(SystemExit):
        rsc.build("brookings_sd", lambda url: json.dumps(API) if "thrillshare" in url else "<html>new layout</html>")


def test_committed_snapshot_matches_the_parsers():
    snap = json.loads((Path(rsc.OUT_DIR) / "brookings_sd.json").read_text(encoding="utf-8"))
    assert snap["townId"] == "brookings_sd"
    assert snap["district"]["source"]["url"] == "https://www.brookings.k12.sd.us/page/district-calendar"
    assert snap["university"]["source"]["url"] == "https://www.sdstate.edu/academics/academic-calendar"
    assert any(e["title"] == "No School - Winter Break" for e in snap["district"]["events"])
