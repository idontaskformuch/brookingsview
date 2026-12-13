-- Traffic incident version history (Broomfield search-data Phase 1A; proposal .claude/specs/broomfield-search-data-1a-proposal.md,
-- owner 13 Dec 2026: "kör migration 083"). Additive only, no rows inserted here.
--
-- traffic_incident_versions  one row per state of an incident: written by the traffic parsers (scrapers/traffic_versions.py, from
--                            their after_upsert hook, in the scrape's own transaction) on first sight and whenever description,
--                            severity, ends_at or road changes. Never updated or deleted by code. Not a trigger: apply_migration
--                            accepts only CREATE TABLE/INDEX and ADD COLUMN.
--   road        raw, as the source gives it ("I-25S", "Eastbound 10")
--   road_key    normalized by scrapers/road_key.py from config/countries/<country>.json roadKeys (per state/nation); NULL = no rule
--   observed_at the scrape that first saw this state (the incident's last_seen_at in that run). Never a site change on its own
--               (owner 13 Dec: goes into scripts/ci_changed.py VOLATILE when Phase 4 adds the traffic tables to the check).
-- traffic_incidents.road_key  the same key on the live row.
--
-- Rollback (own yes + backup, not part of this file): DROP TABLE traffic_incident_versions;
--                                                       ALTER TABLE traffic_incidents DROP COLUMN road_key;

CREATE TABLE IF NOT EXISTS traffic_incident_versions (
    id            BIGSERIAL PRIMARY KEY,
    incident_id   BIGINT NOT NULL REFERENCES traffic_incidents(id),
    town_id       TEXT NOT NULL REFERENCES towns(town_id),
    description   TEXT,
    severity      TEXT,
    ends_at       TIMESTAMPTZ,
    road          TEXT,
    road_key      TEXT,
    observed_at   TIMESTAMPTZ NOT NULL,
    snapshot_id   BIGINT REFERENCES source_snapshots(id),
    created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_tiv_incident ON traffic_incident_versions (incident_id, observed_at);

CREATE INDEX IF NOT EXISTS idx_tiv_town_road ON traffic_incident_versions (town_id, road_key, observed_at);

ALTER TABLE traffic_incidents ADD COLUMN IF NOT EXISTS road_key text;
