"""scrapers/tm_compact.py: what is stored of a Ticketmaster event, and a day's entry times as one row (owner 31 Dec 2026). Real rows of the Balloon
Museum, tm_events chicago_il, run 167; the build's half is in site/src/lib/ticketmaster-store.test.ts, on the same fixture."""
import copy
import json
import re
from datetime import datetime, timezone
from pathlib import Path
from zoneinfo import ZoneInfo

from scrapers.tm_compact import MIN_SLOTS, fold, slim
from scrapers.tm_ingest import event_start

ROOT = Path(__file__).resolve().parent.parent
DAY = json.loads((ROOT / "site/src/lib/fixtures/tm-day-of-slots-2026-12-31.json").read_text(encoding="utf-8"))
RAW = json.loads((ROOT / "tests/fixtures/tm_event_raw_2026-12-31.json").read_text(encoding="utf-8"))
CHICAGO = ZoneInfo("America/Chicago")
YEAR = datetime(2027, 12, 31, tzinfo=timezone.utc)


def rows(raws):
    return [{"tm_id": r["id"], "start_at": event_start(r, CHICAGO)[0], "start_local_date": event_start(r, CHICAGO)[1], "raw": r} for r in copy.deepcopy(raws)]


def folded(raws, until=YEAR):
    return fold(rows(raws), until, CHICAGO)


def test_slim_keeps_what_the_build_reads_and_the_picture_it_takes():
    assert slim(RAW) == DAY["events"][0] and slim(slim(RAW)) == slim(RAW)
    assert len(json.dumps(slim(RAW))) < len(json.dumps(RAW)) / 4
    widest = max((i for i in RAW["images"] if not i.get("fallback")), key=lambda i: i["width"])
    assert slim(RAW)["images"] == [{k: widest[k] for k in ("url", "width", "height")}]
    only = {**RAW, "images": [{**i, "fallback": True} for i in RAW["images"]]}  # changed: every picture a placeholder
    assert slim(only)["images"] == []


def test_every_field_the_build_reads_is_kept():
    """The names after raw./r./e. in ticketmaster.ts and ticketmaster-store.ts, against a row with everything."""
    text = "".join((ROOT / "site/src/lib" / f).read_text(encoding="utf-8") for f in ("ticketmaster.ts", "ticketmaster-store.ts"))
    read = set(re.findall(r"\braw\.([a-zA-Z_]+)", text)) - {"length", "map", "filter", "push", "toFixed", "slots"}
    full = {**RAW, "info": "x", "pleaseNote": "x", "priceRanges": [{"min": 1, "max": 2, "currency": "USD"}], "promoter": {"id": "1", "name": "x"}}
    assert {"id", "name", "dates", "images", "_embedded", "classifications", "sales", "url", "promoter", "info", "pleaseNote", "priceRanges"} <= read
    assert read <= set(slim(full)), read - set(slim(full))


def test_seven_entry_times_of_a_day_are_one_row_with_a_fixed_id():
    [row] = folded(DAY["events"])
    assert row["raw"] == DAY["row"] and row["tm_id"].startswith("day-")
    assert [s["id"] for s in row["raw"]["slots"]] == [e["id"] for e in DAY["events"]]
    assert row["raw"]["dates"]["end"]["dateTime"] == DAY["events"][-1]["dates"]["end"]["dateTime"]
    assert row["start_at"] == event_start(DAY["events"][-1], CHICAGO)[0]  # the run that decides must cover the whole day
    assert folded(DAY["events"][:0:-1])[0]["tm_id"] == row["tm_id"]  # six of them, in another order: the same id


def test_five_times_a_canceled_sixth_or_a_sold_out_title_stay_apart():
    assert len(folded(DAY["events"][:MIN_SLOTS - 1])) == MIN_SLOTS - 1
    six = copy.deepcopy(DAY["events"][:6])
    six[5]["dates"]["status"]["code"] = "cancelled"  # changed: the status
    assert len(folded(six)) == 6
    seven = copy.deepcopy(DAY["events"])
    seven[6]["dates"]["status"]["code"] = "cancelled"  # six are left: the row has all seven, the canceled one with its status
    [row] = folded(seven)
    assert row["raw"]["slots"][6]["dates"]["status"]["code"] == "cancelled"
    seven = copy.deepcopy(DAY["events"])
    seven[6]["name"] = "*SOLD OUT* " + seven[6]["name"]  # changed: the title
    assert sorted(len(r["raw"].get("slots", [1])) for r in folded(seven)) == [1, 6]


def test_a_day_the_run_did_not_read_to_its_end_is_not_folded():
    assert len(folded(DAY["events"], datetime(2027, 1, 30, 5, 59, tzinfo=timezone.utc))) == 7  # 23:59 on 29 Jan in Chicago
    assert len(folded(DAY["events"], datetime(2027, 1, 30, 6, 0, tzinfo=timezone.utc))) == 1
    assert len(folded(DAY["events"], None)) == 7
