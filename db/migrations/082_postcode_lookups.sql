-- UK postcode lookups for the in-town rule and the Ticketmaster venue sanity filter (multi-authority A4 follow-up, owner 2026-12-12:
-- "postcode cache refresh: automatic, in the site's scrape workflow, the repo's existing pattern for CI-written data").
-- Written only by scripts/refresh_postcode_authorities.py --store db (glasgow-scrape, before and after the build). The build never
-- reads this table: the step before the build merges it into the workspace copy of site/src/data/postcodes/authorities.json.
-- Additive only, no rows inserted here. Rollback (not part of this file): DROP TABLE postcode_lookups.
--
-- postcode  normalised 'G51 1QH'
-- gss       local authority GSS code (postcodes.io codes.admin_district); NULL = postcodes.io did not know the postcode
-- name      local authority name ('Glasgow City')
-- lat, lon  the postcode's centroid (postcodes.io latitude/longitude), for the Ticketmaster venue distance check
-- checked   the day postcodes.io was asked
CREATE TABLE IF NOT EXISTS postcode_lookups (
    postcode   TEXT PRIMARY KEY,
    gss        TEXT,
    name       TEXT,
    lat        NUMERIC(9, 6),
    lon        NUMERIC(9, 6),
    checked    DATE NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
