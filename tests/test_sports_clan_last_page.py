"""glasgow-sports failed every day from 24 Dec 2026, "no game card on the page": the club's list holds 30 games a page, and after the game
of 23 Dec the rest of the season fitted on page 1, so /games/fixtures/page/2/ was empty. Fixtures: the three pages read 2026-12-28 via
PoliteFetcher, trimmed; every assertion is a real row (rule 15)."""
from __future__ import annotations

import json
from datetime import datetime, timezone
from pathlib import Path

import pytest

from sports import adapters, confirm
from sports.adapters.clanihc_fixtures import fetch, parse_cards, parse_next_game, parse_pages
from sports.withdraw import Known

ROOT = Path(__file__).resolve().parent.parent
FIX = Path(__file__).parent / "fixtures" / "sports"
P1, P2, RES = ((FIX / f"clanihc_{n}-2026-12-28.html").read_text(encoding="utf-8") for n in ("fixtures", "fixtures-page2", "results"))
CFG = json.loads((ROOT / "configs" / "glasgow.json").read_text(encoding="utf-8"))
P = adapters.merged_params(next(s for s in CFG["sports"]["sources"] if s["program"] == "glasgow-clan"))
URL1, URL2 = P["pages"]
# the pager link of page 1 as read 2026-11-15 (evidence/sports-deep-2026-11/clanihc-fixtures.html)
NEXT = '<a class="next page-numbers" href="https://clanihc.com/games/fixtures/page/2/">Next</a>'


class Http:
    def __init__(self, pages):
        self.pages = pages

    def get_text(self, url):
        return self.pages[url]


def read(p1=P1, p2=P2, res=RES):
    return fetch({**P, "_http": Http({URL1: p1, URL2: p2, P["results"]: res})})


def test_an_empty_page_two_that_page_one_does_not_link_to_ends_the_list():
    got = read()
    rows = {e.source_uid: e for e in got}
    assert len(rows) == 58 and all(e.problems() == [] for e in rows.values())  # 28 to come, 30 played
    e = rows["glasgow-clan:2026-12-31:dundee stars"]
    assert e.start_at.isoformat() == "2026-12-31T15:00:00+00:00" and e.home_program_id == "glasgow-clan"


@pytest.mark.parametrize("uid,home,score", [
    ("glasgow-clan:2026-12-23:fife flyers", "Fife Flyers", (2, 3)),
    ("glasgow-clan:2026-12-26:belfast giants", "Belfast Giants", (6, 0)),
    ("glasgow-clan:2026-12-27:dundee stars", "Dundee Stars", (2, 6)),
])
def test_the_three_results_the_failed_runs_missed(uid, home, score):
    e = next(e for e in read() if e.source_uid == uid)
    assert (e.home_name, (e.score_home, e.score_away), e.status) == (home, score, "final")


def test_the_30_december_game_stands_only_in_the_box_and_confirms_its_stored_row():
    got = read()
    assert "glasgow-clan:2026-12-30:belfast giants" not in {e.source_uid for e in got}
    box = {"weekday": "wed", "day": 30, "year": 2026, "hour": 19, "minute": 30, "side": "home", "opponent": "Belfast Giants", "program": "glasgow-clan"}
    assert got.confirm_only == [box] == [parse_next_game(P1, P)]
    row = Known(id=1, source_uid="glasgow-clan:2026-12-30:belfast giants", program_id="glasgow-clan", sport="hockey", gender="men",
                start_at=datetime(2026, 12, 30, 19, 30, tzinfo=timezone.utc), status="scheduled", withdrawn=False, missed_runs=0,
                home_program_id="glasgow-clan", home_name=None, away_program_id=None, away_name="Belfast Giants")
    assert confirm.confirmed([row], [box], "Europe/London", datetime(2026, 12, 28, 17, 0, tzinfo=timezone.utc)) == [row]


def test_an_empty_page_two_that_page_one_links_to_is_an_error():
    with pytest.raises(ValueError, match="no game card"):
        read(p1=P1.replace("</body>", NEXT + "</body>"))


def test_an_empty_first_page_or_results_page_is_an_error():
    with pytest.raises(ValueError, match="no game card"):
        read(p1=P2)
    with pytest.raises(ValueError, match="no game card"):
        read(res=P2)


def test_a_page_two_with_games_is_read_even_without_a_link():
    old = (FIX / "clanihc_fixtures-page2-2026-11-27.html").read_text(encoding="utf-8")
    assert len(parse_pages([(URL1, P1), (URL2, old)], P)) == len(parse_cards(P1, P, False)) + 10
