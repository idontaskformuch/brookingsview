"""Dry run of ONE events sub-source: fetch + parse exactly as the events parser would, print what it would write. No database access.

    python -m scripts.dry_run_event_source broomfield_co broomfield_chamber [--all]

Requests go through PoliteFetcher with purpose "dryrun" (robots.txt first, one fetch per URL per UTC day, the saved copy after that). A
sub-source that is `paused` in config is still run here: that is what a dry run before the owner's yes is for. growthzone_public also
prints every event it judged, kept or not, with the rule that decided (--all; default: the kept ones and a count of the rest).
"""
from __future__ import annotations

import argparse
import json
import sys
from collections import Counter
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("town")
    ap.add_argument("source")
    ap.add_argument("--all", action="store_true", help="growthzone_public: also list every event that was left out, with its reason")
    args = ap.parse_args(argv)

    from scrapers.event_sources import EVENT_SOURCE_KINDS
    from scrapers.user_agent import user_agent

    cfg = json.loads((ROOT / "configs" / f"{args.town}.json").read_text(encoding="utf-8"))
    src = next((s for s in cfg["data_sources"]["events"]["sources"] if s.get("name") == args.source), None)
    if src is None:
        print(f"no events source {args.source!r} in configs/{args.town}.json")
        return 2
    kind = EVENT_SOURCE_KINDS.get(src.get("kind"))
    if kind is None:
        print(f"{args.source}: kind {src.get('kind')!r} is not fetchable")
        return 2
    raw = kind.fetch({**src, "_purpose": "dryrun"}, {"User-Agent": user_agent(args.town)})
    if raw is None:
        print(f"{args.source}: nothing fetched (refused or no url) -- see the line above")
        return 1
    if src["kind"] == "growthzone_public":
        items = json.loads(raw)["items"]
        kept = [i for i in items if i["keep"]]
        print(f"[{args.source}] {len(items)} events judged, {len(kept)} kept as public")
        for i in items if args.all else kept:
            print(f"  {'KEEP' if i['keep'] else 'drop'}  {i['title'][:70]:70}  {i['why']}")
        if not args.all:
            print("  left out by rule: " + "; ".join(f"{n} x {r}" for r, n in Counter(
                i["why"].split(":")[0].split(" (")[0] for i in items if not i["keep"]).most_common()))
    rows = kind.parse(args.source, raw, cfg["timezone"])
    print(f"[{args.source}] WOULD WRITE {len(rows)} events row(s); nothing was written")
    for r in sorted(rows, key=lambda r: r["starts_at"] or ""):
        extra = {k: v for k, v in r["raw_data"].items() if k in ("ticket_url", "sold_out", "matinee", "categories", "fees", "kept_because")}
        print(f"  {r['starts_at']}  {r['title'][:70]}\n      venue={r['venue']}\n      url={r['url']}" + (f"\n      {extra}" if extra else ""))
    return 0


if __name__ == "__main__":
    sys.exit(main())
