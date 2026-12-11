"""compass.broomfield.org (Broomfield library calendar) disallows us in robots.txt: it is never fetched. Owner 2026-12-11 (p1):
the site may name it as the source of a row built on the owner's own paste (site/src/lib/holiday-page.ts OWNER_PASTE_HOSTS,
evidence in .claude/evidence/), and as a plain link -- but every scraper, fetcher, workflow and config that points at it still
fails here. The site-side half (owner-paste rows allowed, others refused) is site/src/lib/christmas-us.test.ts."""
import json
import re
from pathlib import Path
from urllib.parse import urlparse

ROOT = Path(__file__).resolve().parent.parent
HOST = "compass.broomfield.org"
# Everything that fetches: Python scrapers/scripts/db, the cron worker, the workflows.
CODE_DIRS = ["scrapers", "scripts", "db", "cron-dispatcher/src", ".github/workflows"]
CODE_SUFFIXES = {".py", ".ts", ".mjs", ".js", ".yml", ".yaml", ".sh"}
INERT_KINDS = ("blocked", "unconfirmed")  # never fetched (scrapers/event_sources.py)


def _is_compass(url: str) -> bool:
    host = (urlparse(url.strip()).hostname or "").rstrip(".").lower()
    return host == HOST or host.endswith("." + HOST)


def compass_in_code(files) -> list[tuple[str, int]]:
    """(file, line) of every mention of the host in fetching code, any case."""
    pat = re.compile(re.escape(HOST), re.IGNORECASE)
    hits = []
    for f in files:
        for n, line in enumerate(Path(f).read_text(encoding="utf-8", errors="replace").splitlines(), 1):
            if pat.search(line):
                hits.append((str(f), n))
    return hits


def _code_files():
    for d in CODE_DIRS:
        base = ROOT / d
        if base.exists():
            yield from (p for p in base.rglob("*") if p.is_file() and p.suffix in CODE_SUFFIXES and "__pycache__" not in p.parts)


def _urls(value):
    if isinstance(value, str):
        return [value] if value.lower().startswith(("http://", "https://")) else []
    if isinstance(value, list):
        return [u for v in value for u in _urls(v)]
    return []


def fetchable_compass_in_config(node, path="") -> list[str]:
    """JSON paths of every object that names a compass URL in any field and is not an inert (blocked/unconfirmed, disabled) marker."""
    hits = []
    if isinstance(node, dict):
        names_compass = any(_is_compass(u) for k, v in node.items() if not isinstance(v, (dict,)) for u in _urls(v))
        inert = node.get("kind") in INERT_KINDS and node.get("enabled") is not True
        if names_compass and not inert:
            hits.append(path or "/")
        for k, v in node.items():
            hits += fetchable_compass_in_config(v, f"{path}/{k}")
    elif isinstance(node, list):
        for i, v in enumerate(node):
            hits += fetchable_compass_in_config(v, f"{path}/{i}")
    return hits


def _compass_row():
    cfg = json.loads((ROOT / "configs" / "broomfield_co.json").read_text(encoding="utf-8"))
    return next(s for s in cfg["data_sources"]["events"]["sources"] if s["name"] == "compass")


def test_no_fetching_code_points_at_compass():
    assert compass_in_code(_code_files()) == []


def test_no_config_points_a_fetchable_source_at_compass():
    for cfg in sorted((ROOT / "configs").glob("*.json")):
        assert fetchable_compass_in_config(json.loads(cfg.read_text(encoding="utf-8"))) == [], cfg.name


def test_guards_catch_compass(tmp_path):
    # The real compass row (configs/broomfield_co.json); only the field named in each case is changed.
    row = _compass_row()
    assert fetchable_compass_in_config({"sources": [row]}) == []          # the real row is an inert marker
    no_url = {k: v for k, v in row.items() if k != "url"}
    for case in (
        {**row, "kind": "ical"},
        {**row, "enabled": True},
        {**no_url, "kind": "html_listing_ics", "listing_url": row["url"]},
        {**no_url, "kind": "glasgow_life", "urls": [row["url"]]},
        {**row, "kind": "ical", "url": row["url"].replace(HOST, "COMPASS.Broomfield.ORG.")},
    ):
        assert fetchable_compass_in_config({"sources": [case]}), case
    # A fetcher line naming the real URL, in each kind of fetching file.
    for name in ("fetch.py", "worker.ts", "scrape.yml"):
        f = tmp_path / name
        f.write_text(f'url = "{row["url"].upper()}"\n', encoding="utf-8")
        assert compass_in_code([f]) == [(str(f), 1)]
