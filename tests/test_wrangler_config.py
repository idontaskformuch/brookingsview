"""Worker config pins from the Cloudflare baseline (owner 13 Dec 2026, specs/cloudflare-baseline-c0-report.md).

C0 audit: workers.dev and preview URLs were ON for brookingsview, broomfieldview and morenovalleyview (they bypass the zone WAF
and serve duplicate content), the three US apex custom domains existed only in the dashboard, and viewmedia-election-results
still ran every 10 minutes after its FETCH_UNTIL (2026-11-30). Each test below fails on the config as it was before the fix.
"""
import json
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


def load_jsonc(path: Path) -> dict:
    """JSONC -> dict: drops // and /* */ comments outside strings, then trailing commas."""
    src, out, i, in_str = path.read_text(encoding="utf-8"), [], 0, False
    while i < len(src):
        c = src[i]
        if in_str:
            out.append(c)
            if c == "\\":
                out.append(src[i + 1])
                i += 1
            elif c == '"':
                in_str = False
        elif c == '"':
            in_str = True
            out.append(c)
        elif src.startswith("//", i):
            i = src.find("\n", i)
            i = len(src) if i < 0 else i
            continue
        elif src.startswith("/*", i):
            i = src.index("*/", i) + 2
            continue
        else:
            out.append(c)
        i += 1
    return json.loads(re.sub(r",(\s*[}\]])", r"\1", "".join(out)))


SITE = load_jsonc(ROOT / "site" / "wrangler.jsonc")


def test_site_workers_dev_and_preview_urls_off_for_every_env():
    assert SITE["workers_dev"] is False
    assert SITE["preview_urls"] is False
    for name, env in SITE["env"].items():
        # An env may only override these to False (an override to True would bring the bypass back).
        assert env.get("workers_dev", False) is False, name
        assert env.get("preview_urls", False) is False, name


def test_us_apex_custom_domains_are_declared():
    want = {"brookings": "brookingsview.com", "broomfield": "broomfieldview.com", "moreno_valley": "morenovalleyview.com"}
    for env, domain in want.items():
        routes = SITE["env"][env].get("routes", [])
        assert {"pattern": domain, "custom_domain": True} in routes, env


def test_uk_alias_is_a_zone_redirect_not_a_custom_domain():
    patterns = {r["pattern"] for r in SITE["env"]["glasgow"]["routes"]}
    assert patterns == {"glasgowloop.co.uk", "www.glasgowloop.co.uk"}


def test_election_results_cron_is_off():
    cfg = load_jsonc(ROOT / "election-results" / "wrangler.jsonc")
    assert cfg["triggers"]["crons"] == []
    assert cfg["workers_dev"] is False
