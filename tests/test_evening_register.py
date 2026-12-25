"""scrapers/evening_register.py: robots rule, identity check, extraction validation, one-venue flow (no network, no model)."""
import json
import re
from datetime import date, datetime, timedelta, timezone

import pytest

from scrapers import evening_register as er
from scripts import refresh_evening_register as refresh

TODAY = date(2026, 11, 2)
URL = "https://venue.example/whats-on"


# --- robots ---------------------------------------------------------------------------------------------------------------

@pytest.mark.parametrize("status,text,ok,llm_excluded", [
    (404, None, True, False),
    (200, "User-agent: *\nDisallow: /admin\n", True, False),
    (200, "", True, False),
    (200, "User-agent: *\nDisallow: /\n", False, False),
    # One robots mode (owner 2026-11-18): an AI crawler's own Disallow of the path no longer stops the fetch; it marks the URL
    # llm_excluded, and
    # check_venue never sends such a page to the model (test_flow_llm_excluded_page_never_reaches_the_model).
    (200, "User-agent: GPTBot\nDisallow: /\n\nUser-agent: *\nDisallow:\n", True, True),
    (200, "User-agent: *\nDisallow:\n\nUser-agent: anthropic-ai\nDisallow: /\n", True, True),
    (200, "User-agent: ClaudeBot\nAllow: /\n", True, False),  # named but not disallowed: not llm_excluded (owner 2026-11-18)
    (200, "User-agent: Google-Extended\nDisallow: /\n", True, True),
    (200, "User-agent: ViewMediaBot\nDisallow: /\n", False, False),
    (200, "User-agent: *\nDisallow: /whats-on\n", False, False),
    (200, "User-agent: Googlebot\nDisallow: /\n\nUser-agent: *\nDisallow: /private\n", True, False),
    (403, "forbidden", False, False),
    (500, "", False, False),
    (None, None, False, False),
])
def test_robots_verdict(status, text, ok, llm_excluded):
    v = er.robots_verdict(status, text, URL)
    assert v.ok is ok
    assert v.llm_excluded is llm_excluded


def test_star_group_disallow_all_only_counts_for_star():
    assert er.robots_verdict(200, "User-agent: Googlebot\nDisallow: /\n", URL).ok


# --- identity -------------------------------------------------------------------------------------------------------------

def page(title, body="", h1=""):
    return f"<html><head><title>{title}</title></head><body><h1>{h1}</h1>{body}</body></html>"


def test_identity_ok_via_title_or_heading_and_aliases():
    assert er.identity_check("The Stand Comedy Club", page("What's On | The Stand Comedy Club")).ok
    assert er.identity_check("Òran Mór", page("Home", h1="Oran Mor Glasgow"), aliases=("Oran Mor",)).ok
    assert er.identity_check("St Luke's", page("Saint Luke's Music & Arts Venue"), aliases=("Saint Luke's",)).ok


def test_identity_fails_when_name_missing():
    v = er.identity_check("Arvada Center", page("Home", h1="Find Your Center"))
    assert not v.ok and "not found" in v.reason


@pytest.mark.parametrize("html", [
    page("The Stand Comedy Club - Best online casino bonus"),
    page("The Stand Comedy Club", h1="Sportsbook and betting odds"),
    page("The Stand Comedy Club", body="<p>casino</p><p>casino</p><p>Online casino</p>"),
    page("The Stand Comedy Club - this domain may be for sale"),
])
def test_identity_fails_on_hijack_markers(html):
    assert not er.identity_check("The Stand Comedy Club", html).ok


def test_identity_parked_domain_page_fails():
    assert not er.identity_check("Nighthawk Brewery", page("nighthawkbrewery.com is for sale | HugeDomains")).ok


# --- validation -----------------------------------------------------------------------------------------------------------

PAGE = """Comedy Night every Tuesday at 8pm. Free entry. 18+
The Big Quiz Thursdays 7.30pm £2 per team
Nov 14 Idlewild live, doors 19:00 £25
Barbie screening 6:30pm and 8:45pm on 5 November. All ages
Matinee Sunday 2pm family fun"""


def reply(*entries):
    return json.dumps({"entries": list(entries)})


def entry(**kw):
    base = {"kind": "recurring", "title": "Comedy Night", "weekdays": ["tue"], "date": None, "times": ["20:00"],
            "quote": "Comedy Night every Tuesday at 8pm. Free entry. 18+"}
    base.update(kw)
    return base


def test_valid_recurring_rule_with_price_and_age_from_the_quote():
    kept, rejected = er.validate_extraction(reply(entry()), PAGE, TODAY)
    assert not rejected
    r = kept[0]
    assert (r.kind, r.title, r.weekdays, r.times, r.price, r.age) == ("recurring", "Comedy Night", [2], ["20:00"], "Free", "18+")


def test_price_amount_and_dot_time_and_pound():
    e = entry(title="The Big Quiz", weekdays=["thu"], times=["19:30"], quote="The Big Quiz Thursdays 7.30pm £2 per team")
    kept, rej = er.validate_extraction(reply(e), PAGE, TODAY)
    assert not rej and kept[0].price == "£2" and kept[0].age is None


def test_dated_with_several_times_for_one_film():
    e = {"kind": "dated", "title": "Barbie", "weekdays": [], "date": "2026-11-05", "times": ["20:45", "18:30"],
         "quote": "Barbie screening 6:30pm and 8:45pm on 5 November. All ages"}
    kept, rej = er.validate_extraction(reply(e), PAGE, TODAY)
    assert not rej and kept[0].times == ["18:30", "20:45"] and kept[0].age == "All ages" and kept[0].on_date == date(2026, 11, 5)


def test_dated_month_day_format():
    e = {"kind": "dated", "title": "Idlewild", "weekdays": [], "date": "2026-11-14", "times": ["19:00"], "quote": "Nov 14 Idlewild live, doors 19:00 £25"}
    kept, rej = er.validate_extraction(reply(e), PAGE, TODAY)
    assert not rej and kept[0].price == "£25"


@pytest.mark.parametrize("change,why", [
    ({"quote": "Comedy Night every Tuesday at 9pm"}, "quote is not found"),
    ({"times": ["21:00"]}, "no listed time appears"),
    ({"times": ["14:00"], "quote": "Matinee Sunday 2pm family fun", "weekdays": ["sun"]}, "before 17:00"),
    ({"title": "Comedy Night with a very long invented title that is nine words or more"}, "title"),
    ({"title": "Magic Show"}, "words that are not on the page"),
    ({"weekdays": ["fri"]}, "weekday is not in the quote"),
    ({"weekdays": []}, "needs weekdays"),
    ({"kind": "weekly"}, "kind"),
    ({"times": ["8pm"]}, "HH:MM"),
    ({"title": "Visit https://x.example"}, "title"),
])
def test_rejections(change, why):
    kept, rejected = er.validate_extraction(reply(entry(**change)), PAGE, TODAY)
    assert not kept and why in rejected[0].why


def test_dated_outside_window_or_date_not_in_quote_rejected():
    far = {"kind": "dated", "title": "Idlewild", "weekdays": [], "date": "2027-03-01", "times": ["19:00"], "quote": "Nov 14 Idlewild live, doors 19:00 £25"}
    past = dict(far, date="2026-10-01")
    wrong = dict(far, date="2026-11-20")
    for e in (far, past, wrong):
        kept, rej = er.validate_extraction(reply(e), PAGE, TODAY)
        assert not kept and rej


def test_duplicates_collapse_and_bad_json_is_rejected_not_raised():
    kept, _ = er.validate_extraction(reply(entry(), entry()), PAGE, TODAY)
    assert len(kept) == 1
    kept, rej = er.validate_extraction("sorry, I cannot", PAGE, TODAY)
    assert not kept and rej
    kept, _ = er.validate_extraction("```json\n" + reply(entry()) + "\n```", PAGE, TODAY)
    assert len(kept) == 1


# --- one venue ------------------------------------------------------------------------------------------------------------

class FakeSession:
    """Answers by URL: {url: (status, body, final_url)}; anything else is 'no answer'."""
    def __init__(self, routes):
        self.routes, self.calls = routes, []

    def get(self, url, headers, timeout, allow_redirects, stream):
        self.calls.append(url)
        if url not in self.routes:
            raise ConnectionError("no route")
        status, body, final = self.routes[url]
        final = final or url

        class R:
            status_code = status
            encoding, content, raw = "utf-8", body.encode(), None
            pass
        R.url = final
        return R()


def fx(session):
    """The venue check's fetcher: no log file, no saved copies, no waiting."""
    from scrapers.polite_fetch import MemoryLedger, PoliteFetcher
    return PoliteFetcher("register", "glasgow", session=session, ledger=MemoryLedger(), cache_dir=None, sleep=lambda s: None)


VENUE = {"venue_id": "stand", "name": "The Stand", "url": URL, "default_group": "Comedy & shows"}
LONG = "<p>" + ("Welcome to the venue. " * 20) + "</p>" + "<p>" + PAGE.replace("\n", "</p><p>") + "</p>"


def run(routes, raw_reply=None):
    calls = []

    def extract(system, text):
        calls.append(text)
        return raw_reply if raw_reply is not None else reply(entry())

    res = er.check_venue(VENUE, fx(FakeSession(routes)), extract, TODAY)
    return res, calls


def test_flow_ok_extracts_and_keeps_rules():
    res, calls = run({"https://venue.example/robots.txt": (404, "", None), URL: (200, page("The Stand Comedy Club", LONG), None)})
    assert res.status == "ok" and len(res.rules) == 1 and calls


def test_flow_malformed_reply_is_asked_for_once_more_without_a_second_fetch():
    """Oran Mor 2026-11-23: the model's reply was a cut-off ```json object (entry "Ivo Graham: Orange Crush", 2026-11-26), the venue got 0 rules
    and fell out of the register; the same page read fine on the next call. One more model call on the same text, never a second page fetch."""
    broken = '```json\n{\n  "entries": [\n    {\n      "kind": "dated",\n      "title": "Ivo Graham: Orange Crush",\n      "weekdays": [],\n      "date": "2026-11-26"'
    replies = [broken, reply(entry())]
    calls = []

    def extract(system, text):
        calls.append(text)
        return replies[len(calls) - 1]

    sess = FakeSession({"https://venue.example/robots.txt": (404, "", None), URL: (200, page("The Stand Comedy Club", LONG), None)})
    res = er.check_venue(VENUE, fx(sess), extract, TODAY)
    assert res.status == "ok" and len(res.rules) == 1 and not res.rejected
    assert len(calls) == 2 and calls[0] == calls[1]


def test_flow_malformed_reply_twice_is_rejected_after_exactly_two_calls():
    calls = []

    def extract(system, text):
        calls.append(text)
        return "```json\n{ not json"

    sess = FakeSession({"https://venue.example/robots.txt": (404, "", None), URL: (200, page("The Stand Comedy Club", LONG), None)})
    res = er.check_venue(VENUE, fx(sess), extract, TODAY)
    assert not res.rules and [r.why for r in res.rejected] == [er.NOT_JSON] and len(calls) == 2


def test_flow_llm_excluded_page_never_reaches_the_model():
    """robots.txt names an AI crawler (and lets us in): the page may be fetched, but its text never goes to the model."""
    sess = FakeSession({"https://venue.example/robots.txt": (200, "User-agent: GPTBot\nDisallow: /", None),
                        URL: (200, page("The Stand Comedy Club", LONG), None)})
    res = er.check_venue(VENUE, fx(sess), lambda s, t: pytest.fail("model must not run"), TODAY)
    assert res.status == "skipped" and res.reason == er.LLM_EXCLUDED_REASON and not res.rules


def test_flow_identity_failure_flags_and_never_calls_the_model():
    routes = {"https://venue.example/robots.txt": (404, "", None), URL: (200, page("Best Online Casino", LONG), None)}
    res, calls = run(routes)
    assert res.status == "flagged" and not calls and not res.rules


def test_flow_redirect_to_other_domain_is_flagged():
    routes = {"https://venue.example/robots.txt": (404, "", None), URL: (200, page("The Stand", LONG), "https://www.hugedomains.com/x")}
    res, calls = run(routes)
    assert res.status == "flagged" and "another domain" in res.reason and not calls


def test_flow_www_redirect_is_fine_and_script_rendered_page_extracts_nothing():
    routes = {"https://venue.example/robots.txt": (404, "", None), URL: (200, page("The Stand", "<p>Loading</p>"), "https://www.venue.example/whats-on")}
    res, calls = run(routes)
    assert res.status == "ok" and not res.rules and not calls


def test_a_second_dry_run_the_same_day_reads_the_saved_copy(tmp_path):
    # 2026-11-13: every dry run refetched (the 7-day/24 h guards were read only with --apply); now polite_fetch's day limit holds
    from scrapers.polite_fetch import MemoryLedger, PoliteFetcher
    routes = {"https://venue.example/robots.txt": (404, "", None), URL: (200, page("The Stand Comedy Club", LONG), None)}
    ledger, sessions = MemoryLedger(), [FakeSession(routes), FakeSession(routes)]
    for sess in sessions:
        f = PoliteFetcher("dryrun", "glasgow", session=sess, ledger=ledger, cache_dir=tmp_path, sleep=lambda s: None)
        assert er.check_venue(VENUE, f, lambda s, t: reply(entry()), TODAY).status == "ok"
    assert URL in sessions[0].calls and URL not in sessions[1].calls


def test_flow_unreachable_or_error_page_is_skipped():
    assert run({})[0].status == "skipped"
    assert run({"https://venue.example/robots.txt": (404, "", None), URL: (429, "", None)})[0].status == "skipped"


# --- refresh script -------------------------------------------------------------------------------------------------------

def test_due_guard():
    now = datetime(2026, 11, 9, 11, tzinfo=timezone.utc)
    assert refresh.due(None, now)
    assert refresh.due(datetime(2026, 11, 2, tzinfo=timezone.utc), now)
    assert refresh.due(datetime(2026, 11, 8, tzinfo=timezone.utc), now, force=True)
    assert not refresh.due(now - timedelta(hours=19, minutes=59), now)  # a double run the same day
    assert not refresh.due(now - timedelta(hours=1), now)


def test_a_venue_checked_four_days_ago_is_not_skipped():
    # 2026-11-02 regression: checked Thu 10-29, the Monday tick 4 days later skipped every venue and the dated rules lapsed
    assert refresh.MIN_HOURS_BETWEEN_RUNS == 20
    assert refresh.due(datetime(2026, 10, 29, 11, tzinfo=timezone.utc), datetime(2026, 11, 2, 11, tzinfo=timezone.utc))
    assert refresh.due(datetime(2026, 11, 2, 11, tzinfo=timezone.utc), datetime(2026, 11, 9, 11, tzinfo=timezone.utc))
    assert refresh.due(datetime(2026, 11, 2, 11, 3, tzinfo=timezone.utc), datetime(2026, 11, 3, 7, 3, tzinfo=timezone.utc))  # exactly 20 h


def test_configs_register_is_well_formed():
    towns = {t["town_id"]: t for t in refresh.towns_with_register()}
    assert set(towns) == {"glasgow", "broomfield_co"}
    for t in towns.values():
        ids = [v["venue_id"] for v in t["venues"]]
        assert len(ids) == len(set(ids))
        for v in t["venues"]:
            assert v["url"].startswith("https://") and v["default_group"] in er.GROUPS


def test_time_in_quote_formats():
    assert er._time_in_quote("12th November 2026 @ 08:00 PM", "20:00")
    assert er._time_in_quote("Thu 29 Oct 22:00", "22:00")
    assert er._time_in_quote("doors 7pm", "19:00")
    assert er._time_in_quote("Tuesdays 7.30pm", "19:30")
    assert not er._time_in_quote("12th November 2026", "20:00")
    assert not er._time_in_quote("doors 7pm", "17:00")


def test_json_with_fence_and_trailing_remark_is_still_read():
    raw = "```json\n" + reply(entry()) + "\n```\n\nThe page lists one night."
    kept, rej = er.validate_extraction(raw, PAGE, TODAY)
    assert len(kept) == 1 and not rej


# --- owner 2026-10-29: og:site_name / header identity, detail pages ----------------------------------------------------------

def test_identity_accepts_og_site_name_and_header():
    og = '<html><head><title>Event Calendar</title><meta property="og:site_name" content="Arvada Center"></head><body></body></html>'
    assert er.identity_check("Arvada Center", og).ok
    hdr = "<html><head><title>Home</title></head><body><header><a>Arvada Center for the Arts</a></header></body></html>"
    assert er.identity_check("Arvada Center", hdr).ok
    assert not er.identity_check("Arvada Center", "<html><head><title>Home</title></head><body><p>Arvada Center</p></body></html>").ok


def test_hijack_marker_in_og_site_name_still_fails():
    og = '<html><head><title>The Stand</title><meta property="og:site_name" content="Casino Royale"></head></html>'
    assert not er.identity_check("The Stand", og).ok


LIST_PAGE = ("<html><head><title>What's On | The Stand</title></head><body><h1>The Stand</h1>" + "<p>" + "Welcome to the venue. " * 20 + "</p>"
             '<ul><li><a href="/event/idlewild">Idlewild</a> Nov 14</li><li><a href="https://other.example/x">Idlewild elsewhere</a></li></ul></body></html>')
DETAIL = ("<html><head><title>Idlewild | The Stand</title></head><body><h1>Idlewild</h1><p>" + "Details about the night. " * 10 +
          "</p><p>Nov 14 Idlewild live, doors 19:00 £25</p></body></html>")


def detail_routes(extra=None):
    r = {"https://venue.example/robots.txt": (404, "", None), URL: (200, LIST_PAGE, None), "https://venue.example/event/idlewild": (200, DETAIL, None)}
    r.update(extra or {})
    return r


def detail_extract(system, text):
    if "doors 19:00" in text:
        return reply({"kind": "dated", "title": "Idlewild", "weekdays": [], "date": "2026-11-14", "times": ["19:00"], "quote": "Nov 14 Idlewild live, doors 19:00 £25"})
    return reply({"kind": "dated", "title": "Idlewild", "weekdays": [], "date": "2026-11-14", "times": [], "quote": "Idlewild Nov 14"})


def test_detail_page_read_only_for_entries_without_time_and_same_domain():
    sess = FakeSession(detail_routes())
    res = er.check_venue(VENUE, fx(sess), detail_extract, TODAY)
    assert [r.title for r in res.rules] == ["Idlewild"] and res.rules[0].times == ["19:00"] and res.rules[0].price == "£25"
    assert res.rules[0].source_url == "https://venue.example/event/idlewild"
    assert res.detail_urls == ["https://venue.example/event/idlewild"]
    assert "https://other.example/x" not in sess.calls


def test_detail_page_skipped_when_fetched_today_or_blocked_by_robots_or_identity():
    res = er.check_venue(VENUE, fx(FakeSession(detail_routes())), detail_extract, TODAY, detail_allowed=lambda u: False)
    assert not res.rules and not res.detail_urls and any("24 h" in n for n in res.notes)
    robots = detail_routes({"https://venue.example/robots.txt": (200, "User-agent: *\nDisallow: /event/\n", None)})
    res = er.check_venue(VENUE, fx(FakeSession(robots)), detail_extract, TODAY)
    assert not res.rules and any("robots" in n for n in res.notes)
    hijacked = detail_routes({"https://venue.example/event/idlewild": (200, DETAIL.replace("The Stand", "Best Online Casino"), None)})
    res = er.check_venue(VENUE, fx(FakeSession(hijacked)), detail_extract, TODAY)
    assert not res.rules and any("identity" in n for n in res.notes)


def test_detail_pages_capped_at_ten():
    links = "".join(f'<a href="/event/e{i}">Event number {i} show</a>' for i in range(15))
    page_html = LIST_PAGE.replace("</body>", links + "</body>")
    rejected = [er.Rejected({"title": f"Event number {i} show", "times": []}, "times must be HH:MM") for i in range(15)]
    p, _ = er.parse_page(page_html)
    assert len(er.detail_links(rejected, p.links, URL)) == er.MAX_DETAIL_PAGES


# --- weeks of the month, an end date, happy hour, opening-hours notices (owner 2026-11-13) ------------------------------------
# Verbatim page text from .claude/evidence/venues-2026-11/broomfield/ (Rails End /live-music/, The Old Man Bar specials) and
# .claude/evidence/feeds-2026-11/broomfield/ (4 Noses /broomfield-events), fetched 2026-11-13.
NOV13 = date(2026, 11, 13)
RAILS_END = ("LIVE MUSIC\nOPEN MIC NIGHT\n3rd Thursday of every month\nThursday, Nov 19th 6:00-10:00PM\nCome enjoy the show!\n"
             "LIVE MUSIC\nOPEN JAM\n1st & 3rd Monday from 6:00-9:00PM.")
FOUR_NOSES = ("TRIVIA EVERY MONDAY 6:30PM-8:30PM Nov 1 to Nov 24\nClosed For Thanksgiving Thursday, November 26, 2026\n"
              "Black Friday Hours Friday, November 27, 2026 11:00 AM 9:00 PM")
OLD_MAN = ("Monday November 16th\nBurger Mondays All Day | $9.00 Pub Burger\n11:00 AM - 10:00 PM\n"
           "Happy Hour | 3-6pm & 10pm-Close | $4.00 - Wells | $1.00 OFF - Wine | $1.00 OFF - Micro Drafts\n03:00 PM - 02:00 AM")


def test_first_and_third_monday_is_kept_with_its_weeks_and_its_own_key():
    e = entry(title="Open Jam", weekdays=["mon"], weeks_of_month=[1, 3], times=["18:00"], quote="1st & 3rd Monday from 6:00-9:00PM")
    kept, rej = er.validate_extraction(reply(e), RAILS_END, NOV13)
    assert not rej and kept[0].weeks_of_month == [1, 3] and kept[0].times == ["18:00"]
    assert kept[0].key.endswith("|w1,3")
    # an every-week rule keeps the key it had before weeks_of_month existed
    plain, _ = er.validate_extraction(reply(entry()), PAGE, TODAY)
    assert plain[0].key == "recurring|comedy night|2|"


def test_third_thursday_from_a_range_with_the_pm_on_the_end():
    e = entry(title="Open Mic Night", weekdays=["thu"], weeks_of_month=[3], times=["18:00"],
              quote="3rd Thursday of every month\nThursday, Nov 19th 6:00-10:00PM")
    kept, rej = er.validate_extraction(reply(e), RAILS_END, NOV13)
    assert not rej and kept[0].weeks_of_month == [3]


def test_a_week_of_the_month_the_quote_does_not_say_is_rejected():
    e = entry(title="Open Jam", weekdays=["mon"], weeks_of_month=[2], times=["18:00"], quote="1st & 3rd Monday from 6:00-9:00PM")
    kept, rej = er.validate_extraction(reply(e), RAILS_END, NOV13)
    assert not kept and "week of the month" in rej[0].why


def test_valid_until_from_the_quote():
    e = entry(title="Trivia", weekdays=["mon"], times=["18:30"], valid_until="2026-11-24", quote="TRIVIA EVERY MONDAY 6:30PM-8:30PM Nov 1 to Nov 24")
    kept, rej = er.validate_extraction(reply(e), FOUR_NOSES, NOV13)
    assert not rej and kept[0].valid_until == date(2026, 11, 24)
    wrong = dict(e, valid_until="2026-11-30")
    kept, rej = er.validate_extraction(reply(wrong), FOUR_NOSES, NOV13)
    assert not kept and "valid_until" in rej[0].why


@pytest.mark.parametrize("title,day,time,quote", [
    ("Closed For Thanksgiving", "2026-11-26", "17:00", "Closed For Thanksgiving Thursday, November 26, 2026"),
    ("Black Friday Hours", "2026-11-27", "21:00", "Black Friday Hours Friday, November 27, 2026 11:00 AM 9:00 PM"),
])
def test_opening_hours_notices_are_not_events(title, day, time, quote):
    e = {"kind": "dated", "title": title, "weekdays": [], "date": day, "times": [time], "quote": quote}
    kept, rej = er.validate_extraction(reply(e), FOUR_NOSES, NOV13)
    assert not kept and "opening-hours notice" in rej[0].why


def test_happy_hour_may_start_at_15_and_nothing_else_may():
    e = entry(title="Happy Hour", weekdays=["mon"], times=["15:00"], quote="Monday November 16th\nBurger Mondays All Day | $9.00 Pub Burger\n11:00 AM - 10:00 PM\nHappy Hour | 3-6pm")
    kept, rej = er.validate_extraction(reply(e), OLD_MAN, NOV13)
    assert not rej and kept[0].times == ["15:00"]
    burger = dict(e, title="Burger Mondays", times=["11:00"])
    kept, rej = er.validate_extraction(reply(burger), OLD_MAN, NOV13)
    assert not kept and "before 17:00" in rej[0].why


# Proposal 6 (owner 2026-11-13): The Old Man Bar's specials page, lines 25-60 verbatim of
# .claude/evidence/venues-2026-11/broomfield/the-old-man-happy-hours.txt (fetched 2026-11-13 10:40 UTC): a week, Fri 13 - Thu 19 Nov,
# one date heading per day and the day's own lines under it.
from pathlib import Path  # noqa: E402

OLD_MAN_WEEK = (Path(__file__).parent / "fixtures" / "old_man_specials_2026-11-13.txt").read_text(encoding="utf-8")
HAPPY_LINE = "Happy Hour | 3-6pm & 10pm-Close | $4.00 - Wells | $1.00 OFF - Wine | $1.00 OFF - Micro Drafts"
TUESDAY_LINE = "Tuesday Specials | $2 Tuesday! $2 WELL drinks and Bud Light from 6:30p-2a"


def test_bare_p_and_a_suffixes_are_times():
    assert er._time_in_quote(TUESDAY_LINE, "18:30")
    assert er._time_in_quote("3-6p", "15:00") and er._time_in_quote("from 6p", "18:00")
    assert not er._time_in_quote("6 people", "18:00") and not er._time_in_quote("6pax", "18:00")


def test_two_part_quote_two_dollar_tuesday_is_kept_for_tuesday_at_1830():
    e = {"kind": "dated", "title": "$2 Tuesday", "weekdays": [], "date": "2026-11-17", "times": ["18:30"],
         "quote": TUESDAY_LINE, "date_quote": "Tuesday November 17th"}
    kept, rej = er.validate_extraction(reply(e), OLD_MAN_WEEK, NOV13)
    assert not rej
    # the page shows 7 consecutive days, so a line under one Tuesday is the Tuesday rule
    assert [(r.kind, r.weekdays, r.times) for r in kept] == [("recurring", [2], ["18:30"])]
    assert kept[0].quote == f"Tuesday November 17th / {TUESDAY_LINE}" and kept[0].price == "$2"


def test_happy_hour_under_all_seven_days_is_one_daily_rule_at_15_and_its_own_rule_at_22():
    e = {"kind": "dated", "title": "Happy Hour", "weekdays": [], "date": "2026-11-14", "times": ["15:00"],
         "quote": HAPPY_LINE, "date_quote": "Saturday November 14th"}
    kept, rej = er.validate_extraction(reply(e), OLD_MAN_WEEK, NOV13)
    assert not rej
    assert [(r.kind, r.weekdays, r.times) for r in kept] == [("recurring", [1, 2, 3, 4, 5, 6, 7], ["15:00"]),
                                                             ("recurring", [1, 2, 3, 4, 5, 6, 7], ["22:00"])]
    assert kept[0].quote == f"{HAPPY_LINE} (listed under each day Nov 13-Nov 19)"
    assert kept[0].key == "recurring|happy hour|1,2,3,4,5,6,7|" and kept[1].key == "recurring|happy hour|1,2,3,4,5,6,7||22:00"


def test_the_model_listing_happy_hour_once_per_day_still_gives_two_rules():
    days = [("Friday November 13th", "2026-11-13"), ("Saturday November 14th", "2026-11-14"), ("Monday November 16th", "2026-11-16")]
    entries = [{"kind": "dated", "title": "Happy Hour", "weekdays": [], "date": d, "times": ["15:00", "22:00"],
                "quote": HAPPY_LINE, "date_quote": h} for h, d in days]
    kept, rej = er.validate_extraction(reply(*entries), OLD_MAN_WEEK, NOV13)
    assert not rej and [r.times for r in kept] == [["15:00"], ["22:00"]]


def test_a_date_heading_after_the_rule_line_or_another_heading_between_is_rejected():
    after = {"kind": "dated", "title": "$2 Tuesday", "weekdays": [], "date": "2026-11-18", "times": ["18:30"],
             "quote": TUESDAY_LINE, "date_quote": "Wednesday November 18th"}
    between = dict(after, date="2026-11-16", date_quote="Monday November 16th")
    for e in (after, between):
        kept, rej = er.validate_extraction(reply(e), OLD_MAN_WEEK, NOV13)
        assert not kept and rej[0].why == "date_quote is not the date heading directly above the quote"


def test_the_time_must_stand_in_the_rule_line_not_on_the_next_line():
    e = {"kind": "dated", "title": "Fireball Friday", "weekdays": [], "date": "2026-11-13", "times": ["17:00"],
         "quote": "Fireball Friday! $4 all day", "date_quote": "Friday November 13th"}
    kept, rej = er.validate_extraction(reply(e), OLD_MAN_WEEK, NOV13)
    assert not kept and rej[0].why == "no listed time appears in the quote"


def test_without_seven_consecutive_days_a_line_under_some_days_stays_dated_per_date():
    # The same page cut to Fri 13 - Mon 16 (the one changed field: the week is shorter)
    short = OLD_MAN_WEEK.split("Tuesday November 17th")[0]
    e = {"kind": "dated", "title": "Happy Hour", "weekdays": [], "date": "2026-11-13", "times": ["15:00"],
         "quote": HAPPY_LINE, "date_quote": "Friday November 13th"}
    kept, rej = er.validate_extraction(reply(e), short, NOV13)
    assert not rej
    assert sorted({(r.kind, r.on_date) for r in kept}) == [("dated", date(2026, 11, d)) for d in (13, 14, 15, 16)]
    assert {tuple(r.times) for r in kept} == {("15:00",), ("22:00",)}
    assert kept[0].quote == f"Friday November 13th / {HAPPY_LINE}"


def test_a_heading_whose_weekday_does_not_fit_its_date_is_ignored():
    # "Saturday November 15th": the one changed field is the weekday (Nov 15 2026 is a Sunday)
    assert er._heading_date("Saturday November 15th", NOV13) is None
    assert er._heading_date("Sunday November 15th", NOV13) == date(2026, 11, 15)


def test_extraction_token_limit_is_above_what_the_longest_page_needs():
    """Oran Mor 2026-11-24: stop_reason max_tokens at 2500 with a 6 784-character reply cut the JSON in half, three runs in a row."""
    assert refresh.MAX_TOKENS >= 8000
    import inspect
    assert "max_tokens=MAX_TOKENS" in inspect.getsource(refresh)


# --- cut-off replies are logged and alerted, never a silent "0 rules" (owner 2026-11-24) --------------------------------------------
# The real cut-off: Oran Mor 2026-11-24, stop_reason max_tokens at 2500, the reply ended inside the entry "Craig Hill - You're Not Even Safe Up The Back!".
CUT = '```json\n{\n  "entries": [\n    {\n      "kind": "dated",\n      "title": "Craig Hill \u2013 You\'re Not Even Safe Up The Back!",\n      "weekdays": [],\n      "'


def _venue_with(replies):
    calls = []

    def extract(system, text):
        calls.append(text)
        return replies[len(calls) - 1]

    sess = FakeSession({"https://venue.example/robots.txt": (404, "", None), URL: (200, page("The Stand Comedy Club", LONG), None)})
    return er.check_venue(VENUE, fx(sess), extract, TODAY), calls


def test_cut_off_twice_is_named_in_the_reason_and_flagged():
    res, calls = _venue_with([er.Reply(CUT, truncated=True), er.Reply(CUT, truncated=True)])
    assert len(calls) == 2 and res.cut_off and not res.rules
    assert [r.why for r in res.rejected] == [er.CUT_OFF]
    assert res.reason.startswith(er.CUT_OFF)


def test_cut_off_then_a_complete_reply_is_not_flagged():
    res, calls = _venue_with([er.Reply(CUT, truncated=True), er.Reply(reply(entry()), truncated=False)])
    assert len(calls) == 2 and not res.cut_off and len(res.rules) == 1


def test_cut_off_alert_goes_through_alert_state_once_then_resolves(monkeypatch):
    from tests.test_alert_state import FakeConn
    sent = []
    monkeypatch.setattr(refresh, "reconcile", lambda conn, scope, active, title, **k: __import__("scrapers.alert_state", fromlist=["x"]).reconcile(
        conn, scope, active, title, send=lambda m, title=None, priority="default": sent.append((title, m)) or True))
    conn = FakeConn()
    cut = er.VenueResult("oran-mor", "ok", er.CUT_OFF + "; 0 rules kept, 1 rejected, 0 detail pages read", cut_off=True)
    refresh.alert_cut_off(conn, "glasgow", "oran-mor", cut)
    refresh.alert_cut_off(conn, "glasgow", "oran-mor", cut)  # same day, same problem: silent
    assert len(sent) == 1 and "cut-off reply" in sent[0][0] and "oran-mor" in sent[0][1]
    refresh.alert_cut_off(conn, "glasgow", "oran-mor", er.VenueResult("oran-mor", "ok", "21 rules kept, 22 rejected, 10 detail pages read"))
    assert len(sent) == 2 and sent[1][0].endswith("resolved")


def test_cut_off_alert_falls_back_to_a_plain_alert_without_the_state_table(monkeypatch):
    from tests.test_alert_state import FakeConn
    sent = []
    monkeypatch.setattr(refresh, "send_alert", lambda m, title=None, **k: sent.append(title) or True)
    refresh.alert_cut_off(FakeConn(fail=True), "glasgow", "oran-mor", er.VenueResult("oran-mor", "ok", er.CUT_OFF, cut_off=True))
    assert sent == ["[glasgow] evening register: cut-off reply"]


# --- long pages: crop to the horizon, then several calls (owner 2026-11-26; never a higher max_tokens) -------------------------------
# The real page: swg3.tv/events/ fetched once 2026-11-26 (PoliteFetcher). It lists shows to Nov 2027; the 2026-11-25 run's reply was cut
# off at max_tokens 8000.
SWG3_HTML = (Path(__file__).parent / "fixtures" / "evening_register" / "swg3-events-2026-11-26.html").read_text(encoding="utf-8")
SWG3_URL = "https://swg3.tv/events/"
SWG3 = {"venue_id": "swg3", "name": "SWG3", "url": SWG3_URL, "default_group": "Live music"}
NOV26 = date(2026, 11, 26)


def test_max_tokens_stays_at_8000():
    assert refresh.MAX_TOKENS == 8000


def test_swg3_is_cropped_at_the_first_month_past_the_horizon():
    _, full = er.parse_page(SWG3_HTML, limit=None)
    cropped = er.crop_to_horizon(full, NOV26)
    assert "Nov '27" in full and "Feb '27" in full
    assert "Feb '27" not in cropped and "Nov '27" not in cropped and "February\n2027" not in cropped
    assert "Dea Matrona\n19:00" in cropped and "Jan '27" in cropped  # Jan 2027 begins before 26 Nov + 60 days
    assert len(cropped) < len(full) * 0.6


def test_a_page_without_month_and_year_headings_is_not_cropped():
    assert er.crop_to_horizon(PAGE, TODAY) == PAGE
    assert er.crop_to_horizon("Quiz\nFebruary\nEvery Tuesday 8pm", NOV26) == "Quiz\nFebruary\nEvery Tuesday 8pm"


def test_swg3_is_split_into_parts_and_every_show_is_whole_in_one_part():
    _, full = er.parse_page(SWG3_HTML, limit=None)
    cropped = er.crop_to_horizon(full, NOV26)
    parts = er.split_for_model(cropped, NOV26)
    assert len(parts) >= 2 and all(len(p) <= er.CHUNK_CHARS for p in parts)
    # one show = "Thu 26 / Nov '26 / Dea Matrona / 19:00 / ..." up to its "Info" line
    lines = cropped.split("\n")
    shows = ["\n".join(lines[i - 1:i + 3]) for i, ln in enumerate(lines) if re.fullmatch(r"[A-Z][a-z]{2} '\d\d", ln) and i >= 1]
    assert len(shows) > 60
    missing = [s for s in shows if not any(s in p for p in parts)]
    assert missing == []


def test_short_page_keeps_one_call():
    assert er.split_for_model(PAGE, TODAY) == [PAGE]


def test_swg3_flow_is_not_cut_off_when_the_model_runs_out_on_long_input():
    """A fake model that, like the real one on SWG3, runs out of output on more than CHUNK_CHARS of listings. Before the fix the venue
    check sent the whole page (14 000 characters) in one call: cut off twice, 0 rules."""
    calls = []
    dea = {"kind": "dated", "title": "Dea Matrona", "weekdays": [], "weeks_of_month": [], "date": "2026-11-26", "valid_until": None,
           "times": ["19:00"], "quote": "Thu 26 Nov '26 Dea Matrona 19:00", "date_quote": None}

    def extract(system, text):
        calls.append(text)
        if len(text) > 4000:  # ~4 000 characters of listings fill the reply budget
            return er.Reply(CUT, truncated=True)
        return er.Reply(json.dumps({"entries": [dea] if "Dea Matrona" in text else []}))

    sess = FakeSession({"https://swg3.tv/robots.txt": (404, "", None), SWG3_URL: (200, SWG3_HTML, None)})
    res = er.check_venue(SWG3, fx(sess), extract, NOV26)
    assert not res.cut_off and res.status == "ok"
    assert [r.title for r in res.rules] == ["Dea Matrona"] and res.rules[0].on_date == NOV26
    assert len(calls) >= 2 and all(len(c) <= er.CHUNK_CHARS for c in calls)
    assert not any("Feb '27" in c for c in calls)


# --- a date heading over two lines (owner 2026-11-26): SWG3 writes "Tue 01" then "Dec '26" ---------------------------------------
# The entry is the model's own reply from the 2026-11-26 dry run (rejected then as "not the date heading directly above the quote").
RAMPANTS = {"kind": "dated", "title": "The Rampants", "weekdays": [], "weeks_of_month": [], "date": "2026-12-01", "valid_until": None,
            "times": ["19:00"], "quote": "The Rampants\n19:00", "date_quote": "Tue 01\nDec '26"}


def _swg3_text():
    _, full = er.parse_page(SWG3_HTML, limit=None)
    return er.crop_to_horizon(full, NOV26)


def test_two_line_date_heading_is_read():
    assert er._two_line_date("Tue 01", "Dec '26") == date(2026, 12, 1)
    assert er._two_line_date("Wed 01", "Dec '26") is None  # the weekday does not fit the date
    heads = er._date_headings(_swg3_text(), NOV26)
    assert any(h.day == date(2026, 12, 1) and h.text == "Tue 01\nDec '26" for h in heads)


def test_swg3_entry_under_a_two_line_heading_is_kept():
    kept, rej = er.validate_extraction(json.dumps({"entries": [RAMPANTS]}), _swg3_text(), NOV26)
    assert rej == [] and [(r.title, r.on_date, r.times) for r in kept] == [("The Rampants", date(2026, 12, 1), ["19:00"])]


def test_swg3_entry_with_the_wrong_weekday_in_its_heading_is_rejected():
    wrong = {**RAMPANTS, "date_quote": "Wed 01\nDec '26"}  # only date_quote changed
    kept, rej = er.validate_extraction(json.dumps({"entries": [wrong]}), _swg3_text(), NOV26)
    assert kept == [] and len(rej) == 1


def test_swg3_entry_paired_with_another_days_heading_is_rejected():
    other = {**RAMPANTS, "date_quote": "Sun 29\nNov '26", "date": "2026-11-29"}  # a real heading, but not the one above the line
    kept, rej = er.validate_extraction(json.dumps({"entries": [other]}), _swg3_text(), NOV26)
    assert kept == [] and "directly above" in rej[0].why


# --- a day belongs to the title, not to its time line alone (owner 23 Dec 2026) --------------------------------------------------------
# The real pages fetched 2026-12-23 (PoliteFetcher). The Stand prints the title above the date and "scheduleStarts:20:00 - 22:00" under it;
# most of its shows start at 20:00. Before the fix "All Mouth" (one night, 11 Feb) got every day with a show at that time.
DEC23 = date(2026, 12, 23)
STAND_FULL = (Path(__file__).parent / "fixtures" / "evening_register" / "the-stand-2026-12-23.txt").read_text(encoding="utf-8")
OLD_MAN_DEC = (Path(__file__).parent / "fixtures" / "evening_register" / "the-old-man-2026-12-23.txt").read_text(encoding="utf-8")


def _stand(title, day, heading, quote, time="20:00"):
    e = {"kind": "dated", "title": title, "weekdays": [], "date": day, "times": [time], "quote": quote, "date_quote": heading}
    return er.validate_extraction(reply(e), STAND_FULL, DEC23)


def test_a_one_off_show_gets_its_one_date():
    kept, rej = _stand("All Mouth: Queer Comedy", "2027-02-11", "Thu 11 Feb 2027", "scheduleStarts:20:00 - 22:00")
    assert not rej and [(r.kind, r.on_date, r.weekdays) for r in kept] == [("dated", date(2027, 2, 11), [])]


def test_a_weekly_show_gets_only_its_own_weekday():
    kept, rej = _stand("The Saturday Show", "2027-01-02", "Sat 02 Jan 2027", "scheduleStarts:20:00 - 22:15")
    assert not rej and len(kept) >= 5
    assert {r.kind for r in kept} == {"dated"} and {r.on_date.isoweekday() for r in kept} == {6}
    # exactly the Saturdays the page lists under this title, not the "Early" one's
    listed = [m for m in re.findall(r"\nThe Saturday Show\n(Sat \d\d \w{3} 20\d\d)\n", STAND_FULL)]
    in_reach = [d for d in (er._heading_date(m, DEC23) for m in listed) if d <= DEC23 + timedelta(days=er.HORIZON_DAYS)]
    assert [r.on_date for r in kept] == in_reach


def test_the_stand_has_nothing_on_new_years_day():
    assert not any(h.day == date(2027, 1, 1) for h in er._date_headings(STAND_FULL, DEC23))


def test_a_month_picker_is_not_a_month_heading():
    cropped = er.crop_to_horizon(STAND_FULL, DEC23)
    assert "The Saturday Show\nSat 02 Jan 2027" in cropped  # before the fix: cut at "May / 2027" in the picker, no show left
    assert er._date_headings(cropped, DEC23)


def test_another_items_line_is_not_evidence_for_the_title():
    # The stored row 152: "Wing Wednesday" with the Happy Hour line, seven days a week.
    wing = {"kind": "dated", "title": "Wing Wednesday", "weekdays": [], "date": "2026-12-23", "times": ["22:00"],
            "quote": "Happy Hour | 3-6pm & 10pm-Close", "date_quote": "Wednesday December 23rd"}
    # The stored row 236: the sandwich with the $2 Tuesday line, which follows the sandwich's own hours.
    sandwich = {"kind": "dated", "title": "$11 Turkey Bacon Sandwich", "weekdays": [], "date": "2026-12-29", "times": ["18:30"],
                "quote": "$2 Tuesday! $2 WELL drinks and Bud Light from 6:30p-2a", "date_quote": "Tuesday December 29th"}
    kept, rej = er.validate_extraction(reply(wing, sandwich), OLD_MAN_DEC, DEC23)
    assert not kept and [r.why for r in rej] == [er.OTHER_ITEMS_LINE] * 2


def test_the_old_mans_own_weekly_rules_are_unchanged():
    happy = {"kind": "dated", "title": "Happy Hour", "weekdays": [], "date": "2026-12-23", "times": ["15:00"],
             "quote": "Happy Hour | 3-6pm & 10pm-Close", "date_quote": "Wednesday December 23rd"}
    tuesday = {"kind": "dated", "title": "$2 Tuesday", "weekdays": [], "date": "2026-12-29", "times": ["18:30"],
               "quote": "$2 Tuesday! $2 WELL drinks and Bud Light from 6:30p-2a", "date_quote": "Tuesday December 29th"}
    kept, rej = er.validate_extraction(reply(happy, tuesday), OLD_MAN_DEC, DEC23)
    assert not rej and [(r.title, r.weekdays, r.times) for r in kept] == [
        ("Happy Hour", [1, 2, 3, 4, 5, 6, 7], ["15:00"]), ("Happy Hour", [1, 2, 3, 4, 5, 6, 7], ["22:00"]), ("$2 Tuesday", [2], ["18:30"])]


def test_a_page_about_one_show_keeps_all_its_dates():
    # citz.co.uk/whats-on/cinderella/ read 2026-12-23: one show, every performance under its own date.
    page_text = (Path(__file__).parent / "fixtures" / "evening_register" / "citz-cinderella-2026-12-23.txt").read_text(encoding="utf-8")
    e = {"kind": "dated", "title": "Cinderella", "weekdays": [], "date": "2026-12-24", "times": ["17:00"], "quote": "5:00 pm\nBuy Tickets",
         "date_quote": "Thu 24 December 2026"}
    kept, rej = er.validate_extraction(reply(e), page_text, DEC23)
    assert not rej and [r.on_date.day for r in kept] == [24, 27, 28, 29]  # Dec 30 at 5:00 pm is "Sold Out"


def test_a_row_turned_off_by_hand_is_not_turned_on_by_the_next_run():
    # Owner 25 Dec 2026: rows 432-434, 436, 438 (Oran Mor, "It's A Wonderful Life….Mostly") were turned off; the page still lists them.
    class Cur:
        calls = []

        def execute(self, sql, params=None):
            self.calls.append((sql, params))

    rule = er.Rule("dated", "It's A Wonderful Life….Mostly", [], date(2026, 12, 28), ["19:00"], None, None,
                   "Mon 28 Dec\n19:00\nIt's A Wonderful Life….Mostly", key="dated|its a wonderful life mostly||2026-12-28")
    venue = {"venue_id": "oran-mor", "name": "Òran Mór", "url": "https://oran-mor.co.uk/whats-on/", "default_group": "Live music"}
    cur = Cur()
    refresh.write_result(cur, "glasgow", venue, er.VenueResult("oran-mor", "ok", "1 rules kept", [rule]))
    sql, params = next((s, p) for s, p in cur.calls if "INTO evening_register_entries" in s)
    update = sql.split("DO UPDATE SET", 1)[1]
    assert "active = true" not in update
    assert "active = evening_register_entries.active OR evening_register_entries.last_confirmed_at < now() - make_interval(days => %s)" in update
    assert sql.count("%s") == len(params) and params[-1] == refresh.INACTIVE_AFTER_DAYS
