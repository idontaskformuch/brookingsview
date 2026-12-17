"""scripts/build_chicago_areas.py (A9 C1): display names and slugs from the portal's capitals (real names from igwz-8jzy, 17 Dec 2026)."""
from scripts.build_chicago_areas import display_name, slugify


def test_display_names_from_portal_capitals():
    assert display_name("OHARE") == "O'Hare"
    assert display_name("MCKINLEY PARK") == "McKinley Park"
    assert display_name("GREATER GRAND CROSSING") == "Greater Grand Crossing"
    assert display_name("LOOP") == "Loop"


def test_slugs_c5():
    assert slugify("O'Hare") == "ohare"
    assert slugify("Near North Side") == "near-north-side"
    assert slugify("McKinley Park") == "mckinley-park"


def test_alias_doc_tail_once():
    # C2 (17 Dec 2026): each --aliases run appended the tail again; the committed file held it three times.
    from scripts.build_chicago_areas import ALIAS_DOC_TAIL, alias_doc
    once = "C-3 doc." + ALIAS_DOC_TAIL
    assert alias_doc("C-3 doc.") == once
    assert alias_doc(once) == once
    assert alias_doc("C-3 doc." + ALIAS_DOC_TAIL * 3) == once
