"""Chicago Park District parks as places (scrapers/chicago_parks.py, owner's yes 19 Dec 2026).

Every row is verbatim from the ejsh-fztr read of 19 Dec 2026 (.claude/evidence/chicago-c4-parks/ejsh-fztr-rows-simplified-2026-12-19.json,
park_no named); that read selected no amenity columns, so the amenity counts below are the ones the dry run of 19 Dec read for
McGuane (Playground, Indoor pool, Spray feature, Gymnasium), the only fields added.
"""
import json
from collections import Counter
from pathlib import Path

from scrapers.area_lookup import area_at
from scrapers.chicago_parks import _shares, amenities, display_name, kept, park_places

# Lincoln Park (park_no 100.0) and Fargo Beach (park_no 1253.0) verbatim from the same 19 Dec read, full simplified geometry.
_REAL = {r["label"]: r for r in json.loads((Path(__file__).parent / "fixtures" / "chicago_parks"
                                             / "ejsh-fztr-lincoln-fargo-2026-12-19.json").read_text(encoding="utf-8"))}

MCGUANE_GEOM = {"type": "MultiPolygon", "coordinates": [[[[-87.64817638699884, 41.83972833212458], [-87.64957676550993, 41.84134250991335],
                [-87.64647036348437, 41.841564764689494], [-87.64642631299859, 41.8399371288746], [-87.64817638699884, 41.83972833212458]]]]}
FARGO_GEOM = {"type": "MultiPolygon", "coordinates": [[[[-87.6633348931654, 42.01815913619881], [-87.66245304466578, 42.01672142744118],
              [-87.66297399120415, 42.01670592305859], [-87.6633348931654, 42.01815913619881]]]]}

MCGUANE = {"park_no": "2.0", "park": "MCGUANE (JOHN)", "location": "2901 S POPLAR AVE", "zip": "60608", "acres": "10.3",
           "park_class": "COMMUNITY PARK", "label": "McGuane", "geom": MCGUANE_GEOM,
           "playground": "1", "pool_indoo": "1", "spray_feat": "1", "gymnasium": "1"}
UNIMPROVED = {"park_no": "332.0", "park": "BARBERRY", "location": "2827 W ARTHINGTON ST", "zip": "60612", "acres": "0.48",
              "park_class": "UNIMPROVED PARK", "label": "Barberry"}
PENDING = {"park_no": "599.0", "park": "PARK NO. 599", "location": "1623 W EDGEWATER AVE", "acres": "0.0", "park_class": "PENDING",
           "label": "Park 599"}
NAMELESS = {"park_no": "500.0", "park": "PARK NO. 500", "location": "730 S SPRINGFIELD AVE", "zip": "60624", "acres": "1.33",
            "park_class": "NEIGHBORHOOD PARK", "label": "Park 500"}
FARGO = {"park_no": "1253.0", "park": "FARGO (JAMES) BEACH", "location": "1300 W FARGO AVE", "zip": "60626", "acres": "0.61",
         "park_class": "PASSIVE PARK", "label": "Fargo Beach", "geom": FARGO_GEOM}


def test_left_out_unbuilt_planned_and_nameless():
    assert kept(MCGUANE)
    assert not kept(UNIMPROVED)  # park_class is "UNIMPROVED PARK", not "UNIMPROVED" (the first draft kept these)
    assert not kept(PENDING)
    assert not kept(NAMELESS)


def test_a_kept_park_becomes_a_place_in_its_area_with_an_amenity_line():
    [p] = park_places([MCGUANE, UNIMPROVED, PENDING, NAMELESS])
    assert (p["slug"], p["name"], p["area_id"]) == ("cpd-mcguane", "McGuane", "bridgeport")
    assert p["services"] == ["Playground", "Indoor pool", "Spray feature", "Gymnasium"]
    assert p["street_address"] == "2901 S POPLAR AVE" and p["postal_code"] == "60608"
    assert "geom" not in p["raw"]


def test_a_park_on_the_city_line_goes_to_the_area_holding_part_of_it():
    # Fargo Beach: its middle is on the lake, outside every area; part of it is in Rogers Park (the lattice finds it). The first draft
    # (one point only) left it out.
    [p] = park_places([FARGO])
    assert p["area_id"] == "rogers-park" and p["lat"] is not None
    assert area_at(p["lat"], p["lon"], "chicago_il")["slug"] == "rogers-park"


def test_amenities_count_truncated_pairs_once_and_stop_at_four():
    row = {"playgrou_1": "2", "basketball": "1", "basketba_1": "3", "pool_outdo": "1", "tennis_cou": "0", "beach": "1", "zoo": "1"}
    assert amenities(row) == ["Playground", "Outdoor pool", "Beach", "Basketball"]
    assert amenities({}) == []


def test_display_name_writes_out_the_labels_abbreviations():
    # labels verbatim from the 19 Dec read (park_no 3 "Armour Sq"; Homan Sq CC, Kenwood Comm., Kinzie Pkwy, North Park Nature Ctr)
    assert display_name("Armour Sq") == "Armour Square"
    assert display_name("Homan Sq CC") == "Homan Square Community Center"
    assert display_name("Kenwood Comm.") == "Kenwood Community"
    assert display_name("Kinzie Pkwy") == "Kinzie Parkway"
    assert display_name("North Park Nature Ctr") == "North Park Nature Center"
    assert display_name("Park-View") == "Park-View"


def test_a_park_is_listed_in_every_area_holding_a_tenth_of_it_largest_first():
    # owner 19 Dec, option (b). Lincoln Park runs through Lincoln Park, Lake View, Uptown, Edgewater and the Near North Side;
    # the first three each hold >= 10 % of it. Before: one area only (lat/lon -> the area page), so Lake View never listed it.
    [p] = park_places([_REAL["Lincoln"]])
    assert p["areas"][:3] == ["lincoln-park", "uptown", "lake-view"] and len(p["areas"]) == 3
    assert p["area_id"] == "lincoln-park" and area_at(p["lat"], p["lon"], "chicago_il")["slug"] == "lincoln-park"


def test_fargo_beach_counts_only_the_part_inside_an_area():
    # Most of Fargo Beach's box is lake (outside every area): the share is of the part in an area, so 100 % Rogers Park.
    [p] = park_places([_REAL["Fargo Beach"]])
    assert p["areas"] == ["rogers-park"] and p["area_id"] == "rogers-park"


def test_shares_keep_the_largest_even_below_the_minimum_and_drop_small_slivers():
    assert _shares(Counter({"a": 5, "b": 5, "c": 5, "d": 5, "e": 5, "f": 5, "g": 5, "h": 5, "i": 5, "j": 5, "k": 5})) == ["a"]
    assert _shares(Counter({"x": 90, "y": 10})) == ["x", "y"]
    assert _shares(Counter({"x": 91, "y": 9})) == ["x"]
