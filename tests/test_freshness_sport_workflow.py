"""Owner 2026-12-03 (4), C4: every sport source's alert names the workflow that runs THAT town's sports. Before: "Check the
brookings-sports workflow run" also for Glasgow's sources (issues #8, #13, #18-#23). Real sources: scripts.check_freshness.sport_sources()
(8 on 3 Dec); real warning text: issue #24 (brookings_sd internal:sdsu-club-hockey)."""
import re
from datetime import datetime, timedelta, timezone
from pathlib import Path

from scripts import check_freshness as cf

ROOT = Path(__file__).resolve().parent.parent
NOW = datetime(2026, 12, 3, 12, tzinfo=timezone.utc)


def runs_town(workflow: str, town: str) -> bool:
    return bool(re.search(rf"sports\.runner --town {town}\b", (ROOT / ".github" / "workflows" / f"{workflow}.yml").read_text(encoding="utf-8")))


def test_every_sport_source_alert_names_its_own_towns_workflow():
    sources = cf.sport_sources()
    assert {t for t, _ in sources} == {"brookings_sd", "glasgow"}
    for town, sid in sources:
        wf = cf.sport_workflow(town)
        assert runs_town(wf, town), (town, wf)
        stale = cf.stale_finding("sport", town, sid, None, NOW)["message"]
        assert f"Check the {wf} workflow run" in stale, stale
        other = {cf.sport_workflow(t) for t, _ in sources} - {wf}
        assert not any(o in stale for o in other), stale
        warn = cf.sport_warning_finding(town, sid, "warning: Jacks Club Hockey: not read (the feed answered with an empty body "
                                        "(transient; tried again next run)); its rows were left as they were", NOW - timedelta(days=4), NOW)
        assert f"check the {wf} workflow log" in warn["message"]


def test_the_two_towns_get_their_own_workflows():
    assert cf.sport_workflow("brookings_sd") == "brookings-sports"
    assert cf.sport_workflow("glasgow") == "glasgow-sports"
