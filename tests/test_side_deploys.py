"""Every workflow that deploys a site builds through scripts/build_verify.sh and alerts (QA ci.side-deploys-check); the two closure mornings
deploy on red anyway, unless the fault is in the closures (QA build.closures-page). Owner 25 Dec 2026."""
import json
import os
import re
import shutil
import subprocess
from pathlib import Path

import pytest

from scripts import verify_run_report as vr

ROOT = Path(__file__).resolve().parent.parent
WORKFLOWS = ROOT / ".github" / "workflows"
BASH = shutil.which("bash")
CLOSURE_MORNINGS = {"closure-watch-morning.yml", "moval-closure-watch-morning.yml"}
DEPLOYING = sorted(p.name for p in WORKFLOWS.glob("*.yml") if "wrangler_deploy_retry.sh" in p.read_text(encoding="utf-8"))
TOWN_OF_ENV = {"brookings": "brookings_sd", "moreno_valley": "moreno_valley_ca", "broomfield": "broomfield_co", "glasgow": "glasgow",
               "chicago": "chicago_il", "manchester": "greater_manchester"}


def test_the_list_is_the_deploying_workflows():
    assert len(DEPLOYING) >= 19 and CLOSURE_MORNINGS < set(DEPLOYING)


@pytest.mark.parametrize("wf", DEPLOYING)
def test_a_deploy_is_built_checked_and_reported(wf):
    text = (WORKFLOWS / wf).read_text(encoding="utf-8")
    env = re.search(r"wrangler_deploy_retry\.sh --env (\S+)", text)[1]
    town = TOWN_OF_ENV[env]
    i_build = text.index(f"run: bash ../scripts/build_verify.sh {town}")
    i_deploy = text.index("run: bash ../scripts/wrangler_deploy_retry.sh")
    i_report = text.index(f"python -m scripts.verify_run_report --town {town} --workflow {wf.removesuffix('.yml')}")
    assert i_build < i_deploy and i_build < i_report
    assert "run: npx astro build" not in text and "run: bash ../scripts/build_retry.sh" not in text
    assert "ALERT_WEBHOOK:" in text and "VERIFY_OUTCOME_FILE:" in text and "RUN_T0=" in text
    report = text[text.rindex("- name:", 0, i_report):i_report]
    assert "if: always()" in report
    deploy = text[text.rindex("- name:", 0, i_deploy):i_deploy]
    assert "always()" not in deploy and "continue-on-error" not in deploy
    assert ("DEPLOY_UNLESS_FAULT: node ../scripts/closures_fault.mjs" in text) == (wf in CLOSURE_MORNINGS)


def _fault(tmp_path, output):
    f = tmp_path / "out.txt"
    f.write_text(output, encoding="utf-8")
    r = subprocess.run(["node", str(ROOT / "scripts" / "closures_fault.mjs"), str(f)], capture_output=True, text=True, encoding="utf-8")
    return r.returncode, r.stdout


OK = "verify_closures_page: ok (brookings_sd)\n[verify] ok: closures-page\n"


def test_a_fault_on_another_page_does_not_stop_the_closures(tmp_path):
    # the lines of verify_event_jsonld_on_page.mjs on Broomfield's build of 25 Dec 2026, and a link that stands on /closures/ only
    other = ('verify_event_jsonld_on_page: 1 problem(s)\n  /tonight/: "Madam X" (2026-12-27T05:00:00Z) is in the JSON-LD and not on the page\n'
             "[verify] RED: event-jsonld-on-page\n")
    link = "[internal-links] /month/2026-11/ linked from 2 page(s): /closures/ /today/\n[verify] RED: internal-links\n"
    nav = "[nav-links] brookings_sd: /open-late/ (not built) in \"Open late\", e.g. on /closures/\n[verify] RED: nav-links\n"
    assert _fault(tmp_path, other + link + nav + OK)[0] == 0


@pytest.mark.parametrize("lines", [
    "/closures/ has no status line\nverify_closures_page: 1 problem(s) (brookings_sd)\n[verify] RED: closures-page\n",
    "FAIL: 1 of 300 pages have no component CSS (no <style>, no /_astro/*.css):\n/closures/\n[verify] RED: page-css\n" + OK,
    "[internal-links] /closures/ linked from 300 page(s): / /today/\n[verify] RED: internal-links\n" + OK,
    "verify_stub_redirects: x has redirect stubs the Worker would serve as 200: /a/, /closures/\n[verify] RED: stub-redirects\n" + OK,
    "[verify] RED: page-css\n",  # closures-page never ran: nothing is known about the page
])
def test_a_fault_in_the_closures_stops_the_deploy(tmp_path, lines):
    assert _fault(tmp_path, lines)[0] == 1


def _build_verify(tmp_path, output, build="true"):
    v = tmp_path / "v.sh"
    (tmp_path / "said.txt").write_text(output, encoding="utf-8")
    v.write_text(f'cat "{(tmp_path / "said.txt").as_posix()}"; echo "tonight-check" > "$VERIFY_FAILED_FILE"; exit 1\n')
    out = tmp_path / "o.jsonl"
    env = dict(os.environ, BUILD_CMD=build, VERIFY_CMD=f"bash {v.as_posix()}", VERIFY_OUTCOME_FILE=out.as_posix(),
               DEPLOY_UNLESS_FAULT=f"node {(ROOT / 'scripts' / 'closures_fault.mjs').as_posix()}")
    r = subprocess.run([BASH, (ROOT / "scripts" / "build_verify.sh").as_posix(), "brookings_sd"], env=env, capture_output=True, text=True, encoding="utf-8")
    return r.returncode, json.loads(out.read_text())["outcome"], out


@pytest.mark.skipif(BASH is None, reason="bash not available")
def test_the_closure_morning_deploys_and_alerts(tmp_path):
    rc, outcome, out = _build_verify(tmp_path, "/tonight/: x\n[verify] RED: tonight-check\n" + OK)
    assert (rc, outcome) == (0, "red-twice-deployed")
    active = vr.active_for(vr.last_outcome(out, "brookings_sd"), "brookings_sd", "closure-watch-morning", "main", "URL")
    [msg] = active.values()
    assert "deployed anyway" in msg and "tonight-check" in msg and "no deploy" not in msg


@pytest.mark.skipif(BASH is None, reason="bash not available")
def test_it_stops_on_a_closures_fault_and_on_a_failed_build(tmp_path):
    a, b = tmp_path / "a", tmp_path / "b"
    a.mkdir(); b.mkdir()
    assert _build_verify(a, "/closures/\n[verify] RED: page-css\n" + OK)[:2] == (1, "red-twice")
    assert _build_verify(b, OK, build="false")[:2] == (1, "build-failed")


@pytest.mark.parametrize("html,ok", [
    ('<style></style><h1>School closures</h1><h2 class="x" data-closure-status>No closure has been announced.</h2>', True),
    ('<style></style><h1>School closures</h1><h2 class="x" data-closure-status> </h2>', False),
    ('<meta http-equiv="refresh" content="0;url=/">', False),
    (None, False),
])
def test_closures_page(tmp_path, html, ok):
    if html is not None:
        (tmp_path / "closures").mkdir()
        (tmp_path / "closures" / "index.html").write_text(html, encoding="utf-8")
    run = lambda town: subprocess.run(["node", str(ROOT / "scripts" / "verify_closures_page.mjs"), str(tmp_path), town], capture_output=True).returncode
    assert (run("brookings_sd") == 0) is ok
    assert run("broomfield_co") == 0  # no Closure Watch there
