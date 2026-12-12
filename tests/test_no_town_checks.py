"""Multi-authority A5d (owner 2026-12-12): what a town does is config (configs/<town>.json), never a
`town_id == "<town>"` check in the Python. This fails on any new one outside tests/. The site has the same
guard (site/src/lib/town-check-guard.test.ts)."""
import json
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SKIP_DIRS = {"tests", "node_modules", ".venv", "venv", "scratch_tmp", "site", ".git", ".claude", "__pycache__"}
TOWN = r"""["'](?:brookings_sd|moreno_valley_ca|broomfield_co|glasgow)["']"""
CHECK = re.compile(rf"""\btown_id\s*[!=]=\s*["']|{TOWN}\s*[!=]=\s*[\w.\[\]"']*town_id\b""")


def _py_files():
    for p in ROOT.rglob("*.py"):
        if not SKIP_DIRS.intersection(p.relative_to(ROOT).parts):
            yield p


def test_pattern_finds_what_it_should():
    assert CHECK.search('if town_id == "brookings_sd":')
    assert CHECK.search("country = 'gb' if e.town_id == 'glasgow' else 'us'")
    assert CHECK.search('if "glasgow" == cfg["town_id"]:')
    assert not CHECK.search('town_id = cfg["town_id"]')
    assert not CHECK.search("WHERE town_id = %s")


def test_no_town_checks_in_python():
    hits = []
    for p in _py_files():
        for i, line in enumerate(p.read_text(encoding="utf-8").splitlines(), 1):
            if not line.lstrip().startswith("#") and CHECK.search(line):
                hits.append(f"{p.relative_to(ROOT).as_posix()}:{i}: {line.strip()}")
    assert hits == [], "use the town's config (configs/<town>.json) instead:\n" + "\n".join(hits)


def test_brookings_library_venue_default_is_config():
    # Was publish.py `town_id == "brookings_sd"` (A5 inventory P1): the same one source, the same venue.
    cfg = json.loads((ROOT / "configs" / "brookings_sd.json").read_text(encoding="utf-8"))
    defaults = {s["name"]: s["venue_default"] for s in cfg["data_sources"]["events"]["sources"] if s.get("venue_default")}
    assert defaults == {"library": "Brookings Public Library"}
    for town in ("moreno_valley_ca", "broomfield_co", "glasgow"):
        other = json.loads((ROOT / "configs" / f"{town}.json").read_text(encoding="utf-8"))
        sources = ((other.get("data_sources") or {}).get("events") or {}).get("sources") or []
        assert not any(s.get("venue_default") for s in sources), town


def test_help_card_country_comes_from_config():
    # Was help_sources.py `"gb" if e.town_id == "glasgow" else "us"` (A5 inventory P2).
    from scrapers.help_sources import town_country
    assert {t: town_country(t) for t in ("brookings_sd", "moreno_valley_ca", "broomfield_co", "glasgow")} == {
        "brookings_sd": "us", "moreno_valley_ca": "us", "broomfield_co": "us", "glasgow": "gb",
    }
