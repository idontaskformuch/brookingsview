"""S5 F2 (owner 2026-12-04): an event naming a team with a game the same local day is not published (ai_pipeline/sport_event_overlap.py).

Real rows (CLAUDE.md #15), read 2026-12-04 from brookings_sd:
* events 335522, 335523, 335524 (source chamber = Visit Brookings): "NCAA Division I FCS Playoffs Second Round: South Dakota State
  Jackrabbits vs. TBD - Brookings", starts_at 2026-12-05 09:30 UTC (03:30 CST, the source's own DTSTART). 335522 became story 4418.
* sport_events 5012 gojacks:football:2026-12-05:weber state, home sdsu, away "Weber State", 2026-12-05 20:00 UTC, America/Chicago.
* sport_events 2911, the same game's old placeholder ("vs. #14 Weber State or Western Illinois"), withdrawn 2026-11-30.
* events 335107, 335110 "SDSU Choral Yuletide Concert" 2026-12-06 08:00 / 23:00 UTC; sport_events 54 womens-basketball, home "Illinois
  State", away sdsu, 2026-12-06 20:00 UTC: the same day, and must NOT be stopped (the program's short name "SDSU" is not a team name).
* sport_programs brookings_sd sdsu: name "South Dakota State", short "SDSU", nickname "Jackrabbits".
"""
from __future__ import annotations

import inspect
from datetime import datetime, timezone
from zoneinfo import ZoneInfo

from ai_pipeline import publish, sport_event_overlap as so

CT = ZoneInfo("America/Chicago")
UTC = timezone.utc
FCS_TITLE = "NCAA Division I FCS Playoffs Second Round: South Dakota State Jackrabbits vs. TBD - Brookings"
FCS_EVENTS = [(335522, FCS_TITLE, datetime(2026, 12, 5, 9, 30, tzinfo=UTC)),
              (335523, FCS_TITLE, datetime(2026, 12, 5, 9, 30, tzinfo=UTC)),
              (335524, FCS_TITLE, datetime(2026, 12, 5, 9, 30, tzinfo=UTC))]
CHORAL = [(335107, "SDSU Choral Yuletide Concert", datetime(2026, 12, 6, 8, 0, tzinfo=UTC)),
          (335110, "SDSU Choral Yuletide Concert", datetime(2026, 12, 6, 23, 0, tzinfo=UTC))]
PROGRAMS = {"sdsu": {"name": "South Dakota State", "short": "SDSU", "nickname": "Jackrabbits"}}
G5012 = {"start_at": datetime(2026, 12, 5, 20, 0, tzinfo=UTC), "tz": "America/Chicago", "home_program_id": "sdsu", "home_name": None,
         "away_program_id": None, "away_name": "Weber State", "withdrawn_at": None}
G2911 = {**G5012, "away_name": "vs. #14 Weber State or Western Illinois", "withdrawn_at": datetime(2026, 11, 30, 17, 1, tzinfo=UTC)}
G54 = {"start_at": datetime(2026, 12, 6, 20, 0, tzinfo=UTC), "tz": "America/Chicago", "home_program_id": None, "home_name": "Illinois State",
       "away_program_id": "sdsu", "away_name": None, "withdrawn_at": None}


def test_the_three_fcs_rows_are_stopped():
    index = so.build_index([G5012, G2911, G54], PROGRAMS)
    for eid, title, start in FCS_EVENTS:
        assert so.overlapping_team(title, start, CT, index) in ("South Dakota State", "Jackrabbits"), eid


def test_choral_concert_the_day_of_a_game_is_published():
    index = so.build_index([G5012, G54], PROGRAMS)
    for eid, title, start in CHORAL:
        assert so.overlapping_team(title, start, CT, index) is None, eid


def test_match_is_by_local_date_not_utc():
    """03:30 CST on 5 Dec; a game on 4 Dec (the same row moved one day back) must not match."""
    index = so.build_index([{**G5012, "start_at": datetime(2026, 12, 4, 20, 0, tzinfo=UTC)}], PROGRAMS)
    assert so.overlapping_team(FCS_TITLE, FCS_EVENTS[0][2], CT, index) is None


def test_withdrawn_rows_do_not_count_and_the_opponent_name_does():
    assert so.build_index([G2911], PROGRAMS) == {}
    index = so.build_index([G5012], PROGRAMS)
    # 5012 with the title changed in one field (only the team named is the opponent): the opponent's name counts too
    assert so.overlapping_team("Weber State at Dykhouse", FCS_EVENTS[0][2], CT, index) == "Weber State"


def test_off_when_the_town_does_not_show_sports():
    assert so.load_index(conn=None, cfg={"town_id": "glasgow", "sports": {"enabled": False}}) == {}
    assert so.enabled({"sports": {"enabled": True}})


def test_publish_table_applies_the_rule_before_the_model():
    src = inspect.getsource(publish.publish_table)
    assert "sport_event_overlap.load_index(conn, cfg)" in src
    assert src.index("sport_event_overlap.overlapping_team") < src.index("result = format_record(")
