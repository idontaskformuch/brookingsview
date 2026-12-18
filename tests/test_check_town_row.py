"""scripts/check_town_row.py (18 Dec 2026): chicago_il had no towns row, so every crawler hit on thechicagoview.com failed its
ai_crawler_hits insert (FK) with Neon 400 (168 on 17-18 Dec)."""
from pathlib import Path

from scripts.check_town_row import missing_towns

ROOT = Path(__file__).resolve().parents[1]
# The live towns table on 18 Dec 2026 13:10Z (read-only SELECT town_id FROM towns): four rows, no chicago_il.
TOWNS_18_DEC = {"brookings_sd", "broomfield_co", "glasgow", "moreno_valley_ca"}


def test_chicago_missing_from_the_real_towns_table():
    assert missing_towns(["chicago_il"], TOWNS_18_DEC) == ["chicago_il"]
    assert missing_towns(["glasgow", "broomfield_co"], TOWNS_18_DEC) == []


def test_chicago_deploy_checks_its_row_before_deploying():
    wf = (ROOT / ".github" / "workflows" / "chicago-deploy.yml").read_text(encoding="utf-8")
    check, deploy = wf.find("python -m scripts.check_town_row chicago_il"), wf.find("wrangler_deploy_retry.sh --env chicago")
    assert 0 <= check < deploy
