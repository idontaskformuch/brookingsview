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


# --- Glasgow (owner 2026-12-04, S6 p4): team name + (the opponent, or "v"/"vs"/"vs." as a word). Celtic Connections is never stopped. ---
# Real rows, read 2026-12-04 from glasgow:
# * events 333598 (glasgow_life) "AR Rahman x Rushil Ranjan with Abi Sampa & Celtic Connections Orchestra", 2027-01-16 19:30 GMT (story 4302).
# * sport_events 772 sportmonks:19722721 Celtic v Hibernian 2027-01-13 19:45 GMT; 262 sportmonks:19722726 Celtic v St. Johnstone
#   2026-12-05 15:00 GMT (Sportmonks' fixture name "Celtic vs St. Johnstone"; sportmonks rows carry names, no program ids).
# * sport_events 3979 glasgow-clan:2026-12-13:cardiff devils, home program glasgow-clan, away "Cardiff Devils", 2026-12-13 16:00 GMT
#   (clanihc.com card text "Glasgow Clan vs Cardiff Devils").
# * sport_programs glasgow-clan: name "Glasgow Clan", no short, no nickname.
import json as _json
from pathlib import Path as _Path

LON = ZoneInfo("Europe/London")
GLASGOW_PROGRAMS = {"glasgow-clan": {"name": "Glasgow Clan", "short": None, "nickname": None}}
G772 = {"start_at": datetime(2027, 1, 13, 19, 45, tzinfo=UTC), "tz": "Europe/London", "home_program_id": None, "home_name": "Celtic",
        "away_program_id": None, "away_name": "Hibernian", "withdrawn_at": None}
G262 = {"start_at": datetime(2026, 12, 5, 15, 0, tzinfo=UTC), "tz": "Europe/London", "home_program_id": None, "home_name": "Celtic",
        "away_program_id": None, "away_name": "St. Johnstone", "withdrawn_at": None}
G3979 = {"start_at": datetime(2026, 12, 13, 16, 0, tzinfo=UTC), "tz": "Europe/London", "home_program_id": "glasgow-clan", "home_name": None,
         "away_program_id": None, "away_name": "Cardiff Devils", "withdrawn_at": None}
CC_TITLE = "AR Rahman x Rushil Ranjan with Abi Sampa & Celtic Connections Orchestra"
GLASGOW_CFG = _json.loads((_Path(__file__).parent.parent / "configs" / "glasgow.json").read_text(encoding="utf-8"))


def glasgow_overlap(title, start, games):
    return so.overlapping_team(title, start, LON, so.build_index(games, GLASGOW_PROGRAMS),
                               require_opponent=so.requires_opponent(GLASGOW_CFG))


def test_glasgow_config_asks_for_the_opponent():
    assert so.requires_opponent(GLASGOW_CFG) is True
    assert so.requires_opponent({"sports": {"enabled": True}}) is False  # Brookings & co: unchanged


def test_celtic_connections_is_never_stopped_even_on_a_celtic_match_day():
    # event 333598 with ONLY starts_at changed: to 13 Jan 2027 19:30, the evening of sport_events 772 (Celtic v Hibernian)
    assert glasgow_overlap(CC_TITLE, datetime(2027, 1, 13, 19, 30, tzinfo=UTC), [G772]) is None
    # and on its own date (16 Jan 2027, no Celtic game) as read
    assert glasgow_overlap(CC_TITLE, datetime(2027, 1, 16, 19, 30, tzinfo=UTC), [G772]) is None


def test_old_rule_would_have_stopped_celtic_connections():
    """The regression this guards: without require_opponent the name alone matched (fails before the S6 rule)."""
    index = so.build_index([G772], GLASGOW_PROGRAMS)
    assert so.overlapping_team(CC_TITLE, datetime(2027, 1, 13, 19, 30, tzinfo=UTC), LON, index) == "Celtic"


def test_a_real_celtic_match_is_stopped():
    # title = Sportmonks' own fixture name for 262, at 262's kick-off: names the opponent and "vs"
    assert glasgow_overlap("Celtic vs St. Johnstone", G262["start_at"], [G262]) == "Celtic"


def test_a_clan_match_is_stopped():
    # title = clanihc.com's card text for 3979, at 3979's face-off
    assert glasgow_overlap("Glasgow Clan vs Cardiff Devils", G3979["start_at"], [G3979]) == "Glasgow Clan"


def test_v_or_vs_as_a_word_is_enough_without_the_opponent():
    # 3979's card text with ONLY the opponent replaced by "TBD": "vs" as a word still marks a game
    assert glasgow_overlap("Glasgow Clan vs TBD", G3979["start_at"], [G3979]) == "Glasgow Clan"
    assert glasgow_overlap("Glasgow Clan v. TBD", G3979["start_at"], [G3979]) == "Glasgow Clan"
    # 3979's card text with ONLY "vs" removed: names the opponent, so still the game
    assert glasgow_overlap("Glasgow Clan Cardiff Devils", G3979["start_at"], [G3979]) == "Glasgow Clan"
    # The v in "Rushil Ranjan" / "Orchestra" etc. is no "v": event 333598's title with ONLY "Celtic" changed to "Glasgow Clan", on 3979's day
    assert glasgow_overlap(CC_TITLE.replace("Celtic", "Glasgow Clan"), G3979["start_at"], [G3979]) is None


def test_brookings_rule_is_unchanged_by_the_glasgow_flag():
    index = so.build_index([G5012], PROGRAMS)
    for eid, title, start in FCS_EVENTS:  # "vs. TBD" also passes the stricter rule
        assert so.overlapping_team(title, start, CT, index, require_opponent=True) in ("South Dakota State", "Jackrabbits"), eid


def test_publish_passes_the_town_flag():
    src = inspect.getsource(publish.publish_table)
    assert "require_opponent=sport_requires_opponent" in src and "sport_event_overlap.requires_opponent(cfg)" in src
