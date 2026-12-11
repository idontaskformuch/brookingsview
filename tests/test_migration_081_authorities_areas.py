"""Migration 081 (multi-authority A3, owner 2026-12-11): authorities + areas tables and nullable authority_id/area_id columns.
It must pass apply_migration's additive check as written (CLAUDE.md rule 16: never run it another way), add only nullable
columns (every existing row stays town-wide), and insert no rows."""
from __future__ import annotations

from pathlib import Path

from scripts import apply_migration

ROOT = Path(__file__).resolve().parent.parent
SQL = (ROOT / "db" / "migrations" / "081_authorities_areas.sql").read_text(encoding="utf-8")


def test_passes_the_additive_guard():
    assert apply_migration.check_additive(SQL, {}) == []


def test_creates_both_tables_and_both_indexes():
    stmts = [s.lower() for s in apply_migration.statements(SQL)]
    assert sum(s.startswith("create table if not exists authorities") for s in stmts) == 1
    assert sum(s.startswith("create table if not exists areas") for s in stmts) == 1
    assert sum(s.startswith("create index if not exists") for s in stmts) == 2


def test_every_new_column_is_nullable_with_no_default():
    adds = [s for s in apply_migration.statements(SQL) if s.lower().startswith("alter table")]
    assert {(s.split()[2], s.split()[8]) for s in adds} == {
        ("meetings", "authority_id"), ("school_alerts", "authority_id"), ("scrape_runs", "authority_id"),
        ("source_snapshots", "authority_id"), ("events", "area_id"), ("stories", "area_id"), ("places", "area_id"),
    }
    for s in adds:
        assert "not null" not in s.lower() and "default" not in s.lower(), s


def test_no_table_that_does_not_exist_live():
    # 'facilities' (007) is not a live table (read 2026-12-11); facilities are rows in places.
    assert "facilities" not in " ".join(apply_migration.statements(SQL)).lower()
