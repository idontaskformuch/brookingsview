"""A6 step 2b (owner 13 Dec): a push deploys a town unless it touches only tests, docs, .claude/ or qa/ files; a change to a config file or
to anything under site/ or scrapers/ always deploys. This runs the four push-deploy workflows' `paths:` lists the way GitHub does
(top to bottom, the LAST matching rule decides; `*` stops at '/', `**` does not, `**/` may match no folder at all).
File lists are real commits (hash named), not written by hand (CLAUDE.md 15). Plain text: the battery's Python has no PyYAML."""
import re
import subprocess
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parent.parent
DEPLOYS = {"deploy.yml": "brookings", "broomfield-deploy.yml": "broomfield", "moval-deploy.yml": "moreno_valley",
           "glasgow-deploy.yml": "glasgow"}
US = ["deploy.yml", "broomfield-deploy.yml", "moval-deploy.yml"]


def rules(wf: str) -> list[str]:
    text = (ROOT / ".github" / "workflows" / wf).read_text(encoding="utf-8")
    block = re.search(r"^    paths:\n((?:      .*\n)+)", text, re.M)
    assert block, f"{wf}: no push paths list"
    return [m[1] for m in re.finditer(r"^      - '([^']+)'", block[1], re.M)]


def _rx(glob: str) -> re.Pattern:
    out, i = "", 0
    while i < len(glob):
        if glob.startswith("**/", i):
            out, i = out + "(?:.*/)?", i + 3
        elif glob.startswith("**", i):
            out, i = out + ".*", i + 2
        elif glob[i] == "*":
            out, i = out + "[^/]*", i + 1
        elif glob[i] == "?":
            out, i = out + "[^/]", i + 1
        else:
            out, i = out + re.escape(glob[i]), i + 1
    return re.compile(out + r"\Z")


def file_matches(patterns: list[str], path: str) -> bool:
    hit = False
    for p in patterns:
        neg = p.startswith("!")
        if _rx(p[1:] if neg else p).match(path):
            hit = not neg
    return hit


def deploys(wf: str, files: list[str]) -> bool:
    pats = rules(wf)
    return any(file_matches(pats, f) for f in files)


SKIP = {  # commit -> its files: pushes like these deploy no town
    "343746fa tests only": ["tests/test_discovery_pilot.py"],
    "ea1465df site test only": ["site/src/lib/venue-category.test.ts"],
    "8b213a07 site test + tests": ["site/src/lib/glasgow-config.test.ts", "tests/test_image_history_write_flag.py",
                                   "tests/test_user_agent.py"],
    "43f161f0 docs": ["CLAUDE.md"],
    "ad709d28 .claude": [".claude/standards.md"],
    "392b5612 .claude + docs": [".claude/standards.md", ".claude/state.md", "CLAUDE.md"],
    "dc64079f qa": ["qa/checks.json"],
    "f8ad0950 qa + tests": ["qa/checks.json", "tests/test_battery_result.py"],
    "03a7bebf qa + site test": ["qa/web/run.mjs", "site/src/lib/qa-checks.test.ts"],
    "72c5be7c docs + site test": ["CLAUDE.md", "site/src/lib/story-description.test.ts"],
    "3ffc6ac7 other workflows only": [".github/workflows/broomfield-workplace-watch-digest.yml",
                                      ".github/workflows/moval-home-sales-digest.yml"],
}
DEPLOY = {  # commit -> its files: pushes like these deploy every town
    "b869afd6 scrapers + tests": ["scrapers/parsers/sdsu_events_v1.py", "tests/test_sdsu_bucket.py"],
    "0f31756a one town's config": ["configs/moreno_valley_ca.json"],
    "a8b0bbf6 site": ["site/src/lib/holiday-guard.ts"],
    "c8eefcc4 site + qa + site test": ["qa/checks.json", "site/src/lib/facility-no-hours.test.ts",
                                       "site/src/pages/facilities/[slug].astro"],
    "3fe23397 requirements": ["requirements.txt"],
    "d9e509d4 scripts": ["scripts/insert_holiday_exceptions_2026.py"],
    "a3400e39 scrapers + country config + migration": ["config/countries/gb.json", "config/countries/us.json",
                                                       "db/migrations/083_traffic_incident_versions.sql",
                                                       "scrapers/parsers/cdot_v1.py", "scrapers/parsers/traffic_v1.py",
                                                       "scrapers/road_key.py", "scrapers/runner.py",
                                                       "scrapers/traffic_versions.py", "tests/test_road_key.py",
                                                       "tests/test_traffic_versions.py"],
}


@pytest.mark.parametrize("wf", DEPLOYS)
@pytest.mark.parametrize("case", SKIP)
def test_tests_docs_notes_qa_only_never_deploy(wf, case):
    assert not deploys(wf, SKIP[case]), f"{wf} deploys on {case}"


@pytest.mark.parametrize("wf", DEPLOYS)
@pytest.mark.parametrize("case", DEPLOY)
def test_code_and_config_pushes_deploy(wf, case):
    assert deploys(wf, DEPLOY[case]), f"{wf} skips {case}"


def test_glasgow_only_site_files_deploy_glasgow_only():
    files = ["site/src/components/legal/gb/CookiesBody.astro", "site/src/components/legal/gb/PrivacyBody.astro",
             "site/src/lib/ga4.test.ts"]  # b02975c5
    assert deploys("glasgow-deploy.yml", files)
    assert [wf for wf in US if deploys(wf, files)] == []


@pytest.mark.parametrize("wf", DEPLOYS)
def test_own_workflow_file_deploys_only_its_town(wf):
    path = f".github/workflows/{wf}"
    assert [w for w in DEPLOYS if deploys(w, [path])] == [wf]


def _tracked(prefixes: tuple[str, ...]) -> list[str]:
    try:
        out = subprocess.run(["git", "ls-files", *prefixes], cwd=ROOT, capture_output=True, text=True, check=True).stdout
    except (OSError, subprocess.CalledProcessError):
        pytest.skip("git not available")
    return out.splitlines()


@pytest.mark.parametrize("wf", DEPLOYS)
def test_every_site_scraper_and_config_file_deploys(wf):
    """The owner's guarantee, over every tracked file: a config file or anything under site/ or scrapers/ deploys (a site test is a
    test; Glasgow-only site files deploy Glasgow, not the US towns)."""
    gb = ("site/src/config/gb/", "site/src/components/legal/gb/")
    pats = rules(wf)
    missed = []
    for f in _tracked(("site", "scrapers", "configs", "config", "requirements.txt", ".python-version")):
        if re.search(r"\.test\.(ts|mjs)$", f) and f.startswith("site/"):
            continue
        if wf in US and (f.startswith(gb) or re.match(r"site/public/assets/images/.*/glasgow-[^/]*$", f)):
            continue
        if not file_matches(pats, f):
            missed.append(f)
    assert missed == [], f"{wf} would not deploy on: {missed[:10]}"
