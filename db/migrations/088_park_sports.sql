-- Chicago's park sports for /sports/<sport>/ (owner 27 Dec 2026, .claude/specs/chicago-park-sports-27dec.md). Run 27 Dec 2026 with the owner's yes.
-- One row per town: the last GOOD read of the Park District's activities (data.cityofchicago.org tn7v-6rnw), written only by
-- scrapers/chicago_park_sports.py. A read that fails or has under 200 rows never touches the row. Additive only.
--   source_updated_at  when the city last changed the dataset (rowsUpdatedAt)
--   fetched_at         our last good read
--   rows               the rows of the sports with a page and the rows for people with disabilities, as received, each with its community area
--
-- Rollback (own yes + backup, not part of this file): DROP TABLE IF EXISTS park_sports;

CREATE TABLE IF NOT EXISTS park_sports (
    town_id           TEXT PRIMARY KEY REFERENCES towns(town_id),
    source_updated_at TIMESTAMPTZ NOT NULL,
    fetched_at        TIMESTAMPTZ NOT NULL,
    rows              JSONB NOT NULL
);
