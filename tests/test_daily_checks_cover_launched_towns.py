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
    for workflow, jobs in (("qa-daily.yml", 2), ("source-staleness-check.yml", 1)):
        found = matrices(workflow)
        assert len(found) == jobs, workflow
        for m in found:
            assert launched_towns() <= m, f"{workflow}: {launched_towns() - m} missing"
