"""Meeting sources per site (multi-authority A3, owner 2026-12-11; spec .claude/specs/multi-authority-a0-report.md "Config schema").

A single-authority site (every site today) has its meeting sources as `data_sources` keys: `city_meetings`, plus `county_meetings` where
one exists. A multi-authority site (`"structure": "multi_authority"`: Greater Manchester, Chicago, London) also lists `authorities[]`,
each with its own `data_sources.meetings`. This module is the one place that knows both shapes, so code that reads "the meetings
source" does not grow a second path per site type.

authority_id is what goes into meetings.authority_id / scrape_runs.authority_id (migration 081): None for a site-level source, which
keeps every existing row and query town-wide, exactly as before 081.
"""
from __future__ import annotations

from dataclasses import dataclass

# Site-level meeting keys, in the order a site lists them today. city_meetings is the council's own.
SITE_MEETING_KEYS = ("city_meetings", "county_meetings")


@dataclass(frozen=True)
class MeetingSource:
    authority_id: str | None  # None = the site's own (town-wide) source
    source_key: str           # scrape_runs.source_key: 'city_meetings', 'county_meetings', 'meetings_<authority slug>'
    cfg: dict                 # the source's own config block, the same dict object as in the site config


def is_multi_authority(cfg: dict | None) -> bool:
    return (cfg or {}).get("structure") == "multi_authority"


def meeting_sources(cfg: dict | None) -> list[MeetingSource]:
    """Every meeting source of the site: the site-level keys first, then one per authority that has `data_sources.meetings`."""
    cfg = cfg or {}
    ds = cfg.get("data_sources") or {}
    out = [MeetingSource(None, key, ds[key]) for key in SITE_MEETING_KEYS if isinstance(ds.get(key), dict)]
    if is_multi_authority(cfg):
        for a in cfg.get("authorities") or []:
            src = (a.get("data_sources") or {}).get("meetings")
            if isinstance(src, dict):
                out.append(MeetingSource(a["id"], f"meetings_{a['slug']}", src))
    return out


def council_meetings_cfg(cfg: dict, authority_id: str | None = None) -> dict:
    """The council meetings source's config: the site's `city_meetings` (authority_id None), or that authority's own source.
    Raises KeyError when there is none, exactly like the direct cfg["data_sources"]["city_meetings"] it replaces."""
    for s in meeting_sources(cfg):
        if s.authority_id == authority_id and (authority_id is not None or s.source_key == "city_meetings"):
            return s.cfg
    raise KeyError(authority_id or "city_meetings")


def meetings_have_time(cfg: dict | None, authority_id: str | None = None) -> bool:
    """The council source's `meetings_have_time` flag (meeting_date is a real instant, not a bare date); False when unset or absent."""
    try:
        return bool(council_meetings_cfg(cfg or {}, authority_id).get("meetings_have_time", False))
    except KeyError:
        return False
