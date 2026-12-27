"""scrapers/chicago_park_sports.py (owner 27 Dec 2026): which rows are kept, and that a bad read never replaces the stored list.
Rows: site/src/lib/fixtures/park-sports-2026-12-27.json (tn7v-6rnw as sent, 27 Dec 2026)."""
import json
import re
from pathlib import Path

import pytest

from scrapers import chicago_park_sports as ps

ROOT = Path(__file__).resolve().parent.parent
ROWS = json.loads((ROOT / "site/src/lib/fixtures/park-sports-2026-12-27.json").read_text(encoding="utf-8"))["rows"]


def test_kept_rows_and_their_area():
    kept = {r["activity_id"] for r in ROWS if ps.wanted(r)}
    assert {"596423", "586679", "595506", "630448", "629810"} <= kept
    assert "589154" not in kept  # Senior Citizens Club
    row = ps.stored(next(r for r in ROWS if r["activity_id"] == "595506"))
    assert row["area"] == "avondale" and row["url"].endswith("/595506") and row["fee"] == "11"
    assert "area" not in ps.stored(next(r for r in ROWS if r["activity_id"] == "594162"))  # Offsite: no point, no guess


def test_an_event_registers_at_its_registration_link():
    assert "activecommunities" in ps.stored(next(r for r in ROWS if r["activity_id"] == "630448"))["url"]


def test_a_canceled_event_is_not_kept(monkeypatch):
    monkeypatch.setattr(ps, "MIN_ROWS", 1)
    rows = [{**r, "event_cancelled": "Y"} if r["activity_id"] == "630448" else r for r in ROWS]  # changed: that event canceled
    assert "630448" in {r["activity_id"] for r in ps.select(ROWS)}
    assert "630448" not in {r["activity_id"] for r in ps.select(rows)}


@pytest.mark.parametrize("reply", [{}, [], ROWS])
def test_a_short_or_strange_reply_is_a_bad_read(reply):
    with pytest.raises(ps.BadRead):
        ps.select(reply)


def test_the_site_knows_the_same_adaptive_words():
    ts = (ROOT / "site/src/lib/park-sports.ts").read_text(encoding="utf-8")
    assert re.search(r"ADAPTIVE_WORDS = /(.+)/i;", ts).group(1) == ps.ADAPTIVE.pattern


def test_a_zip_code_far_from_the_park_is_left_out():
    """598986, Morgan Park Sports Center: 11505 S. Western Ave. with ZIP 60647, 16 miles away (as sent 27 Dec 2026)."""
    row = next(r for r in ROWS if r["activity_id"] == "598986")
    out = ps.stored(row)
    assert row["zip"] == "60647" and "zip" not in out and out["address"] == "11505 S. Western Ave."
    assert ps.stored(next(r for r in ROWS if r["activity_id"] == "595506"))["zip"] == "60618"
