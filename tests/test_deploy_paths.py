"""A6 step 2b (owner 13 Dec): a push deploys a town unless it touches only tests, docs, .claude/, qa/, sports/ or cron-dispatcher/
files (the last two are never read by the build or the deploy job: test_deploy_job_reads_below); a change to a config file or
to anything under site/ or scrapers/ always deploys. This runs the six push-deploy workflows' `paths:` lists the way GitHub does
(top to bottom, the LAST matching rule decides; `*` stops at '/', `**` does not, `**/` may match no folder at all).
File lists are real commits (hash named), not written by hand (CLAUDE.md 15). Plain text: the battery's Python has no PyYAML."""
import ast
import re
import subprocess
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parent.parent
DEPLOYS = {"deploy.yml": "brookings", "broomfield-deploy.yml": "broomfield", "moval-deploy.yml": "moreno_valley",
           "glasgow-deploy.yml": "glasgow", "chicago-deploy.yml": "chicago",
           "manchester-deploy.yml": "greater_manchester"}  # chicago push trigger: owner 19 Dec 2026 (C4)
US = ["deploy.yml", "broomfield-deploy.yml", "moval-deploy.yml", "chicago-deploy.yml"]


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
    # never read by the build or the deploy job (owner 13 Dec; evidence: test_deploy_job_reads_below)
    "418dd4c0 sports + tests": ["sports/runner.py", "tests/test_sports_runner_report.py"],
    "e8b76296 cron-dispatcher": ["cron-dispatcher/src/weather/metoffice.ts", "cron-dispatcher/src/weather/refresh.ts",
                                 "cron-dispatcher/test/weather.test.ts"],
    "b737653c cron-dispatcher lockfile": ["cron-dispatcher/package-lock.json"],
}
DEPLOY = {  # commit -> its files: pushes like these deploy every town
    "b869afd6 scrapers + tests": ["scrapers/parsers/sdsu_events_v1.py", "tests/test_sdsu_bucket.py"],
    "0f31756a one town's config": ["configs/moreno_valley_ca.json"],
    "a8b0bbf6 site": ["site/src/lib/holiday-guard.ts"],
    "c8eefcc4 site + qa + site test": ["qa/checks.json", "site/src/lib/facility-no-hours.test.ts",
                                       "site/src/pages/facilities/[slug].astro"],
    "3fe23397 requirements": ["requirements.txt"],
    "d9e509d4 scripts": ["scripts/insert_holiday_exceptions_2026.py"],
    "409d3451 ai_pipeline + qa + tests": ["ai_pipeline/publish.py", "ai_pipeline/venue_registry.py", "qa/checks.json",
                                          "tests/test_venue_registry.py"],  # a build check scans ai_pipeline/
    "4f724ce8 db + tests": ["db/db.py", "tests/test_db_write_guard.py"],  # every deploy's report steps import db.db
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


def _closure(mods: list[str]) -> set[str]:
    """Every in-repo module the given modules import, at any depth (function-level imports included)."""
    def src(mod):
        p = ROOT.joinpath(*mod.split("."))
        return next((f for f in (p.with_suffix(".py"), p / "__init__.py") if f.exists()), None)
    seen, stack = set(), list(mods)
    while stack:
        m = stack.pop()
        f = src(m)
        if m in seen or not f:
            continue
        seen.add(m)
        pkg = m if f.name == "__init__.py" else m.rpartition(".")[0]
        for n in ast.walk(ast.parse(f.read_text(encoding="utf-8"))):
            if isinstance(n, ast.Import):
                stack += [a.name for a in n.names]
            elif isinstance(n, ast.ImportFrom):
                base = n.module or ""
                if n.level:
                    parts = pkg.split(".")[: len(pkg.split(".")) - n.level + 1]
                    base = ".".join(parts + ([base] if base else []))
                stack += [base] + [f"{base}.{a.name}" for a in n.names]
                stack += [".".join(base.split(".")[:i]) for i in range(1, base.count(".") + 1)]
    return seen


@pytest.mark.parametrize("wf", DEPLOYS)
def test_deploy_job_reads_below(wf):
    """The evidence for the skip rules: what the deploy job runs (its own `python -m` steps and those of the shell scripts it calls,
    the build checks verify_dist.sh runs) reaches neither sports/ nor cron-dispatcher/; it imports db/ and scans ai_pipeline/
    (verify_no_schedule_time.mjs), so those two keep deploying."""
    text = (ROOT / ".github" / "workflows" / wf).read_text(encoding="utf-8")
    shells = re.findall(r"bash (?:\.\./)?(scripts/[\w_]+\.sh)", text)
    shells += re.findall(r"bash \S*?(scripts/[\w_]+\.sh)", (ROOT / "scripts" / "build_verify.sh").read_text(encoding="utf-8"))
    for sh in shells:
        text += (ROOT / sh).read_text(encoding="utf-8")
    mods = re.findall(r"python -m (scripts\.\w+)", text)
    assert "scripts.verify_run_report" in mods and "scripts.indexnow" in mods, (wf, mods)
    tops = {m.split(".")[0] for m in _closure(mods)}
    assert tops & {"sports", "cron-dispatcher", "ai_pipeline"} == set(), (wf, tops)
    assert "db" in tops and deploys(wf, ["db/db.py"]), (wf, tops)  # verify_run_report + check_deployed_content import db.db
    checks = re.findall(r'node "\$here/(verify_\w+\.mjs)"', (ROOT / "scripts" / "verify_dist.sh").read_text(encoding="utf-8"))
    assert len(checks) > 10
    js = "".join((ROOT / "scripts" / c).read_text(encoding="utf-8") for c in checks)
    assert "'ai_pipeline'" in js and deploys(wf, ["ai_pipeline/publish.py"])
    for folder in ("sports", "cron-dispatcher"):
        assert f"'{folder}'" not in js and f"{folder}/" not in js.replace("/sports/", ""), (wf, folder)


def test_british_site_files_deploy_the_british_towns_only():
    files = ["site/src/components/legal/gb/CookiesBody.astro", "site/src/components/legal/gb/PrivacyBody.astro",
             "site/src/lib/ga4.test.ts"]  # b02975c5
    assert deploys("glasgow-deploy.yml", files) and deploys("manchester-deploy.yml", files)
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
