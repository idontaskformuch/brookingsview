"""tm_events T3 (.claude/specs/tm-events-design.md, "Job vs step" + Concurrency, owner 13 Dec): each of the four scrape workflows has
the Ticketmaster fetch + ingest as its OWN job, with no `needs:` (it starts at workflow start, in parallel with the scrape job, so the
morning builds read a fresh run) and `concurrency: {group: tm-<town_id>, cancel-in-progress: false}` (two runs for one town never
overlap; a manual scrape during the scheduled one waits). Plain text parsing: the battery's Python has no PyYAML."""
import re
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parent.parent
WORKFLOWS = {"scrape.yml": "brookings_sd", "glasgow-scrape.yml": "glasgow", "broomfield-scrape.yml": "broomfield_co",
             "moval-scrape.yml": "moreno_valley_ca", "chicago-scrape.yml": "chicago_il", "manchester-scrape.yml": "greater_manchester"}
INGEST = "python -m scrapers.tm_ingest"
FETCH = "scripts/tm-fetch.ts"


def jobs(text: str) -> dict[str, str]:
    """Top-level jobs (2-space key under jobs:) -> their text block."""
    lines = text.replace("\r\n", "\n").split("\n")
    start = next(i for i, l in enumerate(lines) if l.rstrip() == "jobs:")
    out, name, buf = {}, None, []
    for l in lines[start + 1:]:
        m = re.match(r"^  ([A-Za-z_][\w-]*):\s*$", l)
        if m:
            if name:
                out[name] = "\n".join(buf)
            name, buf = m[1], []
        elif re.match(r"^\S", l):  # a later top-level key ends jobs:
            break
        elif name:
            buf.append(l)
    if name:
        out[name] = "\n".join(buf)
    return out


def problems(text: str, town: str) -> list[str]:
    tm = [n for n, body in jobs(text).items() if INGEST in body]
    if len(tm) != 1:
        return [f"expected exactly one job running {INGEST}, found {tm}"]
    body = jobs(text)[tm[0]]
    bad = []
    if re.search(r"^    needs:", body, re.M):
        bad.append(f"job {tm[0]} has needs: (it must start at workflow start)")
    if not re.search(rf"^    concurrency:\n      group: tm-{re.escape(town)}\s*\n      cancel-in-progress: false\s*$", body, re.M):
        bad.append(f"job {tm[0]} lacks concurrency group tm-{town} with cancel-in-progress: false")
    f, i = body.find(FETCH), body.find(INGEST)
    if f < 0 or f > i:
        bad.append(f"job {tm[0]}: {FETCH} must run before the ingest")
    if f"--town {town} " not in body or f"SITE_CITY: {town}" not in body:
        bad.append(f"job {tm[0]}: the fetch must run for {town} (SITE_CITY and --town)")
    if any(INGEST in b or FETCH in b for n, b in jobs(text).items() if n != tm[0]):
        bad.append("the fetch/ingest runs in another job too")
    return bad


@pytest.mark.parametrize("wf,town", sorted(WORKFLOWS.items()))
def test_tm_job_in_each_scrape_workflow(wf, town):
    assert problems((ROOT / ".github" / "workflows" / wf).read_text(encoding="utf-8"), town) == []


# Fixtures: the real scrape job head of glasgow-scrape.yml at ac7e9999 (before T3), and the T3 job with one field changed.
_BEFORE = """on:
  workflow_dispatch: {}

jobs:
  scrape:
    runs-on: ubuntu-latest
    timeout-minutes: 30
    env:
      DATABASE_URL: ${{ secrets.DATABASE_URL }}
    steps:
      - uses: actions/checkout@v5
"""
_TM = """
  tm-events:
    runs-on: ubuntu-latest
    timeout-minutes: 15
    concurrency:
      group: tm-glasgow
      cancel-in-progress: false
    env:
      DATABASE_URL: ${{ secrets.DATABASE_URL }}
    steps:
      - name: Ticketmaster fetch (one Discovery query; writes the run file, never the DB)
        working-directory: site
        env:
          SITE_CITY: glasgow
        run: npx vite-node --config vite-node.config.ts scripts/tm-fetch.ts --town glasgow --out "$RUNNER_TEMP/tm-fetch.json"
      - name: Ticketmaster ingest (one transaction through db/db.py)
        run: python -m scrapers.tm_ingest "$RUNNER_TEMP/tm-fetch.json"
"""


def test_fixture_shapes():
    assert problems(_BEFORE, "glasgow") != []                       # before T3: no TM job
    assert problems(_BEFORE + _TM, "glasgow") == []
    assert problems(_BEFORE + _TM.replace("    steps:\n", "    needs: scrape\n    steps:\n"), "glasgow") != []
    assert problems(_BEFORE + _TM.replace("cancel-in-progress: false", "cancel-in-progress: true"), "glasgow") != []
    assert problems(_BEFORE + _TM.replace("group: tm-glasgow", "group: tm-broomfield_co"), "glasgow") != []
    assert problems(_BEFORE + _TM.replace("    concurrency:\n      group: tm-glasgow\n      cancel-in-progress: false\n", ""),
                    "glasgow") != []


# T4-KEY (owner 16 Dec): every town reads What's On from tm_events (source "db"), so the site build no longer calls Discovery.
# The key leaves the four deploy workflows; only the scrape workflows' tm-events job (scripts/tm-fetch.ts) still needs it.
DEPLOYS = ("deploy.yml", "broomfield-deploy.yml", "moval-deploy.yml", "glasgow-deploy.yml")
KEY_ENV = "TICKETMASTER_API_KEY: ${{ secrets.TICKETMASTER_API_KEY }}"


@pytest.mark.parametrize("wf", DEPLOYS)
def test_deploy_workflow_has_no_tm_key(wf):
    assert "TICKETMASTER_API_KEY" not in (ROOT / ".github" / "workflows" / wf).read_text(encoding="utf-8")


@pytest.mark.parametrize("wf", sorted(WORKFLOWS))
def test_tm_events_job_has_tm_key(wf):
    js = jobs((ROOT / ".github" / "workflows" / wf).read_text(encoding="utf-8"))
    tm = [n for n, body in js.items() if INGEST in body]
    assert len(tm) == 1 and KEY_ENV in js[tm[0]]


# T4-KEY step 2 (owner 16 Dec): the key leaves the 13 other Build steps too (scrape jobs, sports, digests, roundups,
# closure-watch). Rule over EVERY workflow: outside comments, the key may appear only inside a tm-events job, i.e. a
# job that runs scripts/tm-fetch.ts. Comments are ignored (scrape.yml's history note names the key).
def _uncommented(line: str) -> str:
    return "" if line.lstrip().startswith("#") else re.split(r"\s#", line, maxsplit=1)[0]


def key_outside_tm_job(text: str) -> list[str]:
    text = text.replace("\r\n", "\n")
    hits = [n for n, body in jobs(text).items() if FETCH not in body
            and any("TICKETMASTER_API_KEY" in _uncommented(l) for l in body.split("\n"))]
    head = text.split("\njobs:\n", 1)[0] if "\njobs:\n" in text else ""  # a workflow-level env: reaches every job
    if any("TICKETMASTER_API_KEY" in _uncommented(l) for l in head.split("\n")):
        hits.append("<workflow level>")
    return hits


@pytest.mark.parametrize("wf", sorted(p.name for p in (ROOT / ".github" / "workflows").glob("*.yml")))
def test_tm_key_only_in_tm_events_job(wf):
    assert key_outside_tm_job((ROOT / ".github" / "workflows" / wf).read_text(encoding="utf-8")) == []


# Fixture: the real Build step of brookings-sports.yml at 1cfc4b92 (before T4-KEY step 2); the other steps are cut.
_SPORTS_BUILD = """on:
  workflow_dispatch: {}

jobs:
  sports:
    runs-on: ubuntu-latest
    timeout-minutes: 30
    steps:
      - name: Build (Brookings)
        if: steps.changed.outputs.changed == 'true'
        working-directory: site
        env:
          SITE_CITY: brookings_sd
          DATABASE_URL: ${{ secrets.DATABASE_URL }}
          IMAGE_HISTORY_WRITE: '1'  # production build: may record this week's image (site/src/lib/db.ts)
          TICKETMASTER_API_KEY: ${{ secrets.TICKETMASTER_API_KEY }}
        run: bash ../scripts/build_retry.sh
"""
_KEY_LINE = "          TICKETMASTER_API_KEY: ${{ secrets.TICKETMASTER_API_KEY }}\n"


def test_key_rule_fixtures():
    assert key_outside_tm_job(_SPORTS_BUILD) == ["sports"]                       # before step 2: caught
    after = _SPORTS_BUILD.replace(_KEY_LINE, "")
    assert key_outside_tm_job(after) == []
    assert key_outside_tm_job(after.replace("    steps:\n", "    steps:\n      # (saknade TICKETMASTER_API_KEY)\n")) == []
    tm_with_key = _TM.replace("          SITE_CITY: glasgow\n", "          SITE_CITY: glasgow\n" + _KEY_LINE)
    assert key_outside_tm_job(_BEFORE + tm_with_key) == []                       # the tm-events job may hold it
    assert key_outside_tm_job(after.replace("jobs:\n", "env:\n  TICKETMASTER_API_KEY: x\n\njobs:\n")) == ["<workflow level>"]
