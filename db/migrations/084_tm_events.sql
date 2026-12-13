-- Ticketmaster events stored at scrape time (tm_events T1; design .claude/specs/tm-events-design.md, owner 13 Dec 2026:
-- "T1 is approved: create migration 084 exactly as specified (with the two updated indexes), run it"). Additive only, no rows.
--
-- tm_fetch_runs  one row per ingest run per town (append only); "newest" is by started_at.
--   query_key      'lat,lon,radius,horizonDays', exactly the build's cache key
--   covered_until  start of the first window that failed or stayed capped, else horizon_end; NULL = no window completed uncapped
--   stop_reason    '429', '5xx', 'network', 'quota', 'capped', 'other'; NULL when complete
-- tm_events      one row per Ticketmaster event per town and query, written only by scrapers/tm_ingest.py (never by the build).
--   start_at         dates.start.dateTime; date-only events: localDate 00:00 town time (read rule only, never displayed);
--                    NULL only when the API gives no date (TBA/TBD)
--   start_local_date dates.start.localDate, display only
--   raw              RawTicketmasterEvent as received (normalization stays in the build)
--   last_seen_run_id the run that last returned the event (read rule in the design)
--
-- Rollback (own yes + backup, not part of this file; code back on the build-time fetch first):
--   DROP TABLE IF EXISTS tm_events;
--   DROP TABLE IF EXISTS tm_fetch_runs;

CREATE TABLE IF NOT EXISTS tm_fetch_runs (
    id             BIGSERIAL PRIMARY KEY,
    town_id        TEXT NOT NULL REFERENCES towns(town_id),
    query_key      TEXT NOT NULL,
    started_at     TIMESTAMPTZ NOT NULL,
    finished_at    TIMESTAMPTZ NOT NULL,
    horizon_end    TIMESTAMPTZ NOT NULL,
    covered_until  TIMESTAMPTZ,
    outcome        TEXT NOT NULL CHECK (outcome IN ('complete','partial','failed')),
    stop_reason    TEXT,
    windows        INT NOT NULL,
    capped_windows INT NOT NULL,
    calls          INT NOT NULL,
    raw_count      INT NOT NULL,
    api_total      INT,
    created_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS tm_fetch_runs_town_query_idx ON tm_fetch_runs (town_id, query_key, started_at DESC);

CREATE TABLE IF NOT EXISTS tm_events (
    town_id          TEXT NOT NULL REFERENCES towns(town_id),
    query_key        TEXT NOT NULL,
    tm_id            TEXT NOT NULL,
    start_at         TIMESTAMPTZ,
    start_local_date DATE,
    raw              JSONB NOT NULL,
    first_seen_at    TIMESTAMPTZ NOT NULL,
    last_seen_at     TIMESTAMPTZ NOT NULL,
    last_seen_run_id BIGINT NOT NULL REFERENCES tm_fetch_runs(id),
    PRIMARY KEY (town_id, query_key, tm_id)
);

CREATE INDEX IF NOT EXISTS tm_events_run_idx ON tm_events (last_seen_run_id);

CREATE INDEX IF NOT EXISTS tm_events_town_start_idx ON tm_events (town_id, query_key, start_at);
