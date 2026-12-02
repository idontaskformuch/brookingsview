"""site/src/lib/about-sources.ts mirrors scrapers/runner.py REGISTRY (keys + which parsers are stubs) to decide
which sources run and so must be credited on /about (owner 2026-12-02). This test fails when the mirror drifts."""
import importlib
import re
from pathlib import Path

from scrapers.runner import REGISTRY

TS = Path(__file__).resolve().parents[1] / "site" / "src" / "lib" / "about-sources.ts"


def _ts_list(name: str) -> set[str]:
    m = re.search(rf"export const {name} = \[(.*?)\];", TS.read_text(encoding="utf-8"), re.S)
    assert m, f"{name} not found in about-sources.ts"
    return set(re.findall(r"'([^']+)'", m.group(1)))


def _is_stub(dotted: str) -> bool:
    module_path, cls = dotted.split(":")
    return bool(getattr(getattr(importlib.import_module(module_path), cls), "is_stub", False))


def test_runner_keys_mirror_registry():
    assert _ts_list("RUNNER_KEYS") == set(REGISTRY)


def test_stub_keys_mirror_stub_parsers():
    assert _ts_list("STUB_RUNNER_KEYS") == {k for k, v in REGISTRY.items() if _is_stub(v)}
