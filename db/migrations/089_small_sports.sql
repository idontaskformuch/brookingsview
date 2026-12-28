-- Chicago's bowling, roller derby and curling for /sports/<sport>/ (owner 28 Dec 2026, .claude/specs/chicago-small-sports-28dec.md). Run 28 Dec 2026 with the owner's yes.
-- One row per town and source: the last GOOD reading of the organizer's page, written only by scrapers/chicago_small_sports.py. A reading that
-- fails never touches the row; the site hides it 45 days after confirmed_at. Additive only.
--
-- Rollback (own yes + backup, not part of this file): DROP TABLE IF EXISTS small_sports;

CREATE TABLE IF NOT EXISTS small_sports (
    town_id      TEXT NOT NULL REFERENCES towns(town_id),
    source_id    TEXT NOT NULL,
    source_url   TEXT NOT NULL,
    confirmed_at TIMESTAMPTZ NOT NULL,
    rows         JSONB NOT NULL,
    PRIMARY KEY (town_id, source_id)
);
