"""QA ops.season-images-missing (owner 1 Jan 2027)."""
import json
from pathlib import Path

from scripts.check_season_images import CHECK_ID, findings

ROOT = Path(__file__).resolve().parent.parent


def test_one_finding_per_town_and_season():
    # what site/scripts/season-image-gaps.ts gives for Brookings with the clock on 30 Jan 2027
    f = findings([{"town": "brookings_sd", "season": "spring", "have": 0, "need": 9}])
    assert len(f) == 1 and f[0]["check"] == CHECK_ID and f[0]["town"] == "brookings_sd" and f[0]["pattern"] == "spring"
    assert "0" in f[0]["message"] and "needs 9" in f[0]["message"]
    assert findings([]) == []


def test_the_check_is_known_and_runs_every_day():
    assert f'"{CHECK_ID}"' in json.dumps(json.loads((ROOT / "qa/checks.json").read_text(encoding="utf-8")))
    assert "python -m scripts.check_season_images" in (ROOT / ".github/workflows/qa-daily.yml").read_text(encoding="utf-8")
