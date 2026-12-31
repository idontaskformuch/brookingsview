"""Chicago's small sports from the organizers' own pages, for /sports/bowling/, /sports/roller-derby/ and /sports/curling/ (owner 28 Dec 2026,
.claude/specs/chicago-small-sports-28dec.md).

Resident question: which bowling league can I join on which day, when is roller derby on, where do I learn curling, and what does it cost?

Six sources, read once a week without a language model. Terms read 28 Dec 2026 (evidence/small-sports-2026-12-28):
    habetler      habetlerbowl.com, "Habetler leagues."          terms: general information; nothing against reading or reuse
    s3            s3leagues.com/bowling/, the rows marked WINTER   terms: only for players (waiver)
    betteroff     betteroffbowling.com/chicago + each league       privacy: only about visitors' own data; no terms page
    windy-rollers windycityrollers.com/events                      no terms page
    drbowl        drbowl.com/bowling-leagues/                      written yes from the bowling alley 28 Dec 2026 (owner): the league's name, day,
                  time, start date, team size and price, and a link to their page; no other text, no picture; at most one read a day
    ccc           chicagocurlingclub.org Learn2Curl + calendar     no terms page; robots.txt asks for 120 s between requests (waited in full) and has no AI bots
Never read: leaguesecretary.com (its terms), timberlanesbowl.com,wavelandbowl.com (asked, waiting for a written yes),
windycitycurling.com (403 on 28 Dec 2026: a plain link only).

A parser that does not find what it was written for raises BadRead: that source's stored rows stay, one alert is sent, the step stays green; so too with less than half of the rows. The
site hides a source's rows 45 days after its last good reading, and a league or a night by itself when it is over. Nothing says that a league has
room: the pages say "sold out" and "still space" for a day, we read them once a week.

    python -m scrapers.chicago_small_sports [--out F]             # dry run: read and print; F is SMALL_SPORTS_FILE for a local build
    python -m scrapers.chicago_small_sports --apply --if-due      # weekly, chicago-scrape.yml (needs migration 089)
"""
from __future__ import annotations

import json
import re
import sys
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from zoneinfo import ZoneInfo

from scrapers.help_sources import DAYS, decode, lines

TOWN = "chicago_il"
ALERT_SCOPE = f"small-sports|{TOWN}"
READ_WEEKDAY, READ_HOUR_UTC = 0, 11  # Monday
CCC_WEEKDAY = 1  # Tuesday, and only in the run of the 12 hours after 11:00 UTC: once a week also when it fails (owner 28 Dec 2026)
ONCE_A_WEEK = {"ccc", "drbowl"}  # a failed reading waits for the next week, so never two reads in a day
CCC_MONTHS = 3  # robots.txt, the class page and three months of the calendar = the five requests a run it may have (polite_fetch.LONG_DELAY_SOURCES)
MONTHS = ("jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec")
HABETLER = "https://www.habetlerbowl.com/"
S3 = "https://s3leagues.com/bowling/"
BETTEROFF = "https://betteroffbowling.com/chicago"
DRBOWL = "https://www.drbowl.com/bowling-leagues/"
ROLLERS = "https://www.windycityrollers.com/events"
CCC = "https://chicagocurlingclub.org/customPage.php/learn2curl"
CCC_MONTH = "https://chicagocurlingclub.org/calendarMonth.php/{:%Y/%m}"


class BadRead(RuntimeError):
    pass


def find(pattern: str, text: str, what: str, flags: int = 0) -> re.Match:
    m = re.search(pattern, text, flags)
    if not m:
        raise BadRead(f"no {what}")
    return m


def clock(text: str) -> str:
    """"6:45 PM", "8:30pm" -> "18:45", "20:30"."""
    m = find(r"^\s*(\d{1,2})(?::(\d{2}))?\s*([ap])\.?m", text, f"time in {text!r}", re.I)
    return f"{int(m[1]) % 12 + (12 if m[3].lower() == 'p' else 0):02d}:{m[2] or '00'}"


def weekday(name: str) -> int:
    return DAYS.index(name.lower()[:3])


def nearest(month: int, day: int, today: date) -> date:
    """A date the page gives without its year."""
    return min((date(y, month, day) for y in (today.year - 1, today.year, today.year + 1)), key=lambda d: abs((d - today).days))


def day_of(text: str, wanted: int, today: date, year: int | None = None) -> str:
    """"February 7th", "Jan 24" -> the date nearest to today, which must fall on the weekday the page says."""
    m = find(r"([A-Z][a-z]{2})[a-z]*\.? (\d{1,2})", text, f"date in {text!r}")
    month = MONTHS.index(m[1].lower()) + 1
    d = date(year, month, int(m[2])) if year else nearest(month, int(m[2]), today)
    if (d.weekday() + 1) % 7 != wanted:
        raise BadRead(f"{text!r} is not a {DAYS[wanted]} in {d.year}")
    return d.isoformat()


def group_of(name: str) -> str | None:
    if re.search(r"\b(?:kids?|youth|juniors?|bantams?)\b", name, re.I):
        return "Youth"
    return "Senior" if re.search(r"\bseniors?\b", name, re.I) else None


def row(**kw) -> dict:
    return {k: v for k, v in kw.items() if v not in (None, [], "")}


# --- bowling ---------------------------------------------------------------------------------------------------------------------
_SLOT = re.compile(r"(Sunday|Monday|Tuesday|Wednesday|Thursday|Friday|Saturday) (\d{1,2}:\d{2} [AP]M)")
_MONTHLY = re.compile(r"^(.+?) ((?:1st|2nd|3rd|4th|5th|Last) \w+day of the month)$", re.I)


def habetler(get, today: date) -> list[dict]:
    text = lines(get(HABETLER))
    street = find(r"^\d+ .+$", text[text.index("Address") + 1] if "Address" in text else "", "address")[0]
    zip_code = find(r"^Chicago, IL (606\d\d)$", "\n".join(text), "ZIP code", re.M)[1]
    phone = find(r"^\((\d{3})\) (\d{3}-\d{4})$", "\n".join(text), "phone", re.M)
    out = []
    for at, name in zip(text, text[1:]):
        m = _SLOT.fullmatch(at)
        if not m:
            continue
        monthly = _MONTHLY.match(name)
        title = monthly[1] if monthly else name
        out.append(row(sport="bowling", name=title, weekday=weekday(m[1]), times=[clock(m[2])], every=monthly[2] if monthly else None,
                       group=group_of(title), venue="Habetler Bowl", address=street, zip=zip_code, phone=f"({phone[1]}) {phone[2]}", url=HABETLER + "#leagues"))
    if len(out) < 5:
        raise BadRead(f"{len(out)} leagues, at least 5 expected")
    return out


def s3(get, today: date) -> list[dict]:
    html = get(S3)
    text = lines(html)
    if "Our Bowling Leagues" not in text:
        raise BadRead("no league table")
    # Day, venue, months, length, start; the registration link comes in the same order as the rows that have one.
    winter = [i for i, x in enumerate(text) if re.fullmatch(r"WINTER - \w+days", x)]
    urls = list(dict.fromkeys(re.findall(r'href="(https://s3leagues\.com/winter-leagues/[a-z-]*bowling/)"', html)))
    out = []
    for i in winter:
        if text[i + 5] != "Register Now!":  # "Returns November 2027!"
            continue
        day = find(r"- (\w+day)s", text[i], "weekday")[1]
        page_url = next((u for u in urls if f"/{day.lower()}-" in u), None)
        if not page_url:
            raise BadRead(f"no page for {text[i]}")
        page = lines(get(page_url))
        body = "\n".join(page)

        def after(label: str) -> str:
            k = next((k for k, x in enumerate(page) if re.fullmatch(label, x)), None)
            if k is None:
                raise BadRead(f"{page_url}: no {label}")
            return page[k + 1]

        wd = weekday(day)
        venue = after(r"Where We Play:")
        first, last = day_of(after(r"First Games:").split(", ")[1], wd, today), day_of(after(r"Final Games:").split(", ")[1], wd, today)
        off = [day_of(x, wd, today) for x in re.findall(r"NO GAMES \w+day, (\w+ \d+)", body)]
        # A price or an age that is not on the page is not shown (owner 28 Dec 2026).
        price = re.search(r"Individuals & Groups\n\$(\d+)\nPER BOWLER", body)
        # Nor the price of a full team when the page says that those places are gone (owner 28 Dec 2026).
        team = None if re.search(r"full team spots? (?:is|are) (?:now )?sold out", body, re.I) else re.search(r"Full Teams\n\$(\d+)\n", body)
        ages = re.search(r"free agent teams are for ages (\d+)\D(\d+)", body)
        address = page[max(k for k, x in enumerate(page) if x == venue) + 1]
        find(r"^\d+ \w", address, f"address on {page_url}")
        out.append(row(sport="bowling", name="S3 Leagues", weekday=wd, times=[clock(after(r"Games? Start Time:"))], start=first, end=last, off=off,
                       fee=int(price[1]) if price else None, team_fee=int(team[1]) if team else None, solo_ages=f"{ages[1]} to {ages[2]}" if ages else None,
                       venue={"Whirlyball Chicago": "WhirlyBall Chicago"}.get(venue, venue), address=address, url=page_url))
    return out  # none between two seasons


def betteroff(get, today: date) -> list[dict]:
    html = get(BETTEROFF)
    if "Chicago Leagues -" not in "\n".join(lines(html)):
        raise BadRead("no league list")
    out = []
    for path in dict.fromkeys(re.findall(r"""href=["'](/seasons/\d+-Chicago)["']""", html)):
        url = "https://betteroffbowling.com" + path
        page = lines(get(url))
        body = "\n".join(page)
        start = find(r"Season will start on\n(\w+day) (\w+ \d+), (\d{4})", body, f"start on {url}")
        end = find(r"Season will end on\n(\w+day) (\w+ \d+), (\d{4})", body, f"end on {url}")
        wd = weekday(start[1])
        first, last = day_of(start[2], wd, today, int(start[3])), day_of(end[2], weekday(end[1]), today, int(end[3]))
        times = find(r"will be around (.+)", body, f"times on {url}")[1]
        dates = find(r"^Bowling on \w+ \w+ . (.+)$", body, f"dates on {url}", re.M)[1]
        played = {day_of(x, wd, today) for x in dates.split(", ")}
        d, off = date.fromisoformat(first), []
        while d.isoformat() <= last:
            if d.isoformat() not in played:
                off.append(d.isoformat())
            d += timedelta(days=7)
        regular = find(r"Regular: \$(\d+)\.00", body, f"price on {url}")
        early = re.search(r"Early bird: \$(\d+)\.00 \(ends\s*(\d+)/(\d+)", body)
        until = early and nearest(int(early[2]), int(early[3]), today)
        closes = re.search(r"Registration closes the night of (\w+ \d+)", body)
        month_day = closes and find(r"(\w{3})\w* (\d+)", closes[1], "closing day")
        k = page.index("Location")
        street, zip_code = page[k + 3].rstrip("."), find(r"Chicago, IL, (606\d\d)", page[k + 4], f"ZIP on {url}")[1]
        out.append(row(sport="bowling", name="Better Off Bowling", weekday=wd, times=[clock(t) for t in times.split(", ")], around=True, start=first, end=last, off=off,
                       fee=int(regular[1]), early={"fee": int(early[1]), "until": until.isoformat()} if early else None,
                       register_by=nearest(MONTHS.index(month_day[1].lower()) + 1, int(month_day[2]), today).isoformat() if month_day else None,
                       ages="21 and up" if "All bowlers must be 21+" in "\n".join(lines(html)) else None,
                       venue=page[k + 1].replace(" - ", " "), address=street, zip=zip_code, url=url))
    return out


def drbowl(get, today: date) -> list[dict]:
    text = lines(get(DRBOWL))
    if "Find Your League" not in text:
        raise BadRead("no league list")
    find(r"^2211 W\.? Diversey P", "\n".join(text), "address", re.M | re.I)
    out = []
    days = [i for i, x in enumerate(text) if x.startswith("Day:")]
    for i, stop in zip(days, [*days[1:], len(text)]):
        body = "\n".join(text[i:stop])
        name = find(r"^Sign Up for (.+)$", body, "name", re.M)[1]  # the button under each league
        if name not in text[:i]:
            raise BadRead(f"no heading {name!r}")
        wd = weekday(find(r"^Day: Every (\w+day)$", body, f"weekday of {name}", re.M)[1])
        starts = find(r"^Starts: (\w+ \d+), (\d{4})$", body, f"start of {name}", re.M)
        first = day_of(starts[1], wd, today, int(starts[2]))
        weeks = int(find(r"^Season Length: (\d+) weeks$", body, f"length of {name}", re.M)[1])
        # Not shown, only when the row goes: a page left as it was does not keep an old season here.
        over = (date.fromisoformat(first) + timedelta(weeks=weeks)).isoformat()
        if over < today.isoformat():
            continue
        out.append(row(sport="bowling", name=name, weekday=wd, times=[clock(find(r"^Time: (.+)$", body, f"time of {name}", re.M)[1])], start=first, over=over,
                       team_size=int(find(r"^Team Size: (\d+) bowlers$", body, f"team size of {name}", re.M)[1]),
                       week_fee=int(find(r"^Weekly Price: \$(\d+) per bowler$", body, f"price of {name}", re.M)[1]),
                       venue="Diversey River Bowl", address="2211 W. Diversey Pkwy", zip="60647", url=DRBOWL))
    return out


# --- roller derby ----------------------------------------------------------------------------------------------------------------
def rollers(get, today: date) -> list[dict]:
    html = get(ROLLERS)
    articles = re.findall(r'(?s)<article class="eventlist-event .*?</article>', html)
    if not articles:
        raise BadRead("no event list")
    out = []
    for a in articles:
        day = find(r'<time class="event-date" datetime="(\d{4}-\d\d-\d\d)"', a, "date")[1]
        if day < today.isoformat():
            continue
        body = " ".join(lines(a))
        bouts = re.findall(r"Game \d at (\d{1,2}:\d{2}\s?[ap]m)\s*-\s*(.+?) vs\.? (.+?)(?= Game \d| Games are| Buy tickets| View Event|$)", body)
        if not bouts:  # a meeting, a party: not a night of derby
            continue
        where = find(r"maps\.google\.com\?q=(.+?) Chicago, IL, (606\d\d)", a, f"address on {day}")
        tickets = re.search(r'href="(https://www\.zeffy\.com/[^"]+)"', a)
        out.append(row(sport="roller-derby", name="Windy City Rollers", date=day, bouts=[{"time": clock(t), "teams": [h.strip(), v.strip()]} for t, h, v in bouts],
                       ends=clock(find(r'event-time-12hr-end" datetime="[^"]+">([^<]+)<', a, f"end on {day}")[1]),
                       venue=find(r"(?s)eventlist-meta-address[^>]*>\s*([^<]+?)\s*<", a, f"venue on {day}")[1], address=where[1], zip=where[2],
                       tickets=tickets[1] if tickets else None,
                       url="https://www.windycityrollers.com" + find(r'href="(/events/[^"?]+)" class="eventlist-title-link"', a, f"page of {day}")[1]))
    return sorted(out, key=lambda r: r["date"])  # none between two seasons


# --- curling ---------------------------------------------------------------------------------------------------------------------
def ccc(get, today: date) -> list[dict]:
    html = get(CCC)
    body = "\n".join(lines(html))
    days = sorted({datetime.strptime(x, "%B %d, %Y").date() for x in re.findall(r"^Learn2Curl (\w+ \d+, \d{4})", body, re.M)})
    if "Upcoming Classes" not in body:
        raise BadRead("no list of classes")
    page = find(r'href="(https://chicagocurlingclub\.org/eventPage\.php/[^"]+)"', html, "class page")[1] if days else CCC
    price = find(r"The fee is \$(\d+) per person", body, "price")[1]
    age = find(r"at least (\d+) years of age", body, "age")[1]
    street = find(r"Address: (.+?), (\w+), IL (\d{5})", body, "address")
    phone = find(r"Phone: (\d{3})-(\d{3}-\d{4})", body, "phone")
    out = []
    months: dict[str, str] = {}
    for d in days:
        if d < today:
            continue
        url = CCC_MONTH.format(d)
        if url not in months:
            months[url] = get(url) if len(months) < CCC_MONTHS else ""  # a later month next week: until then the day without hours
        cell = (re.search(rf"(?s)calendarDay\.php/{d:%Y/%m/%d}\".*?</td>", months[url]) or [""])[0]
        hours = re.search(r"(\d\d:\d\d [AP]M)-(\d\d:\d\d [AP]M)<br />\s*<a [^>]*>Learn2Curl</a>", cell)  # none in the calendar: the day alone
        out.append(row(sport="curling", name="Learn2Curl", date=d.isoformat(), times=[clock(hours[1])] if hours else None, ends=clock(hours[2]) if hours else None, fee=int(price), ages=f"{age} and up",
                       venue="Chicago Curling Club", address=street[1], city=street[2], zip=street[3], phone=f"({phone[1]}) {phone[2]}", url=page))
    return out


SOURCES = {"habetler": (HABETLER, habetler), "s3": (S3, s3), "betteroff": (BETTEROFF, betteroff), "drbowl": (DRBOWL, drbowl),
           "windy-rollers": (ROLLERS, rollers), "ccc": (CCC, ccc)}


def read(source: str, fetcher, today: date) -> list[dict]:
    from scrapers.polite_fetch import Refused

    def get(url: str) -> str:
        got = fetcher.get(url)
        if isinstance(got, Refused):
            raise BadRead(f"{url}: refused ({got.reason})")
        if got.status != 200:
            raise BadRead(f"{url} answered {got.status}")
        return decode(got.body)
    try:
        return SOURCES[source][1](get, today)
    except (IndexError, ValueError, StopIteration) as exc:  # another layout than the parser's
        raise BadRead(f"{type(exc).__name__}: {exc}") from exc


def check_against_stored(rows: list[dict], before: list[dict], today: str) -> None:
    """BadRead when less than half of the stored rows that are not over came (owner 28 Dec 2026, as scrapers/chicago_park_sports.py)."""
    running = sum((r.get("end") or r.get("over") or r.get("date") or today) >= today for r in before)
    if len(rows) * 2 < running:
        raise BadRead(f"{len(rows)} rows, less than half of the {running} stored ones still running")


def due(source: str, confirmed: datetime | None, now: datetime) -> bool:
    """The last good reading is older than the latest Monday 11:00 UTC, so a failed one is made good by the next run (not ONCE_A_WEEK). The curling club: CCC_WEEKDAY."""
    slot = now.replace(hour=READ_HOUR_UTC, minute=0, second=0, microsecond=0)
    while slot > now or slot.weekday() != (CCC_WEEKDAY if source == "ccc" else READ_WEEKDAY):
        slot -= timedelta(days=1)
    if source in ONCE_A_WEEK and now - slot >= timedelta(hours=12):
        return False
    return confirmed is None or confirmed < slot


def alert(conn, source: str, problem: str | None) -> None:
    from scrapers.alert_state import reconcile
    from scrapers.alerts import send_alert
    key, title = f"{ALERT_SCOPE}|{source}", f"[{TOWN}] {source} not read"
    active = {key: f"{TOWN}: {SOURCES[source][0]} could not be read, its rows stay for 45 days after the last good reading. {problem}"} if problem else {}
    if reconcile(conn, key, active, title=title, priority="default") is None and active:
        send_alert(active[key], title=title)


def main(argv: list[str]) -> int:
    from scrapers.polite_fetch import PoliteFetcher
    apply, now = "--apply" in argv, datetime.now(timezone.utc)
    today = datetime.now(ZoneInfo("America/Chicago")).date()
    fetcher = PoliteFetcher("source" if apply else "dryrun", TOWN)
    if not apply:
        doc = []
        for source, (url, _) in SOURCES.items():
            try:
                rows = read(source, fetcher, today)
            except BadRead as exc:
                print(f"{source}: BAD READ {exc}")
                continue
            print(f"{source}: {len(rows)} rows")
            for r in rows:
                print("  ", json.dumps(r, ensure_ascii=False))
            doc.append({"source_id": source, "source_url": url, "confirmed_at": now.isoformat(), "rows": rows})
        if "--out" in argv:
            Path(argv[argv.index("--out") + 1]).write_text(json.dumps(doc, ensure_ascii=False), encoding="utf-8")
        return 0
    from db.db import get_conn  # reads --prod from sys.argv (the write guard)
    with get_conn() as conn:
        stored = {k: (at, rows) for k, at, rows in conn.execute("SELECT source_id, confirmed_at, rows FROM small_sports WHERE town_id = %s", (TOWN,)).fetchall()}
    for source, (url, _) in SOURCES.items():
        at, before = stored.get(source, (None, []))
        if "--if-due" in argv and not due(source, at, now):
            print(f"{source}: last good reading {at or 'none'}, not due")
            continue
        problem, rows = None, []
        try:  # with no connection open while the pages are read
            rows = read(source, fetcher, today)
            check_against_stored(rows, before, today.isoformat())
        except BadRead as exc:
            problem = str(exc)
        with get_conn() as conn:
            if problem:
                print(f"::warning title=Small sports not updated::{source}: {problem}; its last good rows stay")
            else:
                conn.execute("INSERT INTO small_sports (town_id, source_id, source_url, confirmed_at, rows) VALUES (%s, %s, %s, now(), %s) "
                             "ON CONFLICT (town_id, source_id) DO UPDATE SET source_url = EXCLUDED.source_url, confirmed_at = EXCLUDED.confirmed_at, rows = EXCLUDED.rows",
                             (TOWN, source, url, json.dumps(rows, ensure_ascii=False)))
                conn.commit()
                print(f"{source}: {len(rows)} rows")
            alert(conn, source, problem)
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
