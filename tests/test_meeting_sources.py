"""scrapers/meeting_sources.py (multi-authority A3, owner 2026-12-11): one resolver for a site's meeting sources.
Single sites (all four today) must get exactly what the direct cfg["data_sources"]["city_meetings"] reads gave before; a
multi-authority config adds one source per authority. No other Python file reads the city_meetings key directly any more."""
from __future__ import annotations

import json
import re
from pathlib import Path

import pytest

from scrapers.meeting_sources import council_meetings_cfg, meeting_sources, meetings_have_time

ROOT = Path(__file__).resolve().parent.parent
TOWNS = ["brookings_sd", "broomfield_co", "glasgow", "moreno_valley_ca"]


def _cfg(town: str) -> dict:
    return json.loads((ROOT / "configs" / f"{town}.json").read_text(encoding="utf-8"))


@pytest.mark.parametrize("town", TOWNS)
def test_single_sites_unchanged(town):
    cfg = _cfg(town)
    ds = cfg["data_sources"]
    sources = meeting_sources(cfg)
    assert [s.source_key for s in sources] == [k for k in ("city_meetings", "county_meetings") if k in ds]
    assert all(s.authority_id is None for s in sources)
    assert all(s.cfg is ds[s.source_key] for s in sources)  # the same dict, not a copy
    assert council_meetings_cfg(cfg) is ds["city_meetings"]
    # the expression every caller used before A3
    assert meetings_have_time(cfg) == ds.get("city_meetings", {}).get("meetings_have_time", False)


def test_the_real_flags():
    # Read from the configs 2026-12-11: Glasgow (CoInS), Broomfield (AgendaLink), Moreno (eSCRIBE) carry real times; Brookings
    # (Legistar) has bare dates.
    assert {t: meetings_have_time(_cfg(t)) for t in TOWNS} == {
        "brookings_sd": False, "broomfield_co": True, "glasgow": True, "moreno_valley_ca": True,
    }


def test_missing_source_behaves_like_the_old_direct_read():
    with pytest.raises(KeyError):
        council_meetings_cfg({"data_sources": {}})
    assert meetings_have_time({"data_sources": {}}) is False
    assert meetings_have_time(None) is False
    assert meeting_sources(None) == []


def test_multi_authority_adds_one_source_per_authority():
    # Shape from the A0 design (.claude/specs/multi-authority-a0-report.md "Config schema"); GSS codes are the real ONS ones.
    salford = {"type": "moderngov", "meetings_have_time": True}
    cfg = {
        "structure": "multi_authority",
        "data_sources": {},
        "authorities": [
            {"id": "gm_manchester", "slug": "manchester", "gss": "E08000003", "data_sources": {"bins": {"kind": "link"}}},
            {"id": "gm_salford", "slug": "salford", "gss": "E08000006", "data_sources": {"meetings": salford}},
        ],
    }
    sources = meeting_sources(cfg)
    assert [(s.authority_id, s.source_key) for s in sources] == [("gm_salford", "meetings_salford")]
    assert council_meetings_cfg(cfg, "gm_salford") is salford
    assert meetings_have_time(cfg, "gm_salford") is True
    assert meetings_have_time(cfg) is False  # no site-level city_meetings
    with pytest.raises(KeyError):
        council_meetings_cfg(cfg, "gm_manchester")  # no meetings source configured (yet)


def test_authorities_ignored_on_a_single_site():
    cfg = _cfg("broomfield_co")
    cfg["authorities"] = [{"id": "x", "slug": "x", "data_sources": {"meetings": {}}}]
    assert [s.source_key for s in meeting_sources(cfg)] == ["city_meetings"]


_DIRECT = re.compile(r"""\[\s*["']city_meetings["']\s*\]|\.get\(\s*["']city_meetings["']""")


def test_no_direct_city_meetings_read_outside_the_resolver():
    offenders = []
    for folder in ("ai_pipeline", "db", "scrapers", "scripts", "qa"):
        for path in (ROOT / folder).rglob("*.py"):
            if path.name == "meeting_sources.py":
                continue
            for i, line in enumerate(path.read_text(encoding="utf-8").splitlines(), 1):
                if _DIRECT.search(line):
                    offenders.append(f"{path.relative_to(ROOT).as_posix()}:{i}")
    assert offenders == []
