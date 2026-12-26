"""/winter-parking-ban/ (owner 26 Dec 2026): the city's street names in words. Rows: Data Portal i6k4-giaj and mcad-r2g5, 26 Dec 2026, by objectid."""
import pytest

from scripts.build_chicago_winter_parking import stretch, street


def test_real_rows():
    # objectid 163, 143, 36, 100
    assert stretch({"on_street": "E 75TH ST", "from_stree": "S VINCENNES AVE", "to_street": "S SPITJ SHORE DR"}) == {
        "street": "75th Street", "from": "Vincennes Avenue", "to": "South Shore Drive"}
    assert stretch({"on_street": "W 47TH ST", "from_stree": "S LARAMIE AVE", "to_street": "WESTERN"})["to"] == "Western Avenue"
    assert stretch({"on_street": "S COTTAGE GROVE AVE", "from_stree": "E 115TH ST", "to_street": "E PERSHING RD"})["street"] == "Cottage Grove Avenue"
    assert stretch({"on_street": "W FULLERTON PKWY", "from_stree": "N LAKE SHORE DR SB", "to_street": "N LECLAIRE AVE"})["from"] == "Lake Shore Drive"


def test_limits_that_say_nothing_are_left_out():
    # objectid 91 (ends at itself), 148 (both ends the same), 153 (none)
    assert stretch({"on_street": "N LA SALLE DR", "from_stree": "N CLARK ST", "to_street": "N LA SALLE DR"}) == {"street": "LaSalle Drive"}
    assert stretch({"on_street": "N RAVENSWOOD AVE", "from_stree": "N RIDGE RD", "to_street": "N RIDGE RD"}) == {"street": "Ravenswood Avenue"}
    assert stretch({"on_street": "WASHINGTON PARK"}) == {"street": "Drives in Washington Park"}


def test_an_unknown_name_stops_the_build():
    with pytest.raises(SystemExit):
        street("LARAMIE")  # objectid 143's "S LARAMIE AVE" without its direction and type
