"""scripts/refresh_postcode_authorities.py (multi-authority A4, owner 2026-12-12). The fixture is two rows cut from the real
postcodes.io bulk answer fetched 2026-12-12 through PoliteFetcher: G51 1QH (glasgow/glasgow-sw-foodbank-ibrox, Glasgow City) and
G4 0RB (a glasgow places row postcodes.io does not know, result null)."""
import json
from datetime import date
from pathlib import Path

from scripts import refresh_postcode_authorities as r

FIX = Path(__file__).parent / "fixtures" / "postcodes_io_bulk_2026-12-12" / "two_rows.json"


def test_normalize_matches_the_site():
    assert r.normalize("g511qh") == "G51 1QH"
    assert r.normalize("Royal Exchange Square, Glasgow G1 3AH") == "G1 3AH"
    assert r.normalize("57006") is None


def test_parse_bulk_takes_admin_district_gss_and_caches_unknown_as_null():
    got = r.parse_bulk(FIX.read_bytes(), "2026-12-12")
    assert got["G51 1QH"] == {"gss": "S12000049", "name": "Glasgow City", "lat": 55.849929, "lon": -4.300626, "checked": "2026-12-12"}
    assert got["G4 0RB"] == {"gss": None, "name": None, "lat": None, "lon": None, "checked": "2026-12-12"}


def test_only_uncached_postcodes_are_looked_up():
    cache = {"postcodes": {"G51 1QH": {"gss": "S12000049", "lat": 55.849929}, "G4 0RB": {"gss": None, "checked": "2026-12-12"}}}
    today = date(2026, 12, 12)
    assert r.to_lookup({"G51 1QH", "G4 0RB", "G1 3AH"}, cache, today=today) == ["G1 3AH"]
    assert r.to_lookup({"G51 1QH", "G4 0RB"}, cache, recheck_unknown=True, today=today) == ["G4 0RB"]


def test_a_postcodes_io_miss_is_asked_again_only_after_90_days():
    # G4 0RB: the real glasgow places postcode postcodes.io did not know on 2026-12-12 (cached gss null, checked that day)
    cache = {"postcodes": {"G4 0RB": {"gss": None, "name": None, "lat": None, "lon": None, "checked": "2026-12-12"}}}
    assert r.to_lookup({"G4 0RB"}, cache, today=date(2027, 3, 12)) == []          # 90 days: not yet
    assert r.to_lookup({"G4 0RB"}, cache, today=date(2027, 3, 13)) == ["G4 0RB"]  # 91 days: asked again


def test_postcodes_are_normalised_before_every_read_and_write(tmp_path):
    # G51 1QH (glasgow/glasgow-sw-foodbank-ibrox) written in the forms a source or a hand edit could give it
    p = tmp_path / "authorities.json"
    p.write_text(json.dumps({"postcodes": {"g511qh": {"gss": "S12000049", "lat": 55.849929}, "not a postcode": {"gss": None}}}),
                 encoding="utf-8")
    cache = r.load_cache(p)
    assert list(cache["postcodes"]) == ["G51 1QH"]
    assert r.to_lookup({"g51  1qh", "G511QH"}, cache, today=date(2026, 12, 12)) == []
    executed = []

    class Cur:
        def execute(self, sql, params=None):
            executed.append(params)
    r.db_upsert(Cur(), {"g511qh": {"gss": "S12000049", "name": "Glasgow City", "lat": 55.849929, "lon": -4.300626,
                                   "checked": "2026-12-12"}})
    assert [e[0] for e in executed] == ["G51 1QH"]
    r.write_cache({"postcodes": {"g4  0rb": {"gss": None}}}, p)
    assert list(json.loads(p.read_text(encoding="utf-8"))["postcodes"]) == ["G4 0RB"]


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


def test_a_cached_postcode_without_a_centroid_is_asked_once_more():
    # G51 1QH as the 12 Dec cache held it (gss + name, no centroid): the venue check needs its coordinates
    cache = {"postcodes": {"G51 1QH": {"gss": "S12000049", "name": "Glasgow City", "checked": "2026-12-12"}}}
    assert r.to_lookup({"G51 1QH"}, cache) == ["G51 1QH"]


def test_the_wanted_file_from_the_build_is_read_and_a_missing_file_is_empty(tmp_path):
    f = tmp_path / "postcodes-wanted.txt"
    f.write_text("SL7 2AE\nsl72ae\nnot a postcode\n", encoding="utf-8")
    assert r.file_postcodes(f) == {"SL7 2AE"}
    assert r.file_postcodes(tmp_path / "absent.txt") == set()


class _Args:
    no_places, recheck_unknown, dry_run, no_lookup = True, False, False, False


class _Fetcher:
    def post(self, url, data):
        class G:
            status, body = 200, FIX.read_bytes()
        return G()


def test_db_store_with_no_database_warns_still_writes_the_workspace_json_and_exits_0(tmp_path, capsys):
    cache_path = tmp_path / "authorities.json"
    cache_path.write_text(json.dumps({"postcodes": {}}), encoding="utf-8")

    def no_db():
        raise RuntimeError("relation \"postcode_lookups\" does not exist")
    assert r.run_db(_Args(), {"G51 1QH"}, fetcher_factory=_Fetcher, get_conn=no_db, cache_path=cache_path) == 0
    assert "::warning::[postcodes]" in capsys.readouterr().out
    assert json.loads(cache_path.read_text(encoding="utf-8"))["postcodes"]["G51 1QH"]["gss"] == "S12000049"


def test_db_store_merges_the_table_and_stores_only_new_lookups(tmp_path):
    from contextlib import contextmanager
    from datetime import date
    executed = []

    class Cur:
        def execute(self, sql, params=None):
            executed.append((sql, params))

        def fetchall(self):
            return [("G4 0RB", None, None, None, None, date(2026, 12, 12))]

    @contextmanager
    def conn():
        class C:
            def cursor(self):
                return Cur()
        yield C()
    cache_path = tmp_path / "authorities.json"
    assert r.run_db(_Args(), {"G51 1QH", "G4 0RB"}, fetcher_factory=_Fetcher, get_conn=conn, cache_path=cache_path) == 0
    upserts = [p for s, p in executed if "insert into postcode_lookups" in s]
    # G4 0RB came from the table (unknown, not re-asked); the fixture answer holds both, both are stored as found
    assert [u[0] for u in upserts] == ["G4 0RB", "G51 1QH"]
    merged = json.loads(cache_path.read_text(encoding="utf-8"))["postcodes"]
    assert merged["G51 1QH"]["lat"] == 55.849929
