"""Deploy only ever from main (owner 3 dec (8); proven on branch test/2c-verify-red, run 47115296294): every step in these workflows that
runs a Cloudflare deploy carries `github.ref == 'refs/heads/main'` in its `if:`. A dispatch on another branch may build and check, never
deploy. 2e (deploy.yml/scrape.yml, moval-*, glasgow-*) and 2f (the eleven other deploying workflows) add their files to WORKFLOWS."""
from pathlib import Path

import pytest
import yaml

ROOT = Path(__file__).resolve().parent.parent
WORKFLOWS = ["broomfield-scrape.yml", "broomfield-deploy.yml"]
MAIN_ONLY = "github.ref == 'refs/heads/main'"


def offenders(text: str) -> tuple[int, list[str]]:
    """(number of deploy steps, names of those whose if: lacks the main-only condition or can bypass it)."""
    doc = yaml.safe_load(text)
    steps = [s for job in doc["jobs"].values() for s in job.get("steps", [])
             if "wrangler_deploy_retry" in s.get("run", "") or "wrangler deploy" in s.get("run", "")]
    bad = [s.get("name", "?") for s in steps
           if MAIN_ONLY not in s.get("if", "") or "always()" in s.get("if", "") or "||" in s.get("if", "")]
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
