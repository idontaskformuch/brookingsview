"""QA build.home-games (owner 23 Dec 2026). The fixture is Chicago's /sports/ as built 23 Dec (main element); each failing case is that
page with the one change the test names."""
import re
import subprocess
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
FIX = ROOT / "tests" / "fixtures" / "qa_home_games_2026-12-23"
HTML = (FIX / "sports" / "index.html").read_text(encoding="utf-8")


def run(dist: Path, today: str = "2026-12-23") -> subprocess.CompletedProcess:
    return subprocess.run(["node", str(ROOT / "scripts" / "verify_home_games.mjs"), str(dist), "--tz", "America/Chicago", "--today", today],
                          capture_output=True, text=True, encoding="utf-8")


def changed(tmp_path: Path, old: str, new: str) -> Path:
    assert old in HTML
    (tmp_path / "sports").mkdir(parents=True)
    (tmp_path / "sports" / "index.html").write_text(HTML.replace(old, new), encoding="utf-8")
    return tmp_path


def test_the_built_page_passes():
    r = run(FIX)
    assert r.returncode == 0, r.stderr


def test_a_past_game_fails():
    r = run(FIX, "2026-12-26")
    assert r.returncode == 1 and "a game before 2026-12-26: 2026-12-25" in r.stderr


def test_a_tbd_visitor_fails(tmp_path):
    r = run(changed(tmp_path, "Detroit Lions", "TBD - NFC Championship Game"))
    assert r.returncode == 1 and "a conditional game" in r.stderr


def test_a_row_without_its_ticket_link_fails(tmp_path):
    r = run(changed(tmp_path, ">Tickets</a>", "></a>"))
    assert r.returncode == 1 and "no ticket link" in r.stderr


def test_a_picture_fails(tmp_path):
    r = run(changed(tmp_path, "<h3>Chicago Bears</h3>", '<h3><img src="/logo.png" alt="">Chicago Bears</h3>'))
    assert r.returncode == 1 and "a picture" in r.stderr


def test_another_sports_page_or_none_passes(tmp_path):
    assert run(tmp_path).returncode == 0


def test_verify_dist_runs_it():
    assert '\ncheck home-games node "$here/verify_home_games.mjs" "$dist" --tz "$town_tz"\n' in (ROOT / "scripts" / "verify_dist.sh").read_text(encoding="utf-8")


def test_the_town_photo_needs_its_credit(tmp_path):
    fig = ('<figure class="hg-photo"><img src="/assets/images/categories/chicago_il-sports-01.jpg" alt="x">'
           '<figcaption data-photo-credit><a href="https://commons.wikimedia.org/wiki/x" rel="noopener nofollow">Photo by Chris Rycroft</a></figcaption></figure>')
    assert run(changed(tmp_path, "<h3>Chicago Bears</h3>", fig + "<h3>Chicago Bears</h3>")).returncode == 0
    bare = fig.split("<figcaption")[0] + "</figure>"
    (tmp_path / "sports" / "index.html").write_text(HTML.replace("<h3>Chicago Bears</h3>", bare + "<h3>Chicago Bears</h3>"), encoding="utf-8")
    assert run(tmp_path).returncode == 1


def test_a_game_before_its_sale_has_no_link_and_no_time(tmp_path):
    """Moreno Valley (owner 27 Dec 2026). Changed: the first row marked as not on sale yet, first with and then without its time and link."""
    row = re.search(r'<li class="hg-row" data-home-game="[^"]*">.*?</li>', HTML, re.S).group(0)
    marked = row.replace('"><span', '" data-sale-later><span', 1)
    r = run(changed(tmp_path / "a", row, marked))
    assert r.returncode == 1 and "before the sale has opened" in r.stderr
    bare = re.sub(r"</time>[^<]+", "</time>", re.sub(r"<a .*?</a>", "<span></span>", marked, flags=re.S))
    assert run(changed(tmp_path / "b", row, bare)).returncode == 0


def test_a_word_about_the_mlb_api_fails(tmp_path):
    r = run(changed(tmp_path, "<h3>Chicago Bears</h3>", '<p>Source: MLB Stats API, refreshed regularly.</p><h3>Chicago Bears</h3>'))
    assert r.returncode == 1 and "MLB" in r.stderr
