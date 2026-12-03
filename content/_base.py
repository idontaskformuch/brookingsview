"""town_label(): the town's name for prompts ("Brookings, South Dakota" / "Glasgow, Scotland").

The rest of this module (generate_article() and the content-track helpers) was removed with the content track's generators
(owner 3 dec (11), point 4); git history has it. new_in_town_digest.py still imports town_label from here.
"""
from __future__ import annotations

from ai_pipeline.town_guard import STATE_NAMES
from config.country_profile import is_us


def town_label(cfg: dict | None) -> str:
    """Bygg strängen 'Ortsnamn, Delstat' från en orts config-dict.

    Central källa till ortsnamnet i prompts -- ingen modul ska hårdkoda en
    specifik ort. Expanderar delstatsförkortningen till fullt namn
    (configens 'state'-fält är bara "SD"/"CA" etc.). Faller tillbaka snällt om
    cfg saknas/ofullständig eller delstaten inte finns i STATE_NAMES, så en
    trasig eller ofullständig config ger ett vagt men ofarligt resultat, inte fel ort.

    STATE_NAMES lives in ai_pipeline.town_guard, not here -- that module's
    config-derived identity blocklist needs the same abbreviation->full-name
    expansion (a town's config states "SD", but the blocked term is "South
    Dakota"), and importing one shared dict beats keeping two in sync.
    """
    cfg = cfg or {}
    name = cfg.get("display_name")
    if not is_us(cfg):
        # Towns outside the US have a region (nation) instead of a state.
        region = cfg.get("region")
        return f"{name}, {region}" if name and region else name or "its coverage area"
    state_abbr = cfg.get("state")
    state = STATE_NAMES.get(state_abbr, state_abbr)
    if name and state:
        return f"{name}, {state}"
    return name or "its coverage area"
