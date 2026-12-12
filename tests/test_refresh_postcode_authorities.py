"""scripts/refresh_postcode_authorities.py (multi-authority A4, owner 2026-12-12). The fixture is two rows cut from the real
postcodes.io bulk answer fetched 2026-12-12 through PoliteFetcher: G51 1QH (glasgow/glasgow-sw-foodbank-ibrox, Glasgow City) and
G4 0RB (a glasgow places row postcodes.io does not know, result null)."""
import json
from pathlib import Path

from scripts import refresh_postcode_authorities as r

FIX = Path(__file__).parent / "fixtures" / "postcodes_io_bulk_2026-12-12" / "two_rows.json"


def test_normalize_matches_the_site():
    assert r.normalize("g511qh") == "G51 1QH"
    assert r.normalize("Royal Exchange Square, Glasgow G1 3AH") == "G1 3AH"
    assert r.normalize("57006") is None


def test_parse_bulk_takes_admin_district_gss_and_caches_unknown_as_null():
    got = r.parse_bulk(FIX.read_bytes(), "2026-12-12")
    assert got["G51 1QH"] == {"gss": "S12000049", "name": "Glasgow City", "checked": "2026-12-12"}
    assert got["G4 0RB"] == {"gss": None, "name": None, "checked": "2026-12-12"}


def test_only_uncached_postcodes_are_looked_up():
    cache = {"postcodes": {"G51 1QH": {"gss": "S12000049"}, "G4 0RB": {"gss": None}}}
    assert r.to_lookup({"G51 1QH", "G4 0RB", "G1 3AH"}, cache) == ["G1 3AH"]
    assert r.to_lookup({"G51 1QH", "G4 0RB"}, cache, recheck_unknown=True) == ["G4 0RB"]


def test_lookup_posts_batches_of_at_most_100_through_the_fetcher():
    class F:
        def __init__(self):
            self.calls = []

        def post(self, url, data):
            self.calls.append((url, list(data["postcodes"])))

            class G:
                status, body = 200, json.dumps({"status": 200, "result": []}).encode()
            return G()
    f = F()
    r.lookup([f"G{i} 1AA" for i in range(1, 251)], f, "2026-12-12")
    assert [len(c[1]) for c in f.calls] == [100, 100, 50]
    assert {c[0] for c in f.calls} == {"https://api.postcodes.io/postcodes"}


def test_the_committed_cache_holds_glasgow_city_for_the_glasgow_places():
    cache = json.loads(r.CACHE.read_text(encoding="utf-8"))
    assert cache["postcodes"]["G51 1QH"]["gss"] == "S12000049"
    assert "Office for National Statistics" in cache["_source"]
