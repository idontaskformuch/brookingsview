"""Monthly re-read of a school district's calendar PDFs (owner 23 Dec 2026, Chicago Public Schools): has the calendar behind
/school-calendar/ changed? Run by scripts/watch_sources.py (watch kind "school_calendar", daily workflow, due every `every_days` days).

One read each (PoliteFetcher) of the district's calendar page and every PDF named in site/src/config/school-holidays/<town>.json:
  - the PDF's bytes against the `sha256` the owner's approved dates were read from. Different: the lines and shaded days that differ from
    the baseline (configs/shared/source_watch/<town>-<year>.txt) go in the alert;
  - the calendar page's own links against the PDFs we read: the file names carry a date, so a revised calendar probably gets a new address
    while the old file stays as it was. A school year we do not have shows here too.
A difference, or a page or file that cannot be read, is one GitHub issue (ops.school-calendar-changed). DATES ARE NEVER UPDATED HERE: the
owner sees the difference first. Only the time of the check is stored (help_source_checks, no migration):
  <watch id>        the last check where everything was read and nothing had changed: the page's "last checked" date
  <watch id>:read   the last attempt, whatever it gave: decides when the next one is due

    python -m scripts.school_calendar_watch baseline <file.pdf> <first year> <out.txt>     # after the owner approved new dates
"""
from __future__ import annotations

import hashlib
import io
import json
import re
import sys
from datetime import date, timedelta
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
KIND = "school_calendar"
CHECK_ID = "ops.school-calendar-changed"
SHOW = 12
MONTHS = ("AUGUST", "SEPTEMBER", "OCTOBER", "NOVEMBER", "DECEMBER", "JANUARY", "FEBRUARY", "MARCH", "APRIL", "MAY", "JUNE", "JULY")


def is_calendar_watch(watch: dict) -> bool:
    return any(r.get("kind") == KIND for r in watch.get("rules", []))


def pdf_lines(body: bytes, first_year: int) -> list[str]:
    """Page 1 as lines to compare: the text, and one line per shaded day of the month grid ("2026-11-23 shaded 0.82 0.82 0.82"): a day can
    change colour without a word changing."""
    import pdfplumber
    with pdfplumber.open(io.BytesIO(body)) as pdf:
        page = pdf.pages[0]
        lines = [re.sub(r"\s+", " ", x).strip() for x in (page.extract_text() or "").split("\n")]
        words = page.extract_words(x_tolerance=1)
        heads = {w["text"]: w for w in words if w["text"] in MONTHS and w["top"] < 270}
        shaded = []
        for name, h in heads.items():
            i = MONTHS.index(name)
            x0 = (h["x0"] + h["x1"]) / 2 - 67
            for w in words:
                m = re.match(r"\d{1,2}", w["text"])
                if not (m and x0 <= w["x0"] < x0 + 134 and h["bottom"] < w["top"] < h["bottom"] + 58):
                    continue
                px, py = w["x0"] + 2, (w["top"] + w["bottom"]) / 2
                fills = [r["non_stroking_color"] for r in page.rects if r.get("fill") and r["width"] < 40
                         and r["x0"] <= px <= r["x1"] and r["top"] <= py <= r["bottom"]]
                colour = tuple(round(float(c), 2) for c in fills[-1]) if fills and isinstance(fills[-1], (tuple, list)) else ()
                if colour and set(colour) != {1.0}:
                    day = date(first_year + (i > 4), (i + 7) % 12 + 1, int(m.group()))
                    shaded.append(f"{day.isoformat()} shaded " + " ".join(f"{c:.2f}" for c in colour))
    return [x for x in lines if x] + sorted(shaded)


def difference(was: list[str], now: list[str]) -> str:
    gone, new = [x for x in was if x not in now], [x for x in now if x not in was]
    if not gone and not new:
        return "the text and the shaded days on page 1 are the same as before"
    cut = lambda xs: " | ".join(xs[:SHOW]) + (f" (and {len(xs) - SHOW} more)" if len(xs) > SHOW else "")   # noqa: E731
    return "; ".join(p for p in (f"removed: {cut(gone)}" if gone else "", f"added: {cut(new)}" if new else "") if p)


def check(watch: dict, fetcher, base: Path = ROOT, read_pdf=pdf_lines) -> list[str]:
    """What differs from what the owner approved, one sentence each ([] = everything read, nothing changed)."""
    from scrapers.polite_fetch import Refused
    rule = next(r for r in watch["rules"] if r["kind"] == KIND)
    data = json.loads((base / rule["file"]).read_text(encoding="utf-8"))
    ours = {y["pdf"]: y for y in data["years"]}
    out: list[str] = []

    def body(url: str) -> bytes | None:
        r = fetcher.get(url)
        if isinstance(r, Refused) or r.status != 200 or r.cut:
            why = r.reason if isinstance(r, Refused) else "cut at the size cap" if r.cut else f"status {r.status}"
            out.append(f"{url} could not be read ({why}), so it is not known whether it changed.")
            return None
        return r.body

    page = body(data["source"]["url"])
    if page is not None:
        linked = set(re.findall(rule["links"], page.decode("utf-8", errors="replace")))
        for url in sorted(linked - set(ours)):
            out.append(f"the calendar page links a family calendar we have not read: {url}")
        for url in sorted(set(ours) - linked):
            out.append(f"the calendar page no longer links the {ours[url]['schoolYear']} file our dates come from: {url}")
    for url, y in ours.items():
        pdf = body(url)
        if pdf is None or hashlib.sha256(pdf).hexdigest() == y["sha256"]:
            continue
        try:
            baseline = base / rule["baselines"] / f"{watch['town']}-{y['schoolYear']}.txt"
            diff = difference(baseline.read_text(encoding="utf-8").splitlines(), read_pdf(pdf, int(y["schoolYear"][:4])))
        except Exception as exc:   # a file that is no PDF any more is still a change to report
            diff = f"it could not be compared ({exc.__class__.__name__})"
        out.append(f"the {y['schoolYear']} calendar file has changed: {diff}.")
    return out


def finding(watch: dict, problems: list[str]) -> dict:
    return {"check": CHECK_ID, "town": watch["town"], "pattern": watch["id"], "path": f"/{watch['town']}/school-calendar",
            "message": f"{watch['name']}: " + " ".join(problems) + " No date on /school-calendar/ was changed: show the owner the difference first."}


def due(watch: dict, last_attempt: date | None, today: date, base: Path = ROOT) -> bool:
    """Every `every_days` days, counted from the last attempt; before the first one, from the day the dates were read."""
    rule = next(r for r in watch["rules"] if r["kind"] == KIND)
    since = last_attempt or date.fromisoformat(json.loads((base / rule["file"]).read_text(encoding="utf-8"))["checkedOn"])
    return today - since >= timedelta(days=rule["every_days"])


def _store(cur, source_id: str, watch: dict, url: str, note: str | None) -> None:
    cur.execute("INSERT INTO help_source_checks (source_id, town_id, url, http_status, note, checked_at) VALUES (%s, %s, %s, %s, %s, now()) "
                "ON CONFLICT (source_id) DO UPDATE SET url = EXCLUDED.url, http_status = EXCLUDED.http_status, note = EXCLUDED.note, checked_at = now()",
                (source_id, watch["town"], url, None if note else 200, note))


def run(watch: dict, fetcher, conn, today: date, write: bool, report, base: Path = ROOT) -> list[dict] | None:
    """None when not due. The issue is filed before the attempt is stored: if filing fails, tomorrow's run tries again."""
    with conn.cursor() as cur:
        cur.execute("SELECT checked_at FROM help_source_checks WHERE source_id = %s", (f"{watch['id']}:read",))
        got = cur.fetchone()
    if not due(watch, got[0].date() if got else None, today, base):
        return None
    problems = check(watch, fetcher, base)
    findings = [finding(watch, problems)] if problems else []
    print(f"[source-watch] {watch['id']}: " + ("nothing changed" if not problems else "; ".join(problems)))
    if write:
        report(findings)
        url = json.loads((base / next(r for r in watch["rules"] if r["kind"] == KIND)["file"]).read_text(encoding="utf-8"))["source"]["url"]
        with conn.cursor() as cur:
            _store(cur, f"{watch['id']}:read", watch, url, "; ".join(problems)[:500] or None)
            if not problems:
                _store(cur, watch["id"], watch, url, None)
        conn.commit()
    return findings


def main(argv: list[str]) -> int:
    if len(argv) != 4 or argv[0] != "baseline":
        print(__doc__, file=sys.stderr)
        return 2
    body = Path(argv[1]).read_bytes()
    Path(argv[3]).write_text("\n".join(pdf_lines(body, int(argv[2]))) + "\n", encoding="utf-8", newline="\n")
    print(argv[3], hashlib.sha256(body).hexdigest())
    return 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))
