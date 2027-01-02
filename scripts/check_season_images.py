"""Does every launched town have "This week" photos for the season now and 30 days ahead? (owner 1 Jan 2027)

Why: spring had no photos in four towns and every build would have stopped on 30 Jan 2027. A build now goes on with a neutral photo
(site/src/lib/city-face.ts neutralWeekImage), so this check is what says a season is missing: one issue per town and season through
qa/report.py, closed by the next clean check. Runs in .github/workflows/qa-daily.yml, job season-images.

Usage:
    python -m scripts.check_season_images
"""
from __future__ import annotations

import json
import os
import shutil
import subprocess
import sys
from pathlib import Path

from qa.report import report

CHECK_ID = "ops.season-images-missing"
SITE = Path(__file__).resolve().parent.parent / "site"


def findings(gaps: list[dict]) -> list[dict]:
    """One finding per town and season. Pure."""
    return [{"check": CHECK_ID, "town": g["town"], "pattern": g["season"], "path": f"/#{g['season']}-photos",
             "message": f"{g['town']} has {g['have']} \"This week\" photo(s) for {g['season']} and needs {g['need']}. "
                        "Until they are added the front page has a neutral photo of the town or none. Add them with scripts/source_this_week_images.py."}
            for g in gaps]


def read_gaps() -> dict:
    npx = shutil.which("npx") or "npx"
    out = subprocess.run([npx, "vite-node", "--config", "vite-node.config.ts", "scripts/season-image-gaps.ts"], cwd=SITE,
                         # site-config needs a town (the script reads every one), lib/db.ts an address (it asks the database nothing; qa-daily has none)
                         env={"DATABASE_URL": "postgresql://none:none@localhost/none", **os.environ, "SITE_CITY": "brookings_sd"},
                         check=True, capture_output=True, text=True, encoding="utf-8").stdout
    return json.loads(out.strip().splitlines()[-1])


def main() -> int:
    data = read_gaps()
    found = findings(data["gaps"])
    for f in found:
        print(f"  [season-images] {f['message']}")
    if not found:
        print("  [season-images] ok, every launched town has photos for this season and the next 30 days")
    if "--dry-run" in sys.argv or not os.environ.get("GITHUB_TOKEN"):
        print("  [season-images] no issue opened (dry run or no GITHUB_TOKEN)")
        return 0
    repo, run = os.environ.get("GITHUB_REPOSITORY", ""), os.environ.get("GITHUB_RUN_ID")
    report(found, report_only=False, scope_towns=set(data["towns"]), clean_to_close=1,
           run_url=f"https://github.com/{repo}/actions/runs/{run}" if run else "", scope_checks=lambda c: c == CHECK_ID)
    return 0  # the issue is the alarm; the sweep itself is not red for a missing photo


if __name__ == "__main__":
    raise SystemExit(main())
