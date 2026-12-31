"""scrapers/chicago_park_status.py, the weekly check of canceled activities (owner 31 Dec 2026). Rows as stored 30 Dec 2026; the site's own answers."""
import json
from pathlib import Path
from types import SimpleNamespace

import pytest

from scrapers import chicago_park_sports as ps
from scrapers import chicago_park_status as st
from scrapers.polite_fetch import POST_ALLOWLIST, Refused

ROOT = Path(__file__).resolve().parent.parent
SITE = ROOT / "tests" / "fixtures" / "chicago_park_site"
SEARCH = json.loads((SITE / "search-2026-12-31.json").read_text(encoding="utf-8"))
TODAY = "2026-12-31"
STORED = {r["activity_id"]: r for f in ("park-sports-periods-2026-12-30", "park-sports-gone-2026-12-31")
          for r in json.loads((ROOT / f"site/src/lib/fixtures/{f}.json").read_text(encoding="utf-8"))["rows"]}
GONE = (SITE / "detail-633381-gone.json").read_text(encoding="utf-8")


def detail(activity_id: str, like: str) -> str:
    doc = json.loads((SITE / f"detail-{like}.json").read_text(encoding="utf-8"))
    doc["body"]["detail"]["activity_id"] = int(activity_id)  # changed: the number
    return json.dumps(doc)


class Site:
    """Every search answers with `listed`; a single read with `details`, else as held."""
    def __init__(self, listed=(), details=None, refuse=None):
        self.listed, self.details, self.refuse, self.read, self.pages = listed, details or {}, refuse, [], []

    def post(self, url, data, headers=None):
        self.pages.append((data["activity_search_pattern"]["activity_keyword"], json.loads(headers["page_info"])["page_number"]))
        info = {"page_number": 1, "total_page": 1, "total_records": len(self.listed)}
        return SimpleNamespace(status=200, text=json.dumps({"headers": {"page_info": info}, "body": {"activity_items": [{"id": int(i), "urgent_message": {"status_description": w}} for i, w in self.listed]}}))

    def get(self, url):
        i = url.removeprefix(ps.SITE).split("?")[0]
        self.read.append(i)
        if i == self.refuse:
            return Refused(url, "answered 403: link only, not retried (rule 13)", True)
        text = self.details.get(i) or detail(i, "629438")
        return SimpleNamespace(status=202 if text == GONE else 200, text=text)


def rows(*ids, **changes):
    return [{**STORED[i], "canceled": "", **changes} for i in ids]  # changed: looked up before and held


def test_every_page_of_every_search_is_read():
    class Paged(Site):
        def post(self, url, data, headers=None):
            super().post(url, data, headers)
            word, page = self.pages[-1]
            return SimpleNamespace(status=200, text=json.dumps(SEARCH["boxing"][page - 1] if word == "Boxing" and page < 3 else
                                   {"headers": {"page_info": {"page_number": page, "total_page": 7 if word == "Boxing" else 1, "total_records": 0}}, "body": {}}))
    site = Paged()
    found, asked = st.search(site)
    assert [p for w, p in site.pages if w == "Boxing"] == [1, 2, 3, 4, 5, 6, 7] and asked == len(st.KEYWORDS) + 6
    assert set(found) == {str(x["id"]) for p in SEARCH["boxing"] for x in p["body"]["activity_items"]} and len(found) == 4
    site.post = lambda *_a, **_k: SimpleNamespace(status=200, text=json.dumps(SEARCH["boxing"][1]))  # page 2 for page 1: the header was not read
    with pytest.raises(st.Stopped):
        st.search(site)


def test_only_the_activitys_own_answer_hides_and_it_comes_back():
    two = rows("633381", "598433")
    hide, show, _ = st.check(two, Site([("598433", "3 space(s) left")], {"633381": GONE}), TODAY)
    assert (hide, show) == ({"633381": "Not on the registration site on Dec 31, 2026."}, {})
    # missing from the search, but its own page has it: it stays
    assert st.check(two, Site(), TODAY)[:2] == ({}, {})
    # "Cancelled" in the search, the same on its page
    assert SEARCH["canceled"][0]["urgent_message"]["status_description"] == "Cancelled"
    hide, _, _ = st.check(two, Site([("633381", ""), ("598433", "Cancelled")], {"598433": detail("598433", "587239")}), TODAY)
    assert hide == {"598433": "Cancelled as of Jul 27, 2026."}
    # hidden before and held now: shown again, although the hand-read file still has it as gone
    back = rows("633381", canceled="Not on the registration site on Dec 31, 2026.")
    assert st.check(back, Site([("633381", "")]), TODAY)[:2] == ({}, {"633381": ""})
    by_hand = [dict(STORED["633381"])]
    assert st.hidden_now(by_hand[0]) and st.check(by_hand, Site([("633381", "")]), TODAY)[1] == {"633381": ""}
    assert st.check(back, Site([], {"633381": GONE}), TODAY)[:2] == ({}, {})  # still gone: nothing new


def test_what_is_over_and_the_notices_of_a_closed_pool_are_not_looked_up():
    assert st.to_read(rows("633381"), {}, "2027-01-03") == []
    assert st.to_read(rows("633381", title="La Follette Pool Closed for Repairs"), {}, TODAY) == []  # changed: the title, 630583's


def test_a_refusal_or_a_search_that_does_not_hold_stops_the_check(monkeypatch):
    two = rows("633381", "598433")
    with pytest.raises(st.Stopped, match="403"):
        st.check(two, Site([], {"633381": GONE}, refuse="598433"), TODAY)
    monkeypatch.setattr(st, "MAX_READS", 1)
    site = Site()
    with pytest.raises(st.Stopped, match="does not hold"):
        st.check(two, site, TODAY)
    assert site.read == []


class Conn:
    def __init__(self, stored):
        self.stored, self.written = stored, []

    def __enter__(self):
        return self

    def __exit__(self, *_exc):
        return False

    def execute(self, sql, params):
        if sql.startswith("UPDATE"):
            self.written.append(json.loads(params[0]))
        return SimpleNamespace(fetchone=lambda: (json.loads(json.dumps(self.stored)),))


@pytest.mark.parametrize("n, written, code", [(20, 1, 0), (21, 0, 1)])
def test_more_than_twenty_at_once_hides_nothing_and_opens_an_issue(monkeypatch, n, written, code):
    many = [{**STORED["633381"], "canceled": "", "activity_id": str(900000 + k), "end_date": "2099-01-02T00:00:00.000"} for k in range(n)]  # changed: number, last day
    conn, issues = Conn(many), []
    monkeypatch.setattr("db.db.get_conn", lambda: conn)
    monkeypatch.setattr("scrapers.polite_fetch.PoliteFetcher", lambda *_a: Site([], {r["activity_id"]: GONE for r in many}))
    monkeypatch.setattr(st, "issue", issues.append)
    assert st.main(["--apply"]) == code and len(conn.written) == written and bool(issues[0]) == bool(code)
    if written:
        assert all(r["canceled"].startswith("Not on the registration site") for r in conn.written[0])
    assert st.main([]) == 0 and len(conn.written) == written and len(issues) == 1  # a dry run writes nothing


def test_the_gap_and_the_shared_concurrency_group():
    assert POST_ALLOWLIST[st.SEARCH_URL] >= 6
    group = "concurrency:\n  group: scrape-chicago_il\n  cancel-in-progress: false\n"
    for wf in ("chicago-park-status.yml", "chicago-scrape.yml"):
        assert group in (ROOT / ".github/workflows" / wf).read_text(encoding="utf-8")
