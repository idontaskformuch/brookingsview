"""Deploy only ever from main (owner 3 dec (8); proven on branch test/2c-verify-red, run 47115296294): every step in these workflows that
runs a Cloudflare deploy carries `github.ref == 'refs/heads/main'` in its `if:`. A dispatch on another branch may build and check, never
deploy. 2e (deploy.yml/scrape.yml, moval-*, glasgow-*) and 2f (the eleven other deploying workflows) add their files to WORKFLOWS."""
import re
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parent.parent
WORKFLOWS = ["broomfield-scrape.yml", "broomfield-deploy.yml", "scrape.yml", "deploy.yml", "moval-scrape.yml", "moval-deploy.yml",
             "glasgow-scrape.yml", "glasgow-deploy.yml", "chicago-deploy.yml", "manchester-scrape.yml", "manchester-deploy.yml",
             "closure-watch-morning.yml", "moval-closure-watch-morning.yml", "weekly-roundup.yml", "broomfield-weekly-roundup.yml",
             "moval-weekly-roundup.yml", "brookings-sports.yml", "moval-sports-digest.yml", "brookings-university-digest.yml",
             "moval-workplace-watch-digest.yml"]
MAIN_ONLY = "github.ref == 'refs/heads/main'"


def _steps(text: str) -> list[str]:
    """Each step's text block (a line '      - ' at step indent starts one). Plain text: the battery's Python has no PyYAML."""
    lines = text.splitlines()
    starts = [i for i, l in enumerate(lines) if re.match(r"^\s{6}- ", l)]
    return ["\n".join(lines[a:b]) for a, b in zip(starts, starts[1:] + [len(lines)])]


def offenders(text: str) -> tuple[int, list[str]]:
    """(number of deploy steps, names of those whose if: lacks the main-only condition or can bypass it)."""
    steps = [s for s in _steps(text) if re.search(r"^\s*run:.*(wrangler_deploy_retry|wrangler deploy)", s, re.M)]
    bad = []
    for s in steps:
        cond = (re.search(r"^\s{8}if:\s*(.*)$", s, re.M) or [None, ""])[1]
        if MAIN_ONLY not in cond or "always()" in cond or "||" in cond:
            name = re.search(r"name:\s*(.*)", s)
            bad.append(name[1].strip() if name else "?")
    return len(steps), bad


@pytest.mark.parametrize("wf", WORKFLOWS)
def test_every_deploy_step_runs_only_from_main(wf):
    n, bad = offenders((ROOT / ".github" / "workflows" / wf).read_text(encoding="utf-8"))
    assert n >= 1, f"{wf}: no deploy step found (renamed? update this test)"
    assert bad == [], f"{wf}: deploys without {MAIN_ONLY}: {bad}"


def test_the_check_catches_a_deploy_step_without_the_condition():
    """Regression fixture: broomfield-deploy.yml's deploy step as it was before this commit (no if:)."""
    before = ("jobs:\n  deploy:\n    steps:\n      - name: Deploy to Cloudflare Workers (Broomfield)\n"
              "        working-directory: site\n        run: bash ../scripts/wrangler_deploy_retry.sh --env broomfield\n")
    assert offenders(before) == (1, ["Deploy to Cloudflare Workers (Broomfield)"])
    scrape_before = before.replace("        working-directory", "        if: steps.changed.outputs.changed == 'true'\n        working-directory")
    assert offenders(scrape_before)[1] == ["Deploy to Cloudflare Workers (Broomfield)"]
    bypass = before.replace("        working-directory", f"        if: always() || {MAIN_ONLY}\n        working-directory")
    assert offenders(bypass)[1] == ["Deploy to Cloudflare Workers (Broomfield)"]
