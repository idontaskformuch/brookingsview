"""Adzuna is off in every town (owner 4 dec (1), point 3; terms audit .claude/audit/adzuna-terms-2026-12-03.md).

No town collects jobs, and nothing computes an aggregate from the stored jobs rows any more. The rows themselves stay in
the database; this test only locks the collection and the aggregate writer."""
import json
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parent.parent
TOWNS = ["brookings_sd", "moreno_valley_ca", "broomfield_co", "glasgow"]


@pytest.mark.parametrize("town", TOWNS)
def test_jobs_collection_is_off(town):
    cfg = json.loads((ROOT / "configs" / f"{town}.json").read_text(encoding="utf-8"))
    jobs = cfg["data_sources"].get("jobs")
    assert jobs is None or jobs["enabled"] is False, town


def test_workplace_watch_writes_no_posting_counts():
    src = (ROOT / "ai_pipeline" / "workplace_watch_digest.py").read_text(encoding="utf-8")
    assert "INSERT INTO employer_job_stats" not in src
    assert "FROM jobs" not in src


def test_no_workflow_maps_adzuna_secrets():
    # Owner 4 dec (2), point 3: the mappings go and the repo's ADZUNA_* secrets are deleted, so a mapping would resolve to "".
    hits = [p.name for p in sorted((ROOT / ".github" / "workflows").glob("*.yml")) if "ADZUNA" in p.read_text(encoding="utf-8")]
    assert hits == []
