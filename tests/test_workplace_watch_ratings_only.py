"""ai_pipeline/workplace_watch_digest.py --ratings-only (owner 2026-12-03 (2), point 5): employer_ratings without a digest.
Real rows (employer_ratings, moreno_valley_ca, read 2026-12-03): skechers (employer_id 2) 2026-11-01 rating 3.5, 2026-12-01
rating 4 with delta 0.5, content_hash 27e536068da8...; the second test changes only the rating (None = no number in the snippets)."""
from datetime import date

from ai_pipeline.workplace_watch_digest import ratings_row


def test_ratings_only_row_has_no_theme_summary_and_keeps_rating_and_delta():
    town, emp, period, rating, note, theme, delta, chash = ratings_row(
        "moreno_valley_ca", 2, date(2026, 12, 1), 4.0, 3.5, "27e536068da8")
    assert (town, emp, period, rating, theme, chash) == ("moreno_valley_ca", 2, date(2026, 12, 1), 4.0, None, "27e536068da8")
    assert delta == 0.5
    assert note == "based on recent Glassdoor/Indeed search results"


def test_ratings_only_row_without_rating_has_no_note_or_delta():
    row = ratings_row("moreno_valley_ca", 2, date(2026, 12, 1), None, 3.5, "27e536068da8")
    assert row[3] is None and row[4] is None and row[6] is None


def test_the_digest_generation_is_gone_and_ratings_only_is_required(monkeypatch):
    """Owner 3 dec (11), point 4: no stories write, no model call; without --ratings-only the script refuses (exit 2)."""
    import sys
    from pathlib import Path
    from ai_pipeline import workplace_watch_digest as wwd
    src = Path(wwd.__file__).read_text(encoding="utf-8")
    assert "INSERT INTO stories" not in src and "safe_create" not in src and "anthropic" not in src
    monkeypatch.setattr(sys, "argv", ["workplace_watch_digest", "--config", "configs/moreno_valley_ca.json"])
    assert wwd.main() == 2


class _Conn:
    """A connection that has no row yet and records what is written."""
    def __init__(self):
        self.sql = []

    def cursor(self):
        return self

    def __enter__(self):
        return self

    def __exit__(self, *_):
        return False

    def execute(self, sql, _params=None):
        self.sql.append(" ".join(sql.split()))

    def fetchone(self):
        return None

    def commit(self):
        self.sql.append("COMMIT")


def test_an_employer_without_a_theme_summary_is_skipped_and_the_run_goes_on(monkeypatch, capsys):
    """Run 53202750420, 1 Jan 2027 21:31Z: a null theme_summary for employer 5 (rating 3) broke the NOT NULL column, the job stopped and
    Moreno Valley was not deployed (issue #44). Owner 2 Jan: skip that employer, the rest goes on."""
    import sys
    from ai_pipeline import workplace_watch_digest as wwd
    conn = _Conn()
    snippet = [{"title": "Glassdoor", "description": "3.0 out of 5 stars"}]
    cfg = {"display_name": "Moreno Valley", "state": "CA"}
    assert wwd.write_ratings_only(conn, "moreno_valley_ca", {"id": 5, "name": "Ross Dress for Less"}, date(2027, 1, 1), snippet, cfg, "93e57f", False, False) is False
    assert not [s for s in conn.sql if s.startswith("INSERT")] and "COMMIT" not in conn.sql

    monkeypatch.setenv("DATABASE_URL", "postgresql://none")
    monkeypatch.setattr(wwd, "db_connect", lambda _url: conn)
    monkeypatch.setattr(wwd, "gather_employers", lambda *_: [{"id": 5, "name": "Ross Dress for Less"}, {"id": 2, "name": "Skechers U.S.A."}])
    monkeypatch.setattr(wwd.search_client, "brave_search", lambda _q: snippet)
    monkeypatch.setattr(sys, "argv", ["x", "--config", "configs/moreno_valley_ca.json", "--ratings-only"])
    assert wwd.main() == 0
    assert "2 of 2 employers (Ross Dress for Less, Skechers U.S.A.)" in capsys.readouterr().out
