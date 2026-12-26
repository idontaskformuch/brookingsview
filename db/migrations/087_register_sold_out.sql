-- "Sold out" on a row of the venue register, only when the venue's own calendar says so (owner 26 Dec 2026: "Ja, kör ALTER TABLE").
-- Written by scripts/refresh_club_calendars.py (Chicago's clubs). Additive only.
ALTER TABLE evening_register_entries ADD COLUMN IF NOT EXISTS sold_out BOOLEAN NOT NULL DEFAULT false;
