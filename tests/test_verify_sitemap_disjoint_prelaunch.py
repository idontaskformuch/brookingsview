"""verify_sitemap_noindex_disjoint.mjs on a pre-launch site (Chicago C2, 2026-12-17): astro.config.mjs writes no sitemap for a
noindexSite town. A missing sitemap passes only when every built page carries noindex; one indexable page makes it fail."""
import shutil
import subprocess
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[1]
SCRIPT = ROOT / "scripts" / "verify_sitemap_noindex_disjoint.mjs"
NOINDEX = '<html><head><meta name="robots" content="noindex,follow,max-image-preview:large"></head><body></body></html>'
INDEX = '<html><head><meta name="robots" content="index,follow,max-image-preview:large"></head><body></body></html>'


def _run(dist: Path) -> int:
    return subprocess.run(["node", str(SCRIPT), str(dist)], capture_output=True, text=True).returncode


@pytest.mark.skipif(shutil.which("node") is None, reason="node not on PATH")
def test_no_sitemap_all_noindex_passes(tmp_path):
    (tmp_path / "area" / "loop").mkdir(parents=True)
    (tmp_path / "index.html").write_text(NOINDEX, encoding="utf-8")
    (tmp_path / "area" / "loop" / "index.html").write_text(NOINDEX, encoding="utf-8")
    assert _run(tmp_path) == 0


@pytest.mark.skipif(shutil.which("node") is None, reason="node not on PATH")
def test_no_sitemap_with_one_indexable_page_fails(tmp_path):
    (tmp_path / "city-hall").mkdir()
    (tmp_path / "index.html").write_text(NOINDEX, encoding="utf-8")
    (tmp_path / "city-hall" / "index.html").write_text(INDEX, encoding="utf-8")
    assert _run(tmp_path) == 2


@pytest.mark.skipif(shutil.which("node") is None, reason="node not on PATH")
def test_empty_dist_without_sitemap_fails(tmp_path):
    assert _run(tmp_path) == 2
