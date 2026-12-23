"""Monthly re-read of the CPS calendar (owner 23 Dec 2026, QA ops.school-calendar-changed). Addresses, hashes and baselines are the real ones
of 23 Dec 2026; each case changes one thing. The PDFs themselves are not in the repository: a hash that matches is given by the data file."""
import hashlib
import json
import shutil
from datetime import date, datetime, timezone
from pathlib import Path

import pytest

from qa.report import plan_actions
from scrapers.polite_fetch import Fetched, Refused
from scripts import school_calendar_watch as s
from scripts import watch_sources as w

ROOT = Path(__file__).resolve().parent.parent
WATCH = next(x for x in w.load() if s.is_calendar_watch(x))
RULE = WATCH["rules"][0]
DATA = json.loads((ROOT / RULE["file"]).read_text(encoding="utf-8"))
PAGE = DATA["source"]["url"]
A, B = (y["pdf"] for y in DATA["years"])
OLD = b"the approved file"


@pytest.fixture
def base(tmp_path):
    """The repo's files, with the hash of a stand-in body in place of the PDFs' own (the one changed field)."""
    d = json.loads(json.dumps(DATA))
    for y in d["years"]:
        y["sha256"] = hashlib.sha256(OLD).hexdigest()
    (tmp_path / RULE["file"]).parent.mkdir(parents=True)
    (tmp_path / RULE["file"]).write_text(json.dumps(d), encoding="utf-8")
    shutil.copytree(ROOT / RULE["baselines"], tmp_path / RULE["baselines"])
    return tmp_path


class Site:
    def __init__(self, links=(A, B), **over):
        self.pages = {PAGE: "".join(f'<a href="{x}" target="_blank">ENGLISH &amp; Spanish</a>' for x in links).encode(), A: OLD, B: OLD}
        self.pages.update(over.get("pages", {}))
        self.asked = []

    def get(self, url):
        self.asked.append(url)
        v = self.pages[url]
        return v if not isinstance(v, bytes) else Fetched(url, url, 200, v)


def lines(year):
    return (ROOT / RULE["baselines"] / f"chicago_il-{year}.txt").read_text(encoding="utf-8").splitlines()


def test_nothing_changed_three_reads_no_finding(base):
    site = Site()
    assert s.check(WATCH, site, base) == [] and site.asked == [PAGE, A, B]


def test_a_changed_file_shows_the_difference_in_text_and_in_shading(base):
    now = [x.replace("2026-11-25 shaded", "2026-11-20 shaded") if x.startswith("2026-11-25") else x for x in lines("2026-27")]
    (msg,) = s.check(WATCH, Site(pages={A: b"new"}), base, read_pdf=lambda b, y: now)
    assert "2026-27 calendar file has changed" in msg and "removed: 2026-11-25 shaded" in msg and "added: 2026-11-20 shaded" in msg
    (same,) = s.check(WATCH, Site(pages={A: b"new"}), base, read_pdf=lambda b, y: lines("2026-27"))
    assert "are the same as before" in same
    (broken,) = s.check(WATCH, Site(pages={A: b"not a pdf"}), base)
    assert "could not be compared" in broken


def test_a_revision_at_a_new_address_is_seen_on_the_calendar_page(base):
    new = A.replace("02222026", "01152027")
    got = s.check(WATCH, Site(links=(new, B)), base)
    assert len(got) == 2 and new in got[0] and "no longer links the 2026-27 file" in got[1]


@pytest.mark.parametrize("answer", [Refused(B, "robots.txt disallows it"), Fetched(B, B, 403), Fetched(B, B, 200, OLD, cut=True)])
def test_a_file_that_cannot_be_read_is_reported_never_counted_as_unchanged(base, answer):
    (msg,) = s.check(WATCH, Site(pages={B: answer}), base)
    assert "could not be read" in msg


def test_one_issue_and_the_dates_are_never_touched(base):
    f = s.finding(WATCH, ["x"])
    assert [a["op"] for a in plan_actions([f], [])] == ["create"] and "show the owner the difference first" in f["message"]
    before = (base / RULE["file"]).read_bytes()
    s.check(WATCH, Site(pages={A: b"new"}), base)
    assert (base / RULE["file"]).read_bytes() == before
    assert "write_text" not in (ROOT / "scripts" / "school_calendar_watch.py").read_text(encoding="utf-8").split("def main(")[0]


class Conn:
    def __init__(self, attempt=None):
        self.attempt, self.sql, self.commits = attempt, [], 0

    def cursor(self):
        return self

    def __enter__(self):
        return self

    def __exit__(self, *a):
        return False

    def execute(self, sql, params=()):
        self.sql.append((sql, params))

    def fetchone(self):
        return (self.attempt,) if self.attempt else None

    def commit(self):
        self.commits += 1


def test_once_a_month(base):
    assert not s.due(WATCH, None, date(2027, 1, 19)) and s.due(WATCH, None, date(2027, 1, 20))
    c, site = Conn(datetime(2027, 1, 20, 8, tzinfo=timezone.utc)), Site()
    assert s.run(WATCH, site, c, date(2027, 2, 16), True, None, base) is None and site.asked == []


@pytest.mark.parametrize("changed", [False, True])
def test_last_checked_moves_only_when_everything_was_read_and_unchanged(base, changed):
    c, reported = Conn(), []
    s.run(WATCH, Site(pages={A: b"new"} if changed else {}), c, date(2027, 1, 20), True, reported.append, base)
    stored = [p[0] for q, p in c.sql if q.startswith("INSERT INTO help_source_checks")]
    assert stored == (["cps-school-calendar:read"] if changed else ["cps-school-calendar:read", "cps-school-calendar"])
    assert len(reported[0]) == int(changed) and c.commits == 1


def test_a_dry_run_writes_and_reports_nothing(base):
    c = Conn()
    assert s.run(WATCH, Site(), c, date(2027, 1, 20), False, None, base) == []
    assert c.commits == 0 and not any("INSERT" in q for q, _ in c.sql)


@pytest.mark.parametrize("year", ["2026-27", "2027-28"])
def test_the_baseline_is_the_approved_file(year):
    y = next(x for x in DATA["years"] if x["schoolYear"] == year)
    shaded = {x[:10] for x in lines(year) if " shaded " in x}
    assert set(y["grid"]["no_students_or_teachers"]) | set(y["grid"]["non_attendance"]) <= shaded
    pdf = ROOT / ".claude" / "evidence" / "chicago-gap" / f"cps-family-{year}.pdf"
    if not pdf.is_file():
        pytest.skip("the PDF is kept in the notes repository, not here")
    assert hashlib.sha256(pdf.read_bytes()).hexdigest() == y["sha256"] and s.pdf_lines(pdf.read_bytes(), int(year[:4])) == lines(year)
