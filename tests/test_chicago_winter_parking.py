"""/winter-parking-ban/ (owner 26 Dec 2026): the city's street names in words. Rows: Data Portal i6k4-giaj and mcad-r2g5, 26 Dec 2026, by objectid."""
import pytest

from scripts.build_chicago_winter_parking import corrected, stretch, street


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


def test_the_106th_street_row_is_corrected_only_as_long_as_it_is_that_row():
    # mcad-r2g5 objectid 108, first and last point of its line; the second row has the latitude of 103rd Street (objectid 138)
    row = {"objectid": "108", "on_street": "E 103RD ST", "the_geom": {"coordinates": [[[-87.5596, 41.7028], [-87.5245, 41.7027]]]}}
    assert corrected("mcad-r2g5", row)["on_street"] == "E 106TH ST"
    assert corrected("i6k4-giaj", row) == row
    with pytest.raises(SystemExit):
        corrected("mcad-r2g5", {**row, "the_geom": {"coordinates": [[[-87.5597, 41.7082]]]}})
