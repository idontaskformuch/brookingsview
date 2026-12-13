"""Road key for a traffic incident (Broomfield search-data Phase 1A, owner 13 Dec 2026): the raw road name from the feed -> one key
per road ("I-25S" and "I-25N" -> "i-25"), so a road's history can be grouped for the Phase 4 road pages.

The rules are data, not code: config/countries/<country>.json "roadKeys" -> "regions" -> the town's state (US, configs/<town>.json
"state") or nation (GB, "nation"). Owner 13 Dec: Colorado and California rules must not leak into each other or into future UK sites,
so a town only ever reads its own region's list. Ordered rules, first match wins, "{1}" = the first group. No rule matches -> None:
a key is never guessed (Caltrans "Eastbound 210" is SR-210 or I-210 depending on where; config/countries/us.json says why it is left out).
"""
from __future__ import annotations

import re
from functools import lru_cache

from config.country_profile import load_country, profile_for


def region_of(cfg: dict) -> str | None:
    """The town's state (US) or nation (GB): the key into roadKeys.regions."""
    return cfg.get("state") or cfg.get("nation")


@lru_cache(maxsize=None)
def _compiled(country: str, region: str | None) -> tuple[tuple[re.Pattern, str], ...]:
    regions = (load_country(country).get("roadKeys") or {}).get("regions") or {}
    rules = (regions.get(region) or {}).get("rules") or []
    return tuple((re.compile(r["match"]), r["key"]) for r in rules)


def road_rules(cfg: dict) -> tuple[tuple[re.Pattern, str], ...]:
    return _compiled(profile_for(cfg)["id"], region_of(cfg))


def normalize_road(raw: str | None, cfg: dict) -> str | None:
    """The road's key, or None when the name is empty or no rule of the town's own region matches."""
    if not raw or not raw.strip():
        return None
    name = raw.strip()
    for pattern, key in road_rules(cfg):
        m = pattern.match(name)
        if m:
            return re.sub(r"\{(\d+)\}", lambda g: m.group(int(g.group(1))), key).lower()
    return None
