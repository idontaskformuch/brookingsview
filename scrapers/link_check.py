"""Does a place's website from OpenStreetMap still belong to the place? (owner 26 Dec 2026)

Born from dugansonhalsted.com, linked on Chicago's /open-late/: the bar's old domain had become a gambling page. A link is shown only when its page
  - answers (two attempts; 404/410 and 5xx are no page),
  - stays on its domain, or lands on one where the place's name stands,
  - has the place's name in its title or text,
  - is no gambling or parked page (a bought domain often keeps the old name).
A page that only refuses our fetcher (403, a challenge, 429, robots.txt) says nothing about the link: REFUSED, and the caller keeps a link that was
already shown and never adds a new one. Everything goes through PoliteFetcher; no page text is stored or sent anywhere, only the verdict and the title.
"""
from __future__ import annotations

import html
import json
import re
import threading
import unicodedata
from collections import defaultdict
from concurrent.futures import ThreadPoolExecutor
from dataclasses import asdict, dataclass
from difflib import SequenceMatcher
from pathlib import Path
from urllib.parse import urlparse

from scrapers.polite_fetch import Fetched, FileLedger, PoliteFetcher, Refused, registrable

OK, REFUSED, NO_ANSWER, GONE, MOVED, NO_NAME, SPAM = "ok", "refused", "no answer", "gone", "another domain", "no name", "not the place's page"
REVIEWED_FILE = Path(__file__).resolve().parent.parent / "site" / "src" / "config" / "osm-links.json"
MAX_SILENT_SHARE = 0.3
WORKERS = 24
TIMEOUT_S = 20
GENERIC = set("the and of a at in on by bar pub cafe coffee restaurant grill grille kitchen house club lounge tavern inn room co company shop bistro "
              "nightclub diner eatery food foods pizza pizzeria chicago glasgow broomfield brookings place cocktail sandwich sandwiches roasters restaurante "
              "bakery bakeshop cuisine italian mexican indian thai chinese asian persian mediterranean vietnamese japanese sushi ramen noodles bbq "
              "west end city centre".split())
BROWSER_FINE = "unable to get local issuer certificate"  # an incomplete chain: browsers fetch the missing part, we do not
_SPAM = re.compile(r"slot\s?gacor|situs|togel|\bjudi\b|bandar|sportsbook|online casino|casino online|best casinos?|betting sites?|no deposit bonus|free spins|"
                   r"slot online|online slots|crypto casino|สล็อต|คาสิโน|บาคาร่า|казино|娱乐城|博彩|开云", re.I)
_SPAM_TITLE = re.compile(r"\b(?:casino|slots?|rummy|poker|jackpot|betting)\b", re.I)  # in the title, unless it is in the place's name
_PARKED = re.compile(r"domain (?:name )?(?:is |may be )?(?:for sale|available for purchase|parked|expired)|buy this domain|this domain has expired|"
                     r"hugedomains|sedoparking|domain has been registered", re.I)


@dataclass
class Result:
    url: str
    name: str
    verdict: str
    detail: str = ""
    title: str = ""


def norm(s: str) -> str:
    s = unicodedata.normalize("NFKD", html.unescape(s)).encode("ascii", "ignore").decode() if s else ""
    return re.sub(r"[^a-z0-9]+", " ", s.lower().replace("&", " and ").replace("'", "").replace("`", "")).strip()


def _plain(s: str) -> str:
    """norm(), with the typographic apostrophes the ascii step would otherwise turn into nothing in one text and a space in another."""
    return norm(re.sub(r"[‘’ʼ´]", "'", html.unescape(s))).replace("barbecue", "bbq").replace("barbeque", "bbq").replace("bar b que", "bbq").replace("bar b q", "bbq")


def page_words(body: str) -> tuple[str, str]:
    """(title, title + visible text + the page's own descriptions), normalised by the caller."""
    title = " ".join(re.findall(r"<title[^>]*>(.*?)</title>", body, re.S | re.I)[:1])
    metas = " ".join(re.findall(r"""<meta\b[^>]*?\bcontent=["']([^"']*)["']""", body, re.I))
    alts = " ".join(re.findall(r"""\b(?:alt|aria-label|title)=["']([^"']*)["']""", body, re.I))
    ld = " ".join(re.findall(r"<script[^>]*ld\+json[^>]*>(.*?)</script>", body, re.S | re.I))
    text = re.sub(r"<(script|style|noscript)\b.*?</\1>", " ", body, flags=re.S | re.I)
    return title.strip(), " ".join((title, metas, alts, ld, re.sub(r"<[^>]+>", " ", text)))


def has_name(name: str, text: str) -> bool:
    """The whole name (spaces aside), or every word of it that is not generic. "A - B" and "A (B)" also pass on A alone."""
    page = _plain(text)
    glued, words = page.replace(" ", ""), set(page.split())
    words |= {w[:-1] for w in words if w.endswith("s")}
    for part in dict.fromkeys((name, re.split(r"\s+[-–|@]\s+|\s*\(", name)[0])):
        n = _plain(part)
        core = [w for w in n.split() if w not in GENERIC]
        if n and len(n) > 2 and (n.replace(" ", "") in glued or n.replace(" and ", " ").replace(" ", "") in glued.replace("and", "")):
            return True
        if core and any(len(w) > 2 for w in core) and all(w in words or w.rstrip("s") in words for w in core):
            return True
    return False


def title_has(name: str, title: str) -> bool:
    """The page's title has the place's name in another form: its first two own words ("Green Mill" for Green Mill Cocktail Lounge), or every own word
    but for a letter ("Anarkali" for Anarkarli)."""
    core, words = [w for w in _plain(name).split() if w not in GENERIC and len(w) > 2], _plain(title).split()
    if len(core) > 1 and "".join(core[:2]) in "".join(words):
        return True
    return bool(core) and all(w in words or (len(w) > 5 and any(SequenceMatcher(None, w, t).ratio() >= 0.85 for t in words)) for w in core)


def judge(url: str, name: str, got: Fetched, moved: bool) -> Result:
    title, text = page_words(got.text)
    title = re.sub(r"\s+", " ", html.unescape(title))[:120]
    bad = _SPAM.search(text) or _PARKED.search(text) or (_SPAM_TITLE.search(title) if not _SPAM_TITLE.search(name) else None)
    if bad:
        return Result(url, name, SPAM, bad.group(0), title)
    if has_name(name, text) or title_has(name, title):
        return Result(url, name, OK, got.final_url if moved else "", title)
    return Result(url, name, MOVED if moved else NO_NAME, got.final_url, title)


def _silent(url: str, name: str, why: str) -> Result:
    return Result(url, name, REFUSED if BROWSER_FINE in why else NO_ANSWER, why)


def attempt(url: str, name: str, fetcher: PoliteFetcher) -> Result:
    got, moved = fetcher.get(url, timeout_s=TIMEOUT_S), False
    if isinstance(got, Refused) and got.redirected_to:
        moved, target = True, got.redirected_to
        got = fetcher.get(target, timeout_s=TIMEOUT_S)
        if isinstance(got, Refused) and got.redirected_to:
            return Result(url, name, MOVED, got.redirected_to)
    if isinstance(got, Refused):
        if not got.link_only and got.reason.startswith("robots") and fetcher.robots_text(got.url)[0] is None:
            return _silent(url, name, fetcher.robots_error(got.url) or "no answer")
        return Result(url, name, REFUSED, got.reason)
    if got.status is None or got.status >= 500:
        return _silent(url, name, got.error or str(got.status))
    if got.status in (404, 410):
        return Result(url, name, GONE, str(got.status))
    if got.status != 200:
        return Result(url, name, REFUSED, f"answered {got.status}")
    return judge(url, name, got, moved)


class SharedLedger(FileLedger):
    """One fetch log for many threads, read from disk once."""
    def __init__(self):
        super().__init__()
        self._lock, self._rows = threading.Lock(), super().entries()

    def append(self, entry: dict) -> None:
        with self._lock:
            super().append(entry)
            self._rows.append(entry)

    def entries(self) -> list[dict]:
        with self._lock:
            return [e for e in self._rows if str(e.get("status")) in ("403", "challenge")]


def absolute(url: str) -> str:
    return url if re.match(r"https?://", url, re.I) else f"https://{url}"


def check_all(links: list[tuple[str, str]], town_id: str, make=None) -> dict[tuple[str, str], Result]:
    """(url, name) -> verdict. One thread per domain, so PoliteFetcher's gap between two requests to a domain holds. A failure to answer is tried
    once more after everything else."""
    ledger = None if make else SharedLedger()
    make = make or (lambda: PoliteFetcher("source", town_id, ledger=ledger, cache_dir=None))

    def run(items: list[tuple[str, str]]) -> dict[tuple[str, str], Result]:
        by_domain: dict[str, list] = defaultdict(list)
        for url, name in items:
            by_domain[registrable(urlparse(absolute(url)).netloc)].append((url, name))

        def one(group):
            fetcher, out = make(), {}
            for url, name in group:
                try:
                    r = attempt(absolute(url), name, fetcher)
                except Exception as exc:  # noqa: BLE001 -- a malformed address or page is no answer, never a crash of the weekly read
                    r = Result(url, name, NO_ANSWER, type(exc).__name__)
                r.url = url
                out[(url, name)] = r
            return out

        done: dict[tuple[str, str], Result] = {}
        with ThreadPoolExecutor(WORKERS) as pool:
            for part in pool.map(one, by_domain.values()):
                done.update(part)
        return done

    first = run(list(dict.fromkeys(links)))
    again = [k for k, r in first.items() if r.verdict in (NO_ANSWER, GONE)]
    return {**first, **(run(again) if again else {})}


def website(el: dict) -> str | None:
    return el["tags"].get("website") or el["tags"].get("contact:website")


def osm_id(el: dict) -> str:
    return f"{el['type']}/{el['id']}"


def reviewed() -> dict:
    """The links that passed the first check (26 Dec 2026) and the owner's own: site/src/config/osm-links.json, read by the site too."""
    return json.loads(REVIEWED_FILE.read_text(encoding="utf-8"))


def shown_links(stored: list[dict] | None, seed: dict) -> dict[str, str]:
    """osm id -> the link the site shows now, by the site's own rule (site/src/lib/osm-links.ts)."""
    out = {}
    for el in stored or []:
        url, key = website(el), osm_id(el)
        if url and key not in seed["removed"] and key not in seed["replaced"] and (el.get("link_checked") or seed["passed"].get(key) == url):
            out[key] = url
    return out


def settle(elements: list[dict], stored: list[dict] | None, town_id: str, today: str, seed: dict | None = None, check=check_all) -> tuple[list[dict], list[str], str | None]:
    """The new elements with only links that may be shown, each marked `link_checked`; one line per link that was shown and is now gone; and a
    problem when so many known links did not answer that the fault is ours (then those stay as they were)."""
    seed = seed or reviewed()
    before = shown_links(stored, seed)
    by_hand = {**seed["removed"], **seed["replaced"]}
    results = check([(website(el), el["tags"]["name"]) for el in elements if website(el) and osm_id(el) not in by_hand], town_id)
    known = [results[(website(el), el["tags"]["name"])] for el in elements if website(el) and before.get(osm_id(el)) == website(el)]
    silent = sum(r.verdict == NO_ANSWER for r in known)
    ours = len(known) >= 20 and silent > MAX_SILENT_SHARE * len(known)
    out, removed = [], []
    for el in elements:
        url, key = website(el), osm_id(el)
        r = results.get((url, el["tags"]["name"])) if url else None
        was = before.get(key)
        keep = r is not None and (r.verdict == OK or (was == url and (r.verdict == REFUSED or (ours and r.verdict == NO_ANSWER))))
        tags = el["tags"] if keep else {k: v for k, v in el["tags"].items() if k not in ("website", "contact:website")}
        out.append({**el, "tags": tags, "link_checked": today})
        if was and r is not None and not keep:
            removed.append(f"{r.name}: {url} ({r.verdict}{': ' + r.detail if r.detail else ''})")
    return out, removed, f"{silent} of {len(known)} known links did not answer: kept as they were" if ours else None


def as_rows(results: dict[tuple[str, str], Result]) -> list[dict]:
    return [asdict(r) for r in sorted(results.values(), key=lambda r: (r.verdict, r.name))]
