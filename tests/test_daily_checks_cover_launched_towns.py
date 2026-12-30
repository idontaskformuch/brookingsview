"""QA ci.launched-towns-in-daily-checks (23 Dec 2026): Chicago was live for three days without the daily sweep or the source watch."""
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent


def launched_towns() -> set[str]:
    src = (ROOT / "site" / "src" / "lib" / "town-registry.mjs").read_text(encoding="utf-8")
    blocks = re.split(r"\n  (?=[a-z_]+: \{\n)", src)[1:]
    towns = {b.split(":", 1)[0]: b for b in blocks}
    return {t for t, b in towns.items() if not re.search(r"^\s*noindexSite: true", b, re.M)}


def matrices(workflow: str) -> list[set[str]]:
    src = (ROOT / ".github" / "workflows" / workflow).read_text(encoding="utf-8")
    return [set(re.findall(r"[a-z_]+", m)) for m in re.findall(r"^\s*town: \[([^\]]*)\]", src, re.M)]


def test_the_registry_is_read():
    towns = launched_towns()
    assert "chicago_il" in towns and "glasgow" in towns and "greater_manchester" not in towns


def test_every_launched_town_is_in_every_matrix():
    # qa-daily.yml: the sweep is two jobs, Chicago in its own (owner 30 Dec 2026), then index-snapshot
    qa = matrices("qa-daily.yml")
    assert len(qa) == 3
    assert not qa[0] & qa[1]
    staleness = matrices("source-staleness-check.yml")
    assert len(staleness) == 1
    for name, towns in (("qa-daily.yml sweep", qa[0] | qa[1]), ("qa-daily.yml index-snapshot", qa[2]), ("source-staleness-check.yml", staleness[0])):
        assert launched_towns() <= towns, f"{name}: {launched_towns() - towns} missing"
