"""S5 F4 (owner 2026-12-04): every home ground of a Glasgow team with a source has a sports.venues entry with a town, so the site can
tell "in the city" from "around" (spec 1b). Missing on 4 Dec: "The city Stadium" (Queen's Park), "Celtic Park", "Ibrox Stadium".

Venue names come from the saved source pages (rule 15): the Queen's Park calendars (men 2026-11-15, women 2026-11-15), the Sportmonks
answer (sportmonks_recent.json: Celtic Park, Ibrox Stadium), the Gladiators home_venue and Clan's home_venue in the config.
"""
from __future__ import annotations

import json
from pathlib import Path

from sports import adapters
from sports.adapters.sportspress_calendar import parse_calendar

ROOT = Path(__file__).resolve().parent.parent
FIX = Path(__file__).parent / "fixtures" / "sports"
CFG = json.loads((ROOT / "configs" / "glasgow.json").read_text(encoding="utf-8"))["sports"]
VENUES = CFG["venues"]
SOURCES = {s["program"]: adapters.merged_params(s) for s in CFG["sources"]}


def _home_venues_qp(program: str, page: str) -> set[str]:
    return {e.venue for e in parse_calendar((FIX / page).read_text(encoding="utf-8"), SOURCES[program])
            if e.home_program_id == program and e.venue}


def _home_venues_sportmonks(teams: tuple[str, ...]) -> set[str]:
    doc = json.loads((FIX / "sportmonks_recent.json").read_text(encoding="utf-8"))
    out = set()
    for fx in doc.get("data", doc) if isinstance(doc, dict) else doc:
        sides = {(p.get("meta") or {}).get("location"): p.get("name") for p in fx.get("participants") or []}
        if sides.get("home") in teams and (fx.get("venue") or {}).get("name"):
            out.add(fx["venue"]["name"])
    return out


def test_every_home_ground_of_a_glasgow_team_has_a_town():
    grounds = (_home_venues_qp("queens-park", "queensparkfc_mens-combined-26-27.html")
               | _home_venues_qp("queens-park-women", "queensparkfc_womens-combined-26-27.html")
               | _home_venues_sportmonks(("Celtic", "Rangers"))
               | {p["home_venue"] for p in CFG["programs"] if p.get("home_venue")})
    assert {"The city Stadium", "Celtic Park", "Ibrox Stadium"} <= grounds
    names = CFG["venue_names"]
    missing = sorted(g for g in {names.get(g, g) for g in grounds} if not (VENUES.get(g) or {}).get("town"))
    assert missing == []


def test_the_three_added_on_4_december_are_in_glasgow_with_a_source():
    for name in ("The City Stadium", "Celtic Park", "Ibrox Stadium"):
        v = VENUES[name]
        assert v["town"] == "Glasgow" and v["source"] and v["fetched"] == "2026-12-04"
    assert VENUES["The City Stadium"]["lat"] is None  # Nominatim 0 hits: the town is from the club's page, no distance


def test_queens_parks_ground_is_written_as_the_clubs_own_address_writes_it():
    """Owner 28 Dec 2026: /sports/ said "The city Stadium". The club's address on the same page (all three saved pages) is
    "The City Stadium / Mount Florida / Glasgow, G42 9BA"; only the game rows have the small c."""
    assert CFG["venue_names"] == {"The city Stadium": "The City Stadium"}
    assert "The city Stadium" not in VENUES
