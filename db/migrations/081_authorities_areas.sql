-- Multi-authority A3 (spec .claude/specs/multi-authority-a0.md + -a0-report.md item 7; owner 2026-12-11). Additive only.
-- A big-city site (Greater Manchester: 10 councils under GMCA; Chicago: 77 community areas under one city; London: 32 boroughs
-- under the GLA) needs to say WHICH authority a meeting or a school alert belongs to and WHICH area an event, story or place is in.
-- NULL everywhere = town-wide, which is what every existing row is: single-authority sites and every current query are unchanged.
-- Geometry stays in static files (site/src/data/town-boundaries/, later area-boundaries/<town>.json), not in Postgres.
-- No rows are inserted here: authority/area rows are seeded when a site needs them (A8/A9), as their own approved write.
-- Rollback (not part of this file): .claude/specs/multi-authority-a3.md.

-- An authority: a body that runs something (council, combined authority, GLA, city, county, school district).
-- authority_id  stable id, '<town prefix>_<slug>': 'gm_salford', 'gm_gmca', 'chi_city', 'lon_camden'
-- gss_code      ONS GSS code in the UK ('E08000006' Salford); NULL in the US
-- parent_id     the umbrella ('gm_salford' -> 'gm_gmca'); NULL at the top
CREATE TABLE IF NOT EXISTS authorities (
    authority_id TEXT PRIMARY KEY,
    town_id      TEXT NOT NULL REFERENCES towns(town_id),
    kind         TEXT NOT NULL CHECK (kind IN ('council', 'combined_authority', 'gla', 'city', 'county', 'school_district')),
    name         TEXT NOT NULL,
    gss_code     TEXT,
    parent_id    TEXT REFERENCES authorities(authority_id),
    created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- An area: the unit a /area/<slug>/ hub page is built for (D2, D5: borough/council level in the UK, community area in Chicago).
-- authority_id  the authority that governs it (GM/London: the council itself; Chicago: 'chi_city'); NULL if none is modelled
CREATE TABLE IF NOT EXISTS areas (
    area_id      TEXT PRIMARY KEY,
    town_id      TEXT NOT NULL REFERENCES towns(town_id),
    authority_id TEXT REFERENCES authorities(authority_id),
    kind         TEXT NOT NULL CHECK (kind IN ('borough', 'council_area', 'community_area', 'ward')),
    slug         TEXT NOT NULL,
    name         TEXT NOT NULL,
    created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (town_id, slug)
);

-- Who held the meeting / who sent the alert (NULL = the town's one authority, as today).
ALTER TABLE meetings      ADD COLUMN IF NOT EXISTS authority_id TEXT REFERENCES authorities (authority_id);
ALTER TABLE school_alerts ADD COLUMN IF NOT EXISTS authority_id TEXT REFERENCES authorities (authority_id);
-- Where it is (NULL = town-wide or not yet placed). Facilities live in places (there is no facilities table live).
ALTER TABLE events        ADD COLUMN IF NOT EXISTS area_id TEXT REFERENCES areas (area_id);
ALTER TABLE stories       ADD COLUMN IF NOT EXISTS area_id TEXT REFERENCES areas (area_id);
ALTER TABLE places        ADD COLUMN IF NOT EXISTS area_id TEXT REFERENCES areas (area_id);
-- Staleness per council source. Plain TEXT on purpose: logging a scrape run must never fail on a missing authority row.
ALTER TABLE scrape_runs      ADD COLUMN IF NOT EXISTS authority_id TEXT;
ALTER TABLE source_snapshots ADD COLUMN IF NOT EXISTS authority_id TEXT;

-- The two reads an area hub makes: an area's upcoming events, an authority's latest meetings.
CREATE INDEX IF NOT EXISTS idx_events_town_area_start ON events (town_id, area_id, starts_at);
CREATE INDEX IF NOT EXISTS idx_meetings_town_authority_date ON meetings (town_id, authority_id, meeting_date DESC);
