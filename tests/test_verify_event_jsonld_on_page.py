"""QA build.event-jsonld-on-page (owner 25 Dec 2026). before/ = Broomfield's /this-weekend/ and /tonight/ as built on 25 Dec before the fix
(main element + the Event list)."""
import re
import subprocess
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
BEFORE = ROOT / "tests" / "fixtures" / "qa_event_jsonld_2026-12-25" / "before"


def run(dist) -> subprocess.CompletedProcess:
    return subprocess.run(["node", str(ROOT / "scripts" / "verify_event_jsonld_on_page.mjs"), str(dist)], capture_output=True, text=True, encoding="utf-8")


def test_the_pages_before_the_fix_fail():
    r = run(BEFORE)
    assert r.returncode == 1 and "32 problem(s)" in r.stderr
    assert '/this-weekend/: "Elf the Musical (Touring)"' in r.stderr and '/tonight/: "Madam X"' in r.stderr


def page(tmp_path, body, url="/s/x/", name="A &amp; B"):
    ld = '{"@type":"ItemList","itemListElement":[{"@type":"ListItem","item":{"@type":"Event","name":"A & B","url":"https://t.example%s","startDate":"2026-12-26"}}]}' % url
    html = '<html><head><link rel="canonical" href="https://t.example/e/"></head><body>%s<script type="application/ld+json">%s</script></body></html>' % (body, ld)
    (tmp_path / "index.html").write_text(html, encoding="utf-8")
    return run(tmp_path).returncode


def test_a_link_to_the_event_or_its_name_when_it_has_no_page(tmp_path):
    assert page(tmp_path, '<a href="/s/x/">A</a>') == 0
    assert page(tmp_path, "<p>A &amp; B</p>") == 1  # it has a page of its own and no row links it
    assert page(tmp_path, "<p>A &amp; B</p>", url="/e/") == 0
    assert page(tmp_path, "<p>C</p>", url="/e/") == 1


def test_a_hidden_day_is_not_on_the_page_a_closed_details_is(tmp_path):
    row = '<a href="/s/x/">A</a>'
    assert page(tmp_path, f"<section hidden><section>1</section>{row}</section>") == 1
    assert page(tmp_path, f"<section hidden><section>1</section></section><section>{row}</section>") == 0
    assert page(tmp_path, f"<details>{row}</details>") == 0


def test_verify_dist_runs_it():
    text = (ROOT / "scripts" / "verify_dist.sh").read_text(encoding="utf-8")
    assert re.search(r'^check event-jsonld-on-page node "\$here/verify_event_jsonld_on_page\.mjs" "\$dist"$', text, re.M)
