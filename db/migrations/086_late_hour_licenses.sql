-- Chicago's late-hour liquor licenses for /open-late/ (owner 26 Dec 2026: "Ja, skapa late_hour_licenses med din SQL och fyll den").
-- One row per town: the last GOOD read of the city's list (data.cityofchicago.org uupf-x98q, license_description 'Late Hour'), written only by
-- scrapers/chicago_late_hours.py. A read that fails or has under 80 rows never touches the row. Additive only.
--   source_updated_at  when the city last changed the dataset (rowsUpdatedAt)
--   fetched_at         our last good read, shown on the page
--   rows               one per license: number, name, address, start and end dates, and its hand-matched OpenStreetMap places
--
-- Rollback (own yes + backup, not part of this file): DROP TABLE IF EXISTS late_hour_licenses;

CREATE TABLE IF NOT EXISTS late_hour_licenses (
    town_id           TEXT PRIMARY KEY REFERENCES towns(town_id),
    source_updated_at TIMESTAMPTZ NOT NULL,
    fetched_at        TIMESTAMPTZ NOT NULL,
    rows              JSONB NOT NULL
);
