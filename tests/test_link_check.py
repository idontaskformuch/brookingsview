"""scrapers/link_check.py (owner 26 Dec 2026): a link from OpenStreetMap is shown only when it leads to the place's own page. Addresses and titles are the
real ones of that day's sweep; the bodies hold no more than the case needs. QA data.osm-links."""
import pytest

from scrapers import link_check as lc
from scrapers.polite_fetch import Fetched, Refused


class Fetcher:
    def __init__(self, answers):
        self.answers, self.asked = answers, []

    def get(self, url, timeout_s=0):
        self.asked.append(url)
        got = self.answers[url]
        return Fetched(url, url, 200, got.encode()) if isinstance(got, str) else got

    def robots_text(self, url): return (200, "")
    def robots_error(self, url): return None


def page(title, body=""):
    return f"<html><head><title>{title}</title></head><body>{body}</body></html>"


def verdict(name, url, answers):
    return lc.attempt(url, name, Fetcher(answers)).verdict


@pytest.mark.parametrize("name,url,html,want", [
    ("Dugan's", "http://www.dugansonhalsted.com/", page("SISUSAN88 - The Ultimate #1 Online Gaming Hits", "Dugan's situs"), lc.SPAM),
    ("Lodo's Bar And Grill", "https://www.lodosbarandgrill.com/", page("GAUL4D: Portal Login Toto Slot & Slot Gacor 4D"), lc.SPAM),
    ("Twenty Brew", "https://www.twentybrewbar.com", page("เว็บสล็อต แท้ 100 เปอร์เซ็นต์", "Twenty Brew"), lc.SPAM),
    ("Taqueria Mexicana", "https://taqueriachi.com/", page("Win Rummy", "Taqueria Mexicana"), lc.SPAM),
    ("The Mayan Palace", "https://www.themayanpalacechicago.com/", page("themayanpalacechicago.com", "This domain may be for sale"), lc.SPAM),
    ("The Goddess and Grocer", "https://goddessgrocer.com/", page("Goddess-Inspired Nutrition & Mindful Eating"), lc.NO_NAME),
    ("Rosetta Italian", "https://rosebudrestaurants.com/", page("Rosebud Restaurants - Classic Italian Cuisine"), lc.NO_NAME),
    ("Green Mill Cocktail Lounge", "https://www.greenmilljazz.com/", page("Green Mill"), lc.OK),
    ("Anarkarli", "http://www.anarkaliglasgow.co.uk/", page("Anarkali Indian Restaurant in Glasgow South Side"), lc.OK),
    ("Sun Wah Bar-B-Que", "https://sunwahbbq.com/", page("Home - Sun Wah BBQ"), lc.OK),
    ("Butch McGuire’s", "https://butchmcguires.com/", page("Home", "Welcome to Butch McGuire&#39;s"), lc.OK),
])
def test_the_page_must_be_the_places(name, url, html, want):
    assert verdict(name, url, {url: html}) == want


def test_another_domain_only_with_the_name_on_it():
    def go(name, url, to, html):
        return verdict(name, url, {url: Refused(url, "redirected to another domain (x)", redirected_to=to), to: html})
    assert go("Haymarket Pub & Brewery", "http://haymarketbrewing.com/", "https://www.haymarketbeer.com/", page("Haymarket Brewery", "Haymarket Pub & Brewery")) == lc.OK
    assert go("The Coffee Studio", "https://www.thecoffeestudio.com/", "https://www.drinkpedestrian.com/", page("Pedestrian Coffee")) == lc.MOVED


@pytest.mark.parametrize("got,want", [
    (Refused("u", "answered 403: link only", True), lc.REFUSED), (Refused("u", "robots.txt disallows / for ViewMediaBot"), lc.REFUSED),
    (Fetched("u", "u", 429), lc.REFUSED), (Fetched("u", "u", 404), lc.GONE), (Fetched("u", "u", 503), lc.NO_ANSWER), (Fetched("u", "u", None, error="ConnectTimeout"), lc.NO_ANSWER),
    (Fetched("u", "u", None, error="SSLError (unable to get local issuer certificate)"), lc.REFUSED),
])
def test_refusing_us_is_not_a_dead_page(got, want):
    assert verdict("The Row Tavern", "https://therowtavern.com", {"https://therowtavern.com": got}) == want


def test_no_answer_is_tried_twice():
    url, fetchers = "https://sundachicago.com/", []

    def make():
        fetchers.append(Fetcher({url: Fetched(url, url, None, error="ConnectTimeout") if not fetchers else page("Sunda")}))
        return fetchers[-1]
    assert lc.check_all([(url, "Sunda")], "chicago_il", make)[(url, "Sunda")].verdict == lc.OK and len(fetchers) == 2


def el(i, name, url, **more):
    return {"type": "node", "id": i, "tags": {"name": name, **({"website": url} if url else {})}, **more}


def settle(new, stored, verdicts, seed=None):
    def check(links, town): return {k: lc.Result(*k, verdicts.get(k[0], lc.OK)) for k in links}
    return lc.settle(new, stored, "chicago_il", "2027-01-04", {"removed": {}, "replaced": {}, "passed": {}, **(seed or {})}, check)


def test_the_weekly_read_drops_a_dead_link_keeps_the_row_and_says_so():
    url = "https://www.greenmilljazz.com/"
    old = [el(1, "Green Mill", url, link_checked="2026-12-31")]
    out, removed, problem = settle([el(1, "Green Mill", url)], old, {url: lc.SPAM})
    assert out == [{**el(1, "Green Mill", None), "link_checked": "2027-01-04"}] and len(removed) == 1 and url in removed[0] and problem is None
    again = settle([el(1, "Green Mill", url)], out, {url: lc.SPAM})
    assert again[1] == []  # not shown any more: nothing more to say


def test_a_new_link_must_pass_and_a_known_one_survives_a_refusal():
    url = "https://www.greenmilljazz.com/"
    new = [el(1, "Green Mill", url)]
    assert "website" not in settle(new, [], {url: lc.REFUSED})[0][0]["tags"]
    assert settle(new, [], {url: lc.OK})[0][0]["tags"]["website"] == url
    assert settle(new, [el(1, "Green Mill", url)], {url: lc.REFUSED}, {"passed": {"node/1": url}})[0][0]["tags"]["website"] == url


def test_when_hardly_anything_answers_the_fault_is_ours():
    new = [el(i, f"Place {i}", f"https://p{i}.example/") for i in range(30)]
    old = [{**e, "link_checked": "2026-12-31"} for e in new]
    out, removed, problem = settle(new, old, {f"https://p{i}.example/": lc.NO_ANSWER for i in range(20)})
    assert removed == [] and all("website" in e["tags"] for e in out) and "20 of 30" in problem


def test_the_reviewed_file():
    seed = lc.reviewed()
    assert set(seed["removed"]) == {"node/6239083276", "node/477087276", "node/12093744774"} and seed["replaced"] == {"way/210679228": "https://dublinsbarchicago.com/"}
    assert not set(seed["passed"]) & (set(seed["removed"]) | set(seed["replaced"])) and len(seed["passed"]) > 1200
