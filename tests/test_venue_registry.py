"""Regression tests for Event JSON-LD venue resolution (see
ai_pipeline/venue_registry.py and NEEDS-HUMAN-REVIEW.md, "Event JSON-LD
venue resolution & emission rules"). Pure logic only -- normalize_venue(),
resolve_venue(), is_virtual(), has_resolved_address() take plain dicts/
strings, no DB connection.
"""
from ai_pipeline.venue_registry import (
    has_resolved_address, is_virtual, normalize_venue, resolve_venue,
)

MAIN_LIBRARY = {
    "slug": "main-library", "name": "Moreno Valley Public Library — Main Branch",
    "street_address": "25480 Alessandro Blvd", "postal_code": "92553",
}
CITY_HALL_NO_ADDRESS = {
    "slug": "city-hall", "name": "Moreno Valley City Hall",
    "street_address": None, "postal_code": None,
}
REGISTRY = {
    "main library": MAIN_LIBRARY,
    "main branch moreno valley public library": MAIN_LIBRARY,
    "moreno valley city hall": CITY_HALL_NO_ADDRESS,
}


def test_normalize_strips_address_tail_after_first_comma():
    # Real scraped shape: "Name,Street, City, ST ZIP, USA"
    raw = "Main Library,25480 Alessandro Blvd, Moreno Valley, CA 92553, USA"
    assert normalize_venue(raw) == "main library"


def test_normalize_is_case_and_whitespace_insensitive():
    assert normalize_venue("  MAIN   Library  ") == "main library"


def test_normalize_none_or_blank_returns_none():
    assert normalize_venue(None) is None
    assert normalize_venue("   ") is None


def test_normalize_strips_label_prefix():
    assert normalize_venue("MAIN LIBRARY: Community Room, 25480 Alessandro Blvd") == "community room"


def test_normalize_ignores_leading_the_ampersand_punctuation_and_case():
    # Owner 5 dec p4. Real rows: sdsu_events location "The Oscar Larson Performing Arts Center" vs places
    # oscar-larson-performing-arts-center "Oscar Larson Performing Arts Center"; sdsu_events "McCrory Gardens Education and
    # Visitor Center" vs mccrory-gardens alias "McCrory Gardens Education & Visitor Center" (data/facilities/brookings_sd.json).
    assert normalize_venue("The Oscar Larson Performing Arts Center") == normalize_venue("Oscar Larson Performing Arts Center")
    assert normalize_venue("McCrory Gardens Education and Visitor Center") == normalize_venue("McCrory Gardens Education & Visitor Center")
    # places briggs-library "Hilton M. Briggs Library": the dot is punctuation
    assert normalize_venue("Hilton M. Briggs Library") == "hilton m briggs library"
    # "the" inside a name stays
    assert normalize_venue("Holiday Market at the Ag Heritage Museum") == "holiday market at the ag heritage museum"


def test_normalize_hyphen_becomes_space():
    # Owner 5 dec. Real row: venue_review_queue id=439 (moreno_valley_ca), raw_examples
    # "San Bernardino and Riverside County Valleys-The Inland Empire"; 735d61ad gave "...valleysthe inland empire".
    assert (
        normalize_venue("San Bernardino and Riverside County Valleys-The Inland Empire")
        == "san bernardino and riverside county valleys the inland empire"
    )


# Owner 5 dec: the pipeline closes open queue rows that now match a place. Real rows: venue_review_queue id=361
# (brookings_sd, key queued as "children’s museum of south dakota" before 735d61ad) vs places childrens-museum-of-south-dakota
# "Children's Museum of South Dakota"; id=479 (glasgow) "mitchell library" vs places the-mitchell-library "The Mitchell
# Library"; id=425 (brookings_sd) "mosaic wine bar and small plates" has no place and stays open.
def _registry_from_places(*places):
    reg = {}
    for slug, name in places:
        reg[normalize_venue(name)] = {"slug": slug, "name": name}
    return reg


def test_queue_rows_now_resolving_matches_old_and_new_keys():
    from ai_pipeline.venue_registry import queue_rows_now_resolving
    brookings = _registry_from_places(("childrens-museum-of-south-dakota", "Children's Museum of South Dakota"))
    rows = [(361, "children’s museum of south dakota"), (425, "mosaic wine bar and small plates")]
    assert queue_rows_now_resolving(rows, brookings) == [
        (361, "children’s museum of south dakota", "childrens-museum-of-south-dakota")]
    glasgow = _registry_from_places(("the-mitchell-library", "The Mitchell Library"))
    assert queue_rows_now_resolving([(479, "mitchell library")], glasgow) == [
        (479, "mitchell library", "the-mitchell-library")]


class _FakeCursor:
    def __init__(self, open_rows):
        self.open_rows, self.executed = open_rows, []

    def __enter__(self):
        return self

    def __exit__(self, *a):
        return False

    def execute(self, sql, params):
        self.executed.append((" ".join(sql.split()), params))

    def fetchall(self):
        return self.open_rows


class _FakeConn:
    def __init__(self, open_rows):
        self.cur = _FakeCursor(open_rows)

    def cursor(self):
        return self.cur


def test_close_resolved_queue_rows_updates_only_matching_open_rows():
    from ai_pipeline.venue_registry import close_resolved_queue_rows
    conn = _FakeConn([(361, "children’s museum of south dakota"), (425, "mosaic wine bar and small plates")])
    reg = _registry_from_places(("childrens-museum-of-south-dakota", "Children's Museum of South Dakota"))
    closed = close_resolved_queue_rows(conn, "brookings_sd", reg)
    assert closed == [(361, "children’s museum of south dakota", "childrens-museum-of-south-dakota")]
    select, update = conn.cur.executed
    assert "NOT resolved" in select[0] and select[1] == ("brookings_sd",)
    assert update[0].startswith("UPDATE venue_review_queue SET resolved = true") and update[1] == ([361],)


def test_close_resolved_queue_rows_writes_nothing_without_a_match_or_registry():
    from ai_pipeline.venue_registry import close_resolved_queue_rows
    conn = _FakeConn([(425, "mosaic wine bar and small plates")])
    reg = _registry_from_places(("childrens-museum-of-south-dakota", "Children's Museum of South Dakota"))
    assert close_resolved_queue_rows(conn, "brookings_sd", reg) == []
    assert len(conn.cur.executed) == 1  # the SELECT only
    empty = _FakeConn([(361, "children’s museum of south dakota")])
    assert close_resolved_queue_rows(empty, "brookings_sd", {}) == []  # meetings: no registry, no query
    assert empty.cur.executed == []


def test_publish_table_closes_resolving_queue_rows():
    # The call site: publish_table loads the events registry and closes resolving rows, logging each one.
    from pathlib import Path
    src = Path(__file__).resolve().parents[1].joinpath("ai_pipeline", "publish.py").read_text(encoding="utf-8")
    body = src.split("def publish_table(", 1)[1]
    assert "close_resolved_queue_rows(conn, town_id, venue_registry)" in body
    assert "VENUE-QUEUE closed" in body


def test_ts_twin_has_the_same_steps():
    # site/src/lib/db.ts normalizeVenue must stay the same algorithm (no cross-language module; see its docstring)
    from pathlib import Path
    ts = Path(__file__).resolve().parents[1].joinpath("site", "src", "lib", "db.ts").read_text(encoding="utf-8")
    body = ts.split("export function normalizeVenue", 1)[1].split("\n}", 1)[0]
    for step in (".replace(/&/g, ' and ')", ".replace(/-/g, ' ')", ".replace(/[^\\p{L}\\p{N}\\s]/gu, '')", ".replace(/^the /, '')"):
        assert step in body, step


def test_resolve_matches_exact_alias():
    raw = "Main Library,25480 Alessandro Blvd, Moreno Valley, CA 92553, USA"
    assert resolve_venue(REGISTRY, raw) == MAIN_LIBRARY


def test_resolve_matches_alternate_alias_for_same_facility():
    raw = "Main Branch Moreno Valley Public Library,25480 Alessandro Blvd, Moreno Valley, CA 92553, USA"
    assert resolve_venue(REGISTRY, raw) == MAIN_LIBRARY


def test_resolve_returns_none_for_unknown_venue():
    # A real observed case: a third-party host with a real street address in
    # the source string, but not in our curated (hand-verified) registry --
    # must NOT resolve just because it looks address-shaped.
    raw = "Building Up Lives Foundation,23185 Hemlock Ave suite a, Moreno Valley, CA 92557, USA"
    assert resolve_venue(REGISTRY, raw) is None


def test_resolve_returns_none_for_garbage_venue_string():
    # Real observed case: NWS weather-zone lists leaking into the venue
    # field from an unrelated source -- must never resolve to a facility.
    raw = "Coachella Valley; San Diego County Deserts; San Gorgonio Pass Near Banning"
    assert resolve_venue(REGISTRY, raw) is None


def test_is_virtual_detects_known_keywords():
    assert is_virtual("Zoom Meeting Room") is True
    assert is_virtual(None, "Join us for this online storytime via Zoom") is True


def test_is_virtual_false_for_physical_venue():
    assert is_virtual("Main Library,25480 Alessandro Blvd, Moreno Valley, CA 92553, USA") is False


def test_is_virtual_whole_text_online():
    """Owner 2026-12-03 (2): BERC's LOCATION "Online" (berc dry run 3 dec, "Veteran Friendly Employer Certification" 16 Dec) is a
    virtual venue, so publish.py does not queue it for venue review; "online" inside a longer text is not enough."""
    assert is_virtual("Online") is True
    assert is_virtual(" online ") is True
    assert is_virtual("Online Storytime") is False
    assert is_virtual("Moreno Valley Business & Employment Resource  Center, 12625 Frederick St., Moreno Valley, 92553, United States") is False


def test_has_resolved_address_requires_both_fields():
    assert has_resolved_address(MAIN_LIBRARY) is True
    assert has_resolved_address(CITY_HALL_NO_ADDRESS) is False
    assert has_resolved_address(None) is False
