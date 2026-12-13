"""Road keys (Broomfield search-data Phase 1A, owner 13 Dec 2026). Every distinct traffic_incidents.road value stored on 13 Dec 2026
(read-only: 33 Broomfield, 13 Moreno Valley), with the key the town's own state rules give it. Rules: config/countries/us.json roadKeys."""
import json
from pathlib import Path

import pytest

from scrapers.road_key import normalize_road

ROOT = Path(__file__).resolve().parent.parent
BROOMFIELD = json.loads((ROOT / "configs" / "broomfield_co.json").read_text(encoding="utf-8"))
MORENO = json.loads((ROOT / "configs" / "moreno_valley_ca.json").read_text(encoding="utf-8"))
GLASGOW = json.loads((ROOT / "configs" / "glasgow.json").read_text(encoding="utf-8"))

BROOMFIELD_ROADS = {
    "I-25N": "i-25", "I-25S": "i-25", "I-270E": "i-270", "I-270W": "i-270", "I-70E": "i-70", "I-70W": "i-70",
    "I-76E": "i-76", "I-76W": "i-76", "US-287S": "us-287", "US-36E": "us-36", "US-36W": "us-36",
    "CO-121N": "co-121", "CO-121S": "co-121", "CO-157N": "co-157", "CO-157S": "co-157", "CO-2E": "co-2", "CO-2W": "co-2",
    "CO-35S": "co-35", "CO-58E": "co-58", "CO-7N": "co-7", "CO-93N": "co-93", "CO-93S": "co-93", "CO-95S": "co-95",
    # Lists of several roads (ids 3466, 3689 and others): no one key.
    "(G) - I-25 | WASHINGTON ST |  I-70 EAST | I-70 WEST": None,
    "(B) - I-76 | FT MORGAN | GRAND JCT | BOULDER TURNPIKE | I-25 | DENVER | FORT COLLINS | I-270 | ARVADA | GRAND JCT | BROADWAY": None,
}
MORENO_ROADS = {
    "Eastbound 10": "i-10", "Westbound 10": "i-10", "Route 10": "i-10", "Northbound 215": "i-215", "Southbound 215": "i-215",
    "Eastbound 38": "ca-38", "Westbound 38": "ca-38", "Route 38": "ca-38", "Eastbound 60": "ca-60", "Westbound 60": "ca-60",
    "Eastbound 91": "ca-91", "Westbound 91": "ca-91",
    # SR-210 or I-210 depending on where: left out of the rules on purpose, never guessed.
    "Eastbound 210": None,
}


@pytest.mark.parametrize("raw,key", BROOMFIELD_ROADS.items())
def test_broomfield_roads(raw, key):
    assert normalize_road(raw, BROOMFIELD) == key


@pytest.mark.parametrize("raw,key", MORENO_ROADS.items())
def test_moreno_roads(raw, key):
    assert normalize_road(raw, MORENO) == key


def test_rules_never_leak_between_regions():
    # A Colorado name in California, a California name in Colorado, and either in Glasgow: no key.
    assert normalize_road("I-25N", MORENO) is None
    assert normalize_road("Eastbound 10", BROOMFIELD) is None
    assert normalize_road("I-25N", GLASGOW) is None
    assert normalize_road("Route 38", GLASGOW) is None


def test_empty_road_has_no_key():
    # Moreno's CHP incidents store road = NULL (1,787 rows on 13 Dec).
    assert normalize_road(None, MORENO) is None
    assert normalize_road("  ", BROOMFIELD) is None
