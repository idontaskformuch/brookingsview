"""S5 F1 (owner 2026-12-04): clanihc.com moves the next game out of its list into the Next Game box, so the game looked gone and was
withdrawn: sport_events 3976 glasgow-clan:2026-12-04:belfast giants (Glasgow Clan v Belfast Giants, Fri 4 Dec 2026 19:30 GMT), last seen
2026-11-29, missed_runs 2, withdrawn 2026-12-01 17:01 UTC -- while the box on 4 Dec said "Fri 4th 2026 - 7:30 pm", "Braehead Arena".
The box may only confirm a stored row (sports/confirm.py); it never creates one.

Fixture: clanihc.com/games/fixtures/ read 2026-12-04 via PoliteFetcher, trimmed to the box and the cards (clanihc_fixtures-2026-12-04.html).
Row 3976 below is the live row read 2026-12-04 (rule 15); edge cases change one field of it and say which.
"""
from __future__ import annotations

import json
from datetime import datetime, timezone
from pathlib import Path

from sports import adapters, confirm, runner, store, withdraw
from sports.adapters.clanihc_fixtures import parse_cards, parse_next_game
from sports.models import Fetched
from sports.withdraw import Known

ROOT = Path(__file__).resolve().parent.parent
FIX = Path(__file__).parent / "fixtures" / "sports"
PAGE = (FIX / "clanihc_fixtures-2026-12-04.html").read_text(encoding="utf-8")
OLD_PAGE = (FIX / "clanihc_fixtures-2026-11-15.html").read_text(encoding="utf-8")
CFG = json.loads((ROOT / "configs" / "glasgow.json").read_text(encoding="utf-8"))
SOURCE = next(s for s in CFG["sports"]["sources"] if s["program"] == "glasgow-clan")
P = adapters.merged_params(SOURCE)
UTC = timezone.utc
NOW = datetime(2026, 12, 4, 9, 0, tzinfo=UTC)  # the morning of the game, as the 4 Dec review ran
ROW_3976 = Known(id=3976, source_uid="glasgow-clan:2026-12-04:belfast giants", program_id="glasgow-clan", sport="hockey", gender="men",
                 start_at=datetime(2026, 12, 4, 19, 30, tzinfo=UTC), status="scheduled", withdrawn=True, missed_runs=2,
                 home_program_id="glasgow-clan", home_name=None, away_program_id=None, away_name="Belfast Giants")
BOX = {"weekday": "fri", "day": 4, "year": 2026, "hour": 19, "minute": 30, "side": "home", "opponent": "Belfast Giants", "program": "glasgow-clan"}


def test_the_box_is_read_as_a_description():
    assert parse_next_game(PAGE, P) == BOX


def test_the_box_is_never_a_card_and_the_list_has_no_4_december_game():
    uids = {e.source_uid for e in parse_cards(PAGE, P, results=False)}
    assert len(uids) == 30 and ROW_3976.source_uid not in uids


def test_a_page_without_the_box_section_gives_no_description():
    assert parse_next_game(OLD_PAGE, P) is None  # the 15 Nov fixture was trimmed without section.next-game


def test_row_3976_is_confirmed_and_not_withdrawn():
    events = parse_cards(PAGE, P, results=False)
    kept = confirm.confirmed([ROW_3976], [BOX], "Europe/London", NOW)
    assert [k.id for k in kept] == [3976]
    decision = withdraw.plan([ROW_3976], events, NOW, confirmed={k.source_uid for k in kept})
    assert 3976 not in decision.withdraw and 3976 not in decision.missed


def test_without_the_box_a_not_yet_withdrawn_row_would_be_withdrawn():
    """The bug as it ran on 1 Dec: 3976 with withdrawn false and missed_runs 1 (the state before that run; two fields changed)."""
    row = Known(**{**ROW_3976.__dict__, "withdrawn": False, "missed_runs": 1})
    events = parse_cards(PAGE, P, results=False)
    assert 3976 in withdraw.plan([row], events, NOW).withdraw
    assert 3976 not in withdraw.plan([row], events, NOW, confirmed={row.source_uid}).withdraw


def test_the_box_never_creates_a_row():
    assert confirm.confirmed([], [BOX], "Europe/London", NOW) == []


def test_a_different_time_opponent_or_side_confirms_nothing():
    for change in ({"minute": 0}, {"opponent": "Dundee Stars"}, {"side": "away"}, {"day": 5, "weekday": "sat"}):
        assert confirm.confirmed([ROW_3976], [{**BOX, **change}], "Europe/London", NOW) == [], change


def test_only_within_14_days():
    early = datetime(2026, 11, 19, 9, 0, tzinfo=UTC)  # 15.4 days before the game
    assert confirm.confirmed([ROW_3976], [BOX], "Europe/London", early) == []
    assert [k.id for k in confirm.confirmed([ROW_3976], [BOX], "Europe/London", datetime(2026, 11, 21, 9, 0, tzinfo=UTC))] == [3976]


def test_run_source_clears_the_withdrawal_of_row_3976(monkeypatch):
    events = parse_cards(PAGE, P, results=False)
    seen: dict = {}
    monkeypatch.setattr(runner, "read_source", lambda *a, **k: Fetched(events, confirm_only=[BOX]))
    monkeypatch.setattr(withdraw, "load_known", lambda *a, **k: [ROW_3976])
    monkeypatch.setattr(store, "upsert_events", lambda *a, **k: None)
    monkeypatch.setattr(store, "record_health", lambda *a, **k: None)
    monkeypatch.setattr(withdraw, "apply", lambda cur, d: seen.setdefault("decision", d))
    monkeypatch.setattr(store, "confirm_rows", lambda cur, ids: seen.setdefault("confirmed", ids))
    monkeypatch.setattr(runner, "datetime", type("D", (), {"now": staticmethod(lambda tz=None: NOW)}))
    assert runner.run_source(None, "glasgow", SOURCE) == "ok"
    assert seen["confirmed"] == [3976] and 3976 not in seen["decision"].withdraw


def test_confirm_rows_sql_undoes_a_withdrawal():
    class Cur:
        def execute(self, sql, params):
            self.sql, self.params = " ".join(sql.split()), params
    cur = Cur()
    store.confirm_rows(cur, [3976])
    assert cur.sql == "UPDATE sport_events SET withdrawn_at = NULL, missed_runs = 0, last_seen = now() WHERE id = ANY(%s)" and cur.params == ([3976],)
