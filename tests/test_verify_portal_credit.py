"""QA build.portal-disclaimer-and-credit (owner 2026-12-18, City of Chicago Data Portal terms).

Pages are built in tmp from the markup the components print (site/src/lib/data-portal.ts, EventRow.astro, BaseLayout footer); the event
link is activity 628456 "Skate-N-Peace at Hamilton" from tests/fixtures/chicago_park_events/cpd_activities_events_2026-12-18.json
(rule 15)."""
import json
import re
import subprocess
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SCRIPT = ROOT / "scripts" / "verify_portal_credit.mjs"
FIXTURE = ROOT / "tests" / "fixtures" / "chicago_park_events" / "cpd_activities_events_2026-12-18.json"

ROW = next(r for r in json.loads(FIXTURE.read_text(encoding="utf-8"))["rows"] if r["activity_id"] == "628456")
URL = ROW["information_link"]["url"]
DISCLAIMER = ("This site provides applications using data that has been modified for use from its original source, www.cityofchicago.org, "
              "the official website of the City of Chicago. The City of Chicago makes no claims as to the content, accuracy, timeliness, or "
              "completeness of any of the data provided at this site.")
FOOTER = f'<div class="colophon__portal" data-portal-disclaimer><p class="data">{DISCLAIMER}</p></div>'
ROW_HTML = (f'<article class="ev-row"><h3><a href="/s/event-1/">{ROW["title"]}</a></h3>'
            f'<p class="ev-row__meta" data-portal-credit data-astro-cid-x>Listing: <a href="{URL}" rel="noopener">Chicago Park District</a></p></article>')


def run(dist: Path, town: str = "chicago_il") -> subprocess.CompletedProcess:
    return subprocess.run(["node", str(SCRIPT), str(dist), town], capture_output=True, text=True, encoding="utf-8")


def page(dist: Path, path: str, body: str) -> None:
    f = dist / path / "index.html"
    f.parent.mkdir(parents=True, exist_ok=True)
    f.write_text(f"<html><body>{body}</body></html>", encoding="utf-8")


def chicago_runs() -> bool:
    ev = json.loads((ROOT / "configs" / "chicago_il.json").read_text(encoding="utf-8"))["data_sources"]["events"]
    return ev["enabled"] is True and not ev.get("paused") and any(
        s["kind"] == "cpd_portal_events" and not s.get("paused") for s in ev["sources"])


def test_credited_rows_with_the_footer_pass(tmp_path):
    page(tmp_path, "events", ROW_HTML + FOOTER)
    page(tmp_path, "about", FOOTER)
    r = run(tmp_path)
    assert r.returncode == 0, r.stderr


def test_a_page_without_the_disclaimer_fails_while_the_source_runs(tmp_path):
    assert chicago_runs()  # enabled 2026-12-18 (owner's yes)
    page(tmp_path, "events", ROW_HTML + FOOTER)
    page(tmp_path, "about", "<p>About</p>")
    r = run(tmp_path)
    assert r.returncode == 1 and "/about/index.html: no City Data Portal disclaimer" in r.stderr


def test_an_uncredited_park_district_link_fails(tmp_path):
    # The row as it rendered before the credit existed: the title links the Park District page, nothing names the publisher.
    page(tmp_path, "events", f'<article class="ev-row"><h3><a href="{URL}" rel="noopener">{ROW["title"]}</a></h3></article>' + FOOTER)
    r = run(tmp_path)
    assert r.returncode == 1 and f'links {URL} without the "Chicago Park District" credit' in r.stderr


def test_other_towns_need_no_disclaimer_but_never_an_uncredited_portal_link(tmp_path):
    page(tmp_path, "events", "<p>Story Time</p>")
    assert run(tmp_path, "broomfield_co").returncode == 0
    page(tmp_path, "x", f'<a href="{URL}">x</a>')
    r = run(tmp_path, "broomfield_co")
    assert r.returncode == 1 and "has no City Data Portal disclaimer" in r.stderr


def test_mirror_of_data_portal_ts():
    ts = (ROOT / "site" / "src" / "lib" / "data-portal.ts").read_text(encoding="utf-8")
    mjs = SCRIPT.read_text(encoding="utf-8")
    kinds = re.search(r"PORTAL_KINDS = \[([^\]]*)\]", mjs).group(1)
    assert re.findall(r"kind: '([a-z_]+)'", ts) == re.findall(r"'([a-z_]+)'", kinds)
    assert re.findall(r"host: '([a-z.]+)'", ts) == ["chicagoparkdistrict.com", "chipublib.bibliocommons.com"]
    assert "chicagoparkdistrict\\.com" in mjs and "chipublib\\.bibliocommons\\.com" in mjs
    assert re.findall(r"datasetUrl: '(https://data\.cityofchicago\.org/d/[a-z0-9-]+)', name: 'Chicago Public Library'", ts) ==         re.findall(r"\['(https://data\.cityofchicago\.org/d/[a-z0-9-]+)', 'Chicago Public Library'\]", mjs) == [BRANCH_SRC]
    flat = lambda s: re.sub(r"'\s*\+\s*'", "", s)  # noqa: E731
    assert DISCLAIMER in flat(ts) and DISCLAIMER in flat(mjs)


def test_redirect_stubs_need_no_footer(tmp_path):
    # The Chicago build of 381b6c1f (18 Dec): /weather/ etc. are Astro redirect stubs (no layout); 28 were flagged before this rule.
    page(tmp_path, "events", ROW_HTML + FOOTER)
    stub = (tmp_path / "weather" / "index.html")
    stub.parent.mkdir(parents=True)
    stub.write_text('<!doctype html><title>Redirecting to: /</title><meta http-equiv="refresh" content="2;url=/"><meta name="robots" '
                    'content="noindex"><link rel="canonical" href="https://thechicagoview.com/"><body>	<a href="/">Redirecting from '
                    '<code>/weather/</code> to <code>/</code></a></body>', encoding="utf-8")
    r = run(tmp_path)
    assert r.returncode == 0, r.stderr


# QA build.portal-place-credit (owner 19 Dec, fourth message). Row: places cpl-albany-park (source x8fc-8rcq, website its branch page).
BRANCH_SRC = "https://data.cityofchicago.org/d/x8fc-8rcq"
BRANCH_SITE = "https://www.chipublib.org/locations/3/"


def test_a_branch_page_with_the_bare_dataset_host_fails(tmp_path):
    # As the branch pages rendered before 19 Dec: "Source: data.cityofchicago.org".
    page(tmp_path, "facilities/cpl-albany-park",
         f'<dt>Source</dt><dd><a href="{BRANCH_SRC}" rel="noopener" data-astro-cid-x>data.cityofchicago.org</a></dd>' + FOOTER)
    r = run(tmp_path)
    assert r.returncode == 1 and f'links {BRANCH_SRC} without the linked "Chicago Public Library" credit' in r.stderr


def test_a_branch_page_with_the_linked_credit_passes(tmp_path):
    page(tmp_path, "facilities/cpl-albany-park",
         f'<dt>Source</dt><dd><span data-portal-credit data-astro-cid-x><a href="{BRANCH_SITE}" rel="noopener" data-astro-cid-x>'
         f'Chicago Public Library</a>, via the <a href="{BRANCH_SRC}" rel="noopener" data-astro-cid-x>City of Chicago Data Portal</a></span></dd>'
         + FOOTER)
    r = run(tmp_path)
    assert r.returncode == 0, r.stderr


BRANCH = ROOT / "tests" / "fixtures" / "qa_cpl_branch_credit_2026-12-20"


def test_cpl_branch_page_rows_carry_the_per_event_credit():
    # Owner 20 Dec 2026: chicago-deploy 50592507949 stopped on portal-credit (82 CPL branch pages, 80 bibliocommons links in
    # "Upcoming events here" with no per-event credit, since 87730d7e). before = /facilities/cpl-beverly/ as built from 2cebdcdc
    # (real CPL rows: Story Time, Kids Assemble, ...); after = the same page built with the "Listing: Chicago Public Library" line.
    r = run(BRANCH / "before")
    assert r.returncode == 1 and 'without the "Chicago Public Library" credit' in r.stdout + r.stderr
    assert run(BRANCH / "after").returncode == 0
