"""QA code.no-control-characters (owner 27 Dec 2026): no invisible control character in our source files.

A backspace (byte 8) stood where a regular expression should have had a backslash and a b: the ZIP codes on /help/ were never found, one build
check never removed scripts and styles, and two tests could not fail. An editor shows nothing."""
import subprocess
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
KINDS = ("*.ts", "*.astro", "*.mjs", "*.js", "*.py", "*.sh", "*.json", "*.yml", "*.css", "*.sql")
ALLOWED = {9, 10, 12, 13}  # tab, line feed, form feed, carriage return


def bad_bytes(data: bytes) -> list[int]:
    return sorted({b for b in data if b < 32 and b not in ALLOWED})


def test_the_line_as_it_stood_is_found():
    assert bad_bytes(b"l.match(/" + bytes([8]) + b"60628" + bytes([8]) + b"/g)") == [8]


def test_no_source_file_has_one():
    files = subprocess.run(["git", "ls-files", "-z", *KINDS], cwd=ROOT, capture_output=True, check=True).stdout.decode("utf-8").split("\0")
    bad = {f: bad_bytes((ROOT / f).read_bytes()) for f in files if f and (ROOT / f).is_file()}
    assert {f: b for f, b in bad.items() if b} == {}
