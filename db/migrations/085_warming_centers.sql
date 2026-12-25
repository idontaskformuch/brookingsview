-- Chicago's warming centers (owner 25 Dec 2026: "Ja, skapa tabellen warming_centers enligt din SQL"; .claude/specs/chicago-warming-centers-25dec.md).
-- One row per town: the last GOOD read of the city's list (data.cityofchicago.org h243-v2q5), written only by scrapers/chicago_warming_centers.py.
-- A read that fails or has under 200 rows never touches the row. Additive only.
--   source_updated_at  when the city last changed the dataset (rowsUpdatedAt), shown on the page
--   fetched_at         our last good read
--   rows               the dataset's rows as received, each with the area worked out from its address
--
-- Rollback (own yes + backup, not part of this file): DROP TABLE IF EXISTS warming_centers;

CREATE TABLE IF NOT EXISTS warming_centers (
    town_id           TEXT PRIMARY KEY REFERENCES towns(town_id),
    source_updated_at TIMESTAMPTZ NOT NULL,
    fetched_at        TIMESTAMPTZ NOT NULL,
    rows              JSONB NOT NULL
);
