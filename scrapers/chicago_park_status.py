"""Once a week: which of the park activities on the sports pages are canceled, or gone, on the registration site? (owner 31 Dec 2026)

The city's list (tn7v-6rnw) keeps canceled activities without a word: on 30 Dec 2026 seven stood on our pages, and four more were no longer on the
registration site at all. Its search gives 20 activities a request and leaves both kinds out, so:
  1. search the sports and the swims by KEYWORDS, every page of the answer;
  2. an activity of our pages that is not there, or stands there as canceled, and every one hidden now, is read once on its own address;
  3. only that answer decides: "Cancelled" or "No result found" (its page leads to the search page) hides it, anything else shows it, also again.
More than MAX_NEW_HIDDEN newly hidden, or a search that does not hold (more than MAX_READS to read), hides nothing and opens an issue. A refusal, 403
or 429 ends the run and writes nothing. SITE_GAP_S between requests. The workflow shares chicago-scrape's concurrency group: never at the same time.

What it writes is `canceled` on the stored row (park_sports.rows): '' = looked up and held. The scraper carries it into the next list (keep_read).

    python -m scrapers.chicago_park_status           # dry run: prints, writes nothing
    python -m scrapers.chicago_park_status --apply   # the weekly run (CI)
"""
from __future__ import annotations

import json
import os
import sys
from datetime import datetime
from zoneinfo import ZoneInfo

from scrapers import chicago_park_sports as ps
from scrapers.polite_fetch import Refused

SEARCH_URL = "https://anc.apm.activecommunities.com/chicagoparkdistrict/rest/activities/list?locale=en-US"
PATTERN = {"skills": [], "time_after_str": "", "days_of_week": None, "activity_select_param": 2, "center_ids": [], "time_before_str": "", "open_spots": None,
           "activity_id": None, "activity_category_ids": [], "date_before": "", "min_age": None, "date_after": "", "activity_type_ids": [], "site_ids": [],
           "for_map": False, "geographic_area_ids": [], "season_ids": [], "activity_department_ids": [], "activity_other_category_ids": [],
           "child_season_ids": [], "activity_keyword": "", "instructor_ids": [], "max_age": None, "custom_price_from": "", "custom_price_to": ""}
# Every word must be in the name. A title that none of them reaches ("Knock Out Stress") is read on its own address every week.
KEYWORDS = ("Pickleball", "Volleyball", "Boxing", "Archery", "Table Tennis", "Badminton", "Floor Hockey", "Open Swim", "Adult Swim", "Senior Swim",
            "Teen Swim", "Youth Swim", "Lap Swim", "Parent Swim", "Veterans", "Special Rec", "Special Olympics", "Adaptive", "Deaf", "Wheelchair")
MAX_PAGES = 40       # of one search; Pickleball had about 18 on 31 Dec 2026
MAX_READS = 120      # activities read on their own address in one run, 12 minutes
MAX_NEW_HIDDEN = 20  # the owner's limit
CHECK_ID = "ops.park-status"


class Stopped(RuntimeError):
    """Refused, 403, 429 or an answer that is not the site's: nothing is written."""


def in_search(title: str) -> bool:
    words = title.lower()
    return any(all(w in words for w in k.lower().split()) for k in KEYWORDS)


def _body(got, what: str, ok=(200,)) -> dict:
    if isinstance(got, Refused):
        raise Stopped(f"{what}: {got.reason}")
    if got.status not in ok:
        raise Stopped(f"{what}: answered {got.status}")
    try:
        return json.loads(got.text)
    except ValueError as exc:
        raise Stopped(f"{what}: not JSON") from exc


def search(fetcher) -> tuple[dict[str, str], int]:
    """{activity number: the search's own word for it ('' or "Cancelled", "3 space(s) left")} for all KEYWORDS, and the number of requests."""
    found: dict[str, str] = {}
    asked = 0
    for word in KEYWORDS:
        page = pages = 1
        while page <= pages:
            got = fetcher.post(SEARCH_URL, {"activity_search_pattern": {**PATTERN, "activity_keyword": word}, "activity_transfer_pattern": {}},
                               headers={"page_info": json.dumps({"order_by": "Name", "page_number": page, "total_records_per_page": 20})})
            asked += 1
            doc = _body(got, f"search {word!r} page {page}")
            info, items = doc["headers"]["page_info"], doc["body"].get("activity_items") or []
            if info["page_number"] != page or (not items and info["total_records"]):
                raise Stopped(f"search {word!r}: asked for page {page}, got page {info['page_number']} with {len(items)} of {info['total_records']}")
            pages = info["total_page"]
            if pages > MAX_PAGES:
                raise Stopped(f"search {word!r}: {pages} pages")
            for x in items:
                found[str(x["id"])] = ps.text((x.get("urgent_message") or {}).get("status_description"))
            page += 1
    return found, asked


def hidden_now(row: dict) -> str:
    """As isCanceled in site/src/lib/park-sports.ts: the stored row first, else what was read by hand."""
    return row.get("canceled", ps._read_by_hand()["canceled"].get(row["activity_id"])) or ""


def to_read(rows: list[dict], found: dict[str, str], today: str) -> list[dict]:
    """The activities to look up: on a page, not over, and hidden now, missing from the search, canceled there or never searched for. Not the notices
    that a pool is closed ("La Follette Pool Closed for Repairs"): without one, its swims would be back on the pages."""
    return [r for r in rows if ps.on_a_page(r) and r["end_date"][:10] >= today and "pool closed" not in r["title"].lower()
            and (hidden_now(r) or "cancel" in found.get(r["activity_id"], "cancel").lower())]


def status_of(fetcher, activity_id: str, today: str) -> str:
    """The site's words when it is canceled, ours when it is gone, '' when it is held."""
    doc = _body(fetcher.get(f"{ps.SITE}{activity_id}?locale=en-US"), activity_id, ok=(200, 202))
    detail = (doc.get("body") or {}).get("detail")
    if detail:
        if str(detail.get("activity_id")) != activity_id:
            raise Stopped(f"{activity_id}: the site answered with {detail.get('activity_id')}")
        return ps.canceled_of(detail)
    if doc.get("headers", {}).get("response_message") != "No result found":
        raise Stopped(f"{activity_id}: {doc.get('headers', {}).get('response_message')!r}")
    day = datetime.fromisoformat(today)
    return f"Not on the registration site on {day:%b} {day.day}, {day.year}."


def check(rows: list[dict], fetcher, today: str) -> tuple[dict[str, str], dict[str, str], str]:
    """(newly hidden {number: words}, shown again {number: ''}, a line for the log). Raises Stopped."""
    found, asked = search(fetcher)
    ask = to_read(rows, found, today)
    line = f"{asked} searches, {len(found)} activities found; {len(ask)} of our {sum(ps.on_a_page(r) and r['end_date'][:10] >= today for r in rows)} read on their own address"
    if len(ask) > MAX_READS:
        raise Stopped(f"{line}: more than {MAX_READS}, the search does not hold")
    said = {r["activity_id"]: status_of(fetcher, r["activity_id"], today) for r in ask}
    before = {r["activity_id"]: hidden_now(r) for r in ask}
    return ({i: w for i, w in said.items() if w and not before[i]}, {i: "" for i, w in said.items() if not w and before[i]}, line)


def issue(problem: str | None) -> None:
    from qa.report import report
    run, repo = os.environ.get("GITHUB_RUN_ID", ""), os.environ.get("GITHUB_REPOSITORY", "")
    found = [{"check": CHECK_ID, "town": ps.TOWN, "pattern": "park-status", "message": problem}] if problem else []
    try:
        report(found, report_only=False, scope_towns={ps.TOWN}, clean_to_close=1, scope_checks=lambda c: c == CHECK_ID,
               run_url=f"https://github.com/{repo}/actions/runs/{run}" if run else "")
    except Exception as exc:  # noqa: BLE001 -- the red run says it too
        print(f"::warning title=Park status issue::{type(exc).__name__}: {exc}")


def main(argv: list[str]) -> int:
    from db.db import get_conn  # reads --prod from sys.argv (the write guard)
    from scrapers.polite_fetch import PoliteFetcher
    apply = "--apply" in argv
    today = datetime.now(ZoneInfo("America/Chicago")).date().isoformat()
    with get_conn() as conn:
        rows = conn.execute("SELECT rows FROM park_sports WHERE town_id = %s", (ps.TOWN,)).fetchone()[0]
    fetcher = PoliteFetcher("source" if apply else "evidence", ps.TOWN)
    problem = None
    try:
        hide, show, line = check(rows, fetcher, today)
        print(f"park status: {line}")
        titles = {r["activity_id"]: f"{r['title']}, {r['start_date'][:10]} to {r['end_date'][:10]}" for r in rows}
        for word, some in (("hide", hide), ("show again", show)):
            for i, words in some.items():
                print(f"  {word} {i} {titles[i]}{': ' + words if words else ''}")
        print(f"park status: {len(hide)} to hide, {len(show)} to show again")
        if len(hide) > MAX_NEW_HIDDEN:
            problem = f"{len(hide)} activities would be hidden at once, more than {MAX_NEW_HIDDEN}; none was: {', '.join(sorted(hide))}."
            hide = {}
    except Stopped as exc:
        problem, hide, show = f"The weekly check of canceled activities stopped, nothing was changed: {exc}.", {}, {}
    if problem:
        print(f"::warning title=Park status::{problem}")
    if not apply:
        return 0
    if hide or show:
        with get_conn() as conn:
            rows = conn.execute("SELECT rows FROM park_sports WHERE town_id = %s FOR UPDATE", (ps.TOWN,)).fetchone()[0]
            for r in rows:
                if r["activity_id"] in hide or r["activity_id"] in show:
                    r["canceled"] = hide.get(r["activity_id"], "")
            conn.execute("UPDATE park_sports SET rows = %s WHERE town_id = %s", (json.dumps(rows, ensure_ascii=False), ps.TOWN))
    issue(problem)
    return 1 if problem else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
