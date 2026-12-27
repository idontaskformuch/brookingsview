"""Saves a Chicago /help/ source's pages as the test fixtures the parsers run on: the visible text and the bare tags only (owner 27 Dec 2026).
No link addresses, no other attributes, no scripts, styles, comments or images: a page's job link held a key that the secret check stopped,
and the parsers read nothing but the text. tests/test_help_sources_chicago.py refuses a fixture that was saved any other way.

    python -m scripts.save_help_page <source id>        # through PoliteFetcher; a source in WAITING is not found here
"""
from __future__ import annotations

import re
import sys

from scrapers import help_sources as hs

_BLOCK = re.compile(rb"(?is)<(script|style|noscript|svg)\b[^>]*>.*?</\1>|<!--.*?-->|<![^>]*>")
_TAG = re.compile(rb"(?is)<(/?[a-z][a-z0-9:-]*)[^>]*>")
_CUT = re.compile(rb"<[^>]*\Z")   # a page longer than the fetcher's limit ends inside a tag
_NO_TEXT = re.compile(rb"(?i)</?(?:meta|link|img|source|input|path)>")
_BR = re.compile(rb"(?i)<br\s+[^>/][^>]*>")   # hs.lines breaks the line at a bare <br> only, so one with attributes becomes a space
_ADDRESS = re.compile(rb"(?i)https?://[^\s<]*")


def clean(body: bytes) -> bytes:
    """The page with every tag bare and no address in its text. Raises when it would otherwise not read as the page does (hs.source_text)."""
    page = _CUT.sub(b"", _BLOCK.sub(b" ", body))
    out = _NO_TEXT.sub(b" ", _TAG.sub(rb"<\1>", _BR.sub(b" ", page)))
    out = b"\n".join(ln.strip() for ln in out.splitlines() if ln.strip()) + b"\n"
    if hs.source_text(out) != hs.source_text(page):
        raise ValueError("the cleaned page does not read as the page does")
    return _ADDRESS.sub(b"", out)


def main(argv: list[str]) -> int:
    from scrapers.polite_fetch import PoliteFetcher, source_body
    src = hs.SOURCE_BY_ID[argv[0]]
    fetcher = PoliteFetcher("evidence", src.town_id)
    for url, name in src.fixtures.items():
        path = (hs.FIXTURES / name).resolve()
        path.write_bytes(clean(source_body(fetcher.get(url), url)))
        print(f"{url} -> {path.name}")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
