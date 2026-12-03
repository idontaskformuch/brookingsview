"""Owner 2026-12-03 (3): A -- freshness-check is red only for a NEW finding (an open issue that already tracks it gives a green run with
a pointer); B -- a sport source that has never succeeded is not a finding during its first 48 hours (its config "added").

Real values: issue #21 (ops.hours-verified, brookings_sd, fingerprint 4d8cc8462426 in its body; one "Ren körning (1/2)" comment on
3 Dec); the Glasgow source sportspress_calendar:queens-park, red as "last success never" in the freshness runs of 16-17 Nov 2026
(gh run logs, audit/red-runs-2026-12-03.md). Its "added" date is the one field set for the test."""
from datetime import datetime, timezone

from qa.report import CLEAN_MARK, fingerprint, tracked_by_open_issue
from scripts import check_freshness as cf

HOURS_21 = {"check": "ops.hours-verified", "town": "brookings_sd", "pattern": "hours-verified",
            "path": "/brookings_sd/hours-verified/dakota-nature-park",
            "message": "dakota-nature-park: opening hours last verified 2026-10-23 (36 days ago); warn after 35 days, the site hides them after 45"}
ISSUE_21 = {"number": 21, "body": "<!-- qa-fp:4d8cc8462426 -->\n**Kontroll:** `ops.hours-verified`  \n**Stad:** brookings_sd  ", "comments": []}


def test_the_real_issue_21_fingerprint():
    assert fingerprint(HOURS_21) == "4d8cc8462426"


def test_a_finding_an_open_issue_tracks_gives_a_green_run_with_a_pointer():
    tracked = tracked_by_open_issue([HOURS_21], [ISSUE_21])
    assert tracked == {"4d8cc8462426": 21}
    code, still_open = cf.run_exit([HOURS_21], tracked)
    assert code == 0 and still_open == [(21, HOURS_21)]


def test_a_new_finding_is_red_even_next_to_a_tracked_one():
    new = cf.stale_finding("sport", "glasgow", "sportspress_calendar:queens-park", None, datetime(2026, 11, 16, 12, tzinfo=timezone.utc))
    tracked = tracked_by_open_issue([HOURS_21, new], [ISSUE_21])
    code, still_open = cf.run_exit([HOURS_21, new], tracked)
    assert code == 1 and still_open == [(21, HOURS_21)]


def test_a_finding_that_comes_back_after_a_clean_run_is_new_again():
    back = {**ISSUE_21, "comments": [f"{CLEAN_MARK}Ren körning (1/2)."]}
    assert tracked_by_open_issue([HOURS_21], [back]) == {}
    assert cf.run_exit([HOURS_21], {})[0] == 1


def test_without_issue_state_any_finding_is_red_and_no_finding_is_green():
    assert cf.run_exit([HOURS_21], None) == (1, [])
    assert cf.run_exit([], None) == (0, [])
    assert cf.run_exit([], {}) == (0, [])


def test_new_source_grace_is_48_hours_from_added_and_only_while_never_succeeded():
    added = datetime(2026, 11, 16, tzinfo=timezone.utc)
    assert cf.in_new_source_grace(None, added, datetime(2026, 11, 17, 12, tzinfo=timezone.utc))
    assert not cf.in_new_source_grace(None, added, datetime(2026, 11, 18, 0, tzinfo=timezone.utc))      # 48 h: grace over
    assert not cf.in_new_source_grace(added, added, datetime(2026, 11, 16, 6, tzinfo=timezone.utc))     # has succeeded: normal rule
    assert not cf.in_new_source_grace(None, None, datetime(2026, 11, 16, 6, tzinfo=timezone.utc))       # no "added": an old source


def test_added_is_read_from_the_config(tmp_path):
    import json
    for town in cf.ALL_TOWNS:
        (tmp_path / f"{town}.json").write_text(json.dumps({}), encoding="utf-8")
    (tmp_path / "glasgow.json").write_text(json.dumps({"sports": {"collect": True, "sources": [
        {"adapter": "sportspress_calendar", "program": "queens-park", "added": "2026-11-16"}]}}), encoding="utf-8")
    assert cf.sport_source_added(tmp_path) == {("glasgow", "sportspress_calendar:queens-park"): datetime(2026, 11, 16, tzinfo=timezone.utc)}


# The eight sport sources that existed when the grace rule came (3 Dec 2026). Every source added after that must carry "added",
# or its first 48 hours would raise the same false "never" alarms as Queens Park did on 16-17 Nov.
SOURCES_BEFORE_GRACE = {
    ("brookings_sd", "internal:sdsu"), ("brookings_sd", "internal:sdsu-club-hockey"), ("glasgow", "clanihc_fixtures:glasgow-clan"),
    ("glasgow", "gladiators_fixtures:gladiators-men"), ("glasgow", "gladiators_fixtures:gladiators-women"),
    ("glasgow", "sportmonks:scottish-premiership"), ("glasgow", "sportspress_calendar:queens-park"),
    ("glasgow", "sportspress_calendar:queens-park-women"),
}


def test_every_new_sport_source_carries_added():
    without = set(cf.sport_sources()) - set(cf.sport_source_added())
    assert without <= SOURCES_BEFORE_GRACE, f"add \"added\": \"YYYY-MM-DD\" to these sources in configs/<town>.json: {sorted(without - SOURCES_BEFORE_GRACE)}"
