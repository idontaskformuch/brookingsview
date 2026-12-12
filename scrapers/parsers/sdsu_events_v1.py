"""SDSU:s publika evenemangskalender (sdstate.edu/event-calendar) --
Brookings-specifik, se configs/brookings_sd.json:s "sdsu_events"-block.

KÄLLA: Drupal 11, helt server-renderad (ingen JS krävs), sidnumrerad via
?page=N (0-indexerad, 10 poster/sida), kategorifiltrerad via upprepade
category[ID]=ID-parametrar (bekräftat: fungerar både enskilt och
kombinerat som ETT ELLER-filter -- ?category[10881]=10881&category[10921]=10921
gav färre träffar än totalen men fler än en ensam kategori). Inget behov av
att hämta enskilda eventsidor -- kalenderlistan innehåller redan titel,
datum/tid, plats, kort teaser, kategori(er) och URL för varje event, se
_parse_events().

ROBOTS.TXT (verifierat 2026-08-10, live på sdstate.edu/robots.txt):
User-agent: * tillåter /event-calendar och /events/ (ingen Disallow-regel
träffar dem). ClaudeBot/anthropic-ai/Claude-Web är DÄREMOT uttryckligen
begränsade till /admissions//academics//news//programs/ (Disallow: / för
allt annat) -- men det gäller bara om anropet IDENTIFIERAR SIG som just de
namnen. Den här skrapan kör (som alla andra i den här kodbasen) under
projektets egen, ärliga User-Agent (USER_AGENT-miljövariabeln,
"brookingsview.com (kontakt: ...)"), som inte nämns alls i robots.txt och
därför faller under den generella "User-agent: *"-regeln -- INTE en
kringgående av ClaudeBot-spärren (jämför ESPN-resonemanget i
regional_sports_v1.py, där just avsiktligt UTELÄMNAD identifiering var
problemet; här är identifieringen densamma som resten av pipelinen alltid
använder, bara inte namnet "ClaudeBot").

KATEGORIER (alla 12 kategori-ID:n lästa av live 2026-08-10 från
kryssrutorna på kalendersidan): bara de fem som en vanlig läsare (inte en
SDSU-anställd) bryr sig om skrapas, se CATEGORY_WHITELIST. Uttryckligen
UTE: Workshops/Training (10941), Meetings (10916), Academic (10871),
Admissions (10876), Career/Job Fairs (10891) -- internt/administrativt
brus. Health/Wellness (10906) och Lectures/Speakers (10911) fanns som
kategorier men stod inte med i den ursprungliga prioriteringslistan --
lämnade utanför tills vidare, lätt att lägga till (bara ett ID i dicten).

EDITORIAL-OMORGANISERING (Fix Round 1, 2026-08-11): alla fem kategorier
skrapas fortfarande i EN gemensam hämtning (ingen ny källfråga), men
routas nu till TVÅ olika sidor via bucket-fältet (se migration 015):
  bucket="university"     Athletics + Camps/Conferences -> /university
  bucket="arts_culture"   Music + Special Events + Theatre/Dance -> /events
                          (taggade "Arts & Culture" där, se events.astro)
Museum-/trädgårdsvenues (South Dakota Art Museum, McCrory Gardens) tvingas
till arts_culture via platsnamn (_ARTS_VENUE_KEYWORDS) oavsett kategori-ID
-- verifierat live att båda redan ligger under Special Events (alltså
redan arts_culture ändå), men regeln är ett medvetet skyddsnät om ett
framtida museum-/trädgårdsevent skulle taggas annorlunda.

ARTS & CULTURE-KLUSTRET (2026-08-11): fyra venues -- South Dakota Art
Museum, South Dakota Agricultural Heritage Museum, McCrory Gardens, Oscar
Larson Performing Arts Center -- har event som INTE alltid faller inom de
fem whitelistade kategorierna (t.ex. Ag Heritage Museums "Make & Take
Monday" är taggad Workshops/Training, som annars är helt uteslutet). I
stället för att bredda hela kategori-whitelisten (skulle dra in mängder av
internt/administrativt Workshops/Training-brus) hämtas dessa fyra venues
SEPARAT via kalenderns "Areas/Departments"-filter (en egen, ren dropdown,
skild från Category-kryssrutorna) -- se _ARTS_VENUE_DEPARTMENTS. Verifierat
live 2026-08-11: department-filtret är en <select name="departments">,
alltså EN värde åt gången (inte en kryssruteuppsättning som category), så
varje venue hämtas i en egen sidnumrerad hämtning. Resultatstorlek per
venue (live 2026-08-11): Art Museum 1, Ag Heritage Museum 3, McCrory
Gardens 17, Oscar Larson 139 (!) -- Oscar Larson har på riktigt en hel
säsongs volym, se max_pages_per_department för hur det begränsas.

Dedup mellan de två hämtningsvägarna (kategori-whitelist vs. venue-
department) sker automatiskt via samma seen_ids-mekanism i parse() --
samma event (t.ex. en Oscar Larson-konsert taggad Music, som alltså redan
täcks av kategori-hämtningen OCH venue-hämtningen) får samma
occurrence_key (href+starttid) oavsett vilken hämtning som råkade hitta
den först, så den räknas bara en gång.

BORTFILTRERING AV ICKE-PUBLIKT BRUS (Fix Round 1): även inom de skrapade
kategorierna finns interna poster ingen allmän läsare bryr sig om --
verifierat live: "Nursing Induction Ceremony" (x4 samma dag) vars EGEN
teaser säger "Public Calendar Includes Faculty, Staff & Students Invite
Only", och pensionsmottagningar ("Dudash Retirement Reception", "Bob's
Retirement Reception"). is_filtered/filter_reason flaggar dessa
deterministiskt (nyckelordsmatchning, ingen AI -- se _filter_reason(),
samma "flagga i stället för att kasta"-princip som is_closure i
school_alerts_v1.py) så frontend kan hoppa över dem utan att posten
försvinner ur tabellen -- justerbart senare utan omskrapning.

SIDGRÄNS: ~233 events matchar whitelisten av totalt ~481 -- listan är
redan datumsorterad stigande (dagens datum -> framåt), så bara de första
sidorna (max_pages i configen) hämtas. "This week/coming up"-vyerna behöver
inte events sex månader fram, och en lägre gräns håller nere antalet
HTTP-anrop mot en källa utan egen nyckel/kvot men ändå värd att vara
sansad mot.

DEDUP/UPPDATERING: ett event kan legitimt uppdateras (ändrad tid, inställt,
ny lokal) för SAMMA post -- samma resonemang som regional_sports_v1.py,
till skillnad från t.ex. jobs_v1.py (append-only).
"""
from __future__ import annotations

import os
import re
from datetime import date, datetime, timedelta
from zoneinfo import ZoneInfo

from bs4 import BeautifulSoup
import requests

from db.db import content_hash
from scrapers.base_parser import BaseParser, FetchResult
from scrapers.user_agent import user_agent

_BASE_URL = "https://www.sdstate.edu/event-calendar"
_RESULTS_PER_PAGE = 10

# label -> kategori-ID, läst live av kryssrutorna på /event-calendar
# 2026-08-10 (edit-category-<ID>). Bara de fem som är reader-facing tas med
# -- se moduldocstring för de uteslutna.
CATEGORY_WHITELIST: dict[str, str] = {
    "10881": "Athletics",
    "10921": "Music",
    "10931": "Special Events",
    "10936": "Theatre/Dance",
    "10896": "Camps/Conferences",
}

# label -> vilken sida eventet routas till, se moduldocstring
# "EDITORIAL-OMORGANISERING".
BUCKET_MAP: dict[str, str] = {
    "Athletics": "university",
    "Camps/Conferences": "university",
    "Music": "arts_culture",
    "Special Events": "arts_culture",
    "Theatre/Dance": "arts_culture",
}

# platsnamn som tvingar arts_culture oavsett kategori -- skyddsnät för
# museum-/trädgårdsevent utan en egen ren kategori-ID, se moduldocstring.
_ARTS_VENUE_KEYWORDS = (
    "south dakota art museum",
    "agricultural heritage museum",
    "mccrory gardens",
    "oscar larson",
)

# label -> department-ID, läst live av kalenderns "Areas/Departments"-
# dropdown (<select name="departments">) 2026-08-11. Se moduldocstring
# "ARTS & CULTURE-KLUSTRET" för varför dessa fyra venues hämtas separat
# i stället för att bredda kategori-whitelisten.
_ARTS_VENUE_DEPARTMENTS: dict[str, str] = {
    "262866": "South Dakota Art Museum",
    "262871": "South Dakota Agricultural Heritage Museum",
    "261506": "McCrory Gardens",
    "261561": "Oscar Larson Performing Arts Center",
}

# Nyckelordsmatchning mot titel+teaser -- exakta fraser, inte lösa ord, för
# att INTE råka fånga legitima publika event som bara nämner "faculty" eller
# "invited" i förbigående (verifierat mot riktig data: "Dr. Anna DeGraff
# Faculty Recital" och "CAFES Block Party" -- "...Faculty and Staff... are
# invited to attend" -- ska INTE fastna, till skillnad från "Faculty, Staff &
# Students Invite Only").
_INVITE_ONLY_RE = re.compile(
    r"invite[\s-]only|invitation[\s-]only|by invitation|faculty,\s*staff",
    re.IGNORECASE,
)
_RETIREMENT_RE = re.compile(r"retirement reception", re.IGNORECASE)

_SD_TZ = ZoneInfo("America/Chicago")

_MONTH_DAY_RE = re.compile(r"^[A-Za-z]{3}$")


# Hobo Day Committee / Hobo Week programming (Bum Over, Rally at the Rails, Bum
# Fire, HOBO Bingo, Bum Alum Social, ...) is SDSU campus life. SDSU files it under
# the generic "Special Events" category, which BUCKET_MAP sends to arts_culture
# (right for recitals and exhibits, wrong for a student homecoming tradition), so
# it is recognised by name and kept on the campus (university) side.
_CAMPUS_TRADITION_RE = re.compile(
    r"\bhobo\b|\bhdc\b|\bbum[\s-]+(?:over|fire|alum|a[\s-]*meal)\b", re.IGNORECASE,
)


def _bucket_for(primary_category: str | None, location: str | None, title: str | None = None) -> str:
    if title and _CAMPUS_TRADITION_RE.search(title):
        return "university"
    loc_low = (location or "").lower()
    if any(kw in loc_low for kw in _ARTS_VENUE_KEYWORDS):
        return "arts_culture"
    return BUCKET_MAP.get(primary_category, "university")


def _filter_reason(title: str, teaser: str | None) -> str | None:
    """Deterministisk (ingen AI) -- se moduldocstring "BORTFILTRERING"."""
    if _RETIREMENT_RE.search(title):
        return "retirement_reception"
    haystack = f"{title} {teaser or ''}"
    if _INVITE_ONLY_RE.search(haystack):
        return "invite_only"
    return None


class SdsuEventsParser(BaseParser):
    table = "sdsu_events"
    platform = "sdsu_event_calendar"
    # Se moduldocstring: ett event uppdateras (tid/lokal/inställt) för SAMMA
    # post i stället för att vara oföränderlig källdata.
    conflict_columns = ("town_id", "external_event_id")
    update_columns = ["title", "teaser", "location", "starts_at", "ends_at",
                       "categories", "primary_category", "bucket", "is_filtered",
                       "filter_reason", "raw_data", "content_hash"]

    def _headers(self) -> dict:
        return {"User-Agent": user_agent(self.town_id)}

    def fetch(self) -> FetchResult:
        max_pages = int(self.source_cfg.get("max_pages", 6))
        category_params = [("category[%s]" % cid, cid) for cid in CATEGORY_WHITELIST]
        pages_html = self._fetch_paginated(category_params, max_pages)

        # Arts & Culture-klustret (se moduldocstring): fyra venues hämtas
        # SEPARAT via departments-filtret, eftersom deras event inte alltid
        # ligger i de fem whitelistade kategorierna. Egen, lägre sidgräns --
        # Oscar Larson ensam har ~139 träffar totalt (en hel säsong), och
        # "This week/coming up" behöver bara de närmaste, inte allt.
        dept_max_pages = int(self.source_cfg.get("max_pages_per_department", 3))
        for dept_id in _ARTS_VENUE_DEPARTMENTS:
            pages_html += self._fetch_paginated([("departments", dept_id)], dept_max_pages)

        self._pages_html = pages_html
        raw = "\n<!-- PAGE BREAK -->\n".join(pages_html).encode("utf-8")
        return FetchResult(raw=raw, content_type="text/html",
                           url=f"{_BASE_URL}?{'&'.join(f'{k}={v}' for k, v in category_params)}",
                           http_code=200)

    def _fetch_paginated(self, base_params: list[tuple[str, str]], max_pages: int) -> list[str]:
        pages: list[str] = []
        for page in range(max_pages):
            params = list(base_params) + [("page", str(page))]
            r = requests.get(_BASE_URL, params=params, headers=self._headers(), timeout=20)
            r.raise_for_status()
            pages.append(r.text)
            if len(_extract_event_blocks(r.text)) < _RESULTS_PER_PAGE:
                break  # sista sidan
        return pages

    def parse(self, fetched: FetchResult) -> list[dict]:
        pages_html = getattr(self, "_pages_html", None)
        if pages_html is None:
            pages_html = fetched.raw.decode("utf-8").split("\n<!-- PAGE BREAK -->\n")

        rows: list[dict] = []
        seen_ids: set[str] = set()
        today = datetime.now(_SD_TZ).date()
        for html in pages_html:
            for block in _extract_event_blocks(html):
                row = _parse_event_block(block, today)
                if row and row["external_event_id"] not in seen_ids:
                    seen_ids.add(row["external_event_id"])
                    rows.append(row)
        apply_hobo_week(rows)
        return rows


HOBO_WEEK_DAYS = 6  # Hobo Week runs the 6 days before Hobo Day itself
_HOBO_COMMITTEE_RE = re.compile(r"hobo day committee|\bhdc\b", re.IGNORECASE)


def _local_date(dt):
    if dt is None:
        return None
    return dt.astimezone(_SD_TZ).date() if dt.tzinfo else dt.date()


def hobo_day_date(rows: list[dict]):
    """The Hobo Day date, derived from the calendar itself: the first Saturday on
    or after the latest Hobo Day Committee (HDC) item. The committee's events run
    Monday to Friday of Hobo Week and Hobo Day is the Saturday that follows, so no
    yearly date has to be kept in config. None when no committee item is listed."""
    dates = [d for d in (_local_date(r.get("starts_at")) for r in rows
                         if _HOBO_COMMITTEE_RE.search(r.get("title") or "")) if d]
    if not dates:
        return None
    last = max(dates)
    return last + timedelta(days=(5 - last.weekday()) % 7)


def apply_hobo_week(rows: list[dict]) -> None:
    """SDSU files everything during Hobo Week under "Special Events", which
    BUCKET_MAP sends to arts_culture. Inside Hobo Week (HOBO_WEEK_DAYS before Hobo
    Day through Hobo Day itself) those are campus events -- Trustees dinner, UPC
    shows, the Saturday-night concert -- so they move to the campus bucket,
    whatever venue keyword would otherwise have pulled them into arts."""
    day = hobo_day_date(rows)
    if day is None:
        return
    start = day - timedelta(days=HOBO_WEEK_DAYS)
    for r in rows:
        d = _local_date(r.get("starts_at"))
        if d and start <= d <= day and r.get("primary_category") == "Special Events":
            r["bucket"] = "university"


def _extract_event_blocks(html: str) -> list:
    soup = BeautifulSoup(html, "html.parser")
    return soup.select("div.event-calendar-event")


YEARLESS_GRACE_DAYS = 30  # owner 12 Dec 2026: a year-less date more than ~30 days past is next year's


def resolve_year(month: int, day: int, today: date, not_before: tuple[int, int] | None = None) -> int:
    """The year of a date given without one: its first occurrence on or after today - YEARLESS_GRACE_DAYS, and not more than
    YEARLESS_GRACE_DAYS before `not_before` (year, month), the month the event's URL starts in. The URL floor gets the same grace:
    the URL month can be a day late (rows 79 "Dr. Anna DeGraff Faculty Recital" 31 Aug under /events/2026/09/, 19945 "Elijah Hoey
    Senior Recital" 30 Nov under /events/2026/12/). ValueError for a day that does not exist (e.g. Feb 30)."""
    floor = today - timedelta(days=YEARLESS_GRACE_DAYS)
    if not_before:
        floor = max(floor, date(not_before[0], not_before[1], 1) - timedelta(days=YEARLESS_GRACE_DAYS))
    for year in (floor.year, floor.year + 1, floor.year + 2):  # +2: 29 Feb
        try:
            if date(year, month, day) >= floor:
                return year
        except ValueError:
            continue
    raise ValueError(f"no year for {month}/{day}")


def _parse_event_block(block, today: date | None = None) -> dict | None:
    link_el = block.select_one(".sds-ec__date-item--title a")
    if not link_el or not link_el.get("href"):
        return None
    href = link_el["href"]
    title = link_el.get_text(" ", strip=True)

    # "/events/2026/08/home-soccer": the date block has no year ("Aug" + "10"). The URL's year/month is when the event (or a
    # series) STARTS, not the occurrence's year: Garden Glow /events/2026/12/ lists "Jan 2" for 2 Jan 2027, stored as 2 Jan 2026
    # until 12 Dec 2026 (rows 29612-29613, 29775-29777). The year is resolve_year()'s: the next occurrence, never before the URL month.
    m = re.match(r"^/events/(\d{4})/(\d{2})/", href)
    if not m:
        return None
    url_ym = (int(m.group(1)), int(m.group(2)))

    month_el = block.select_one(".sds-ec__date-item--month")
    day_el = block.select_one(".sds-ec__date-item--day")
    month_txt = month_el.get_text(strip=True) if month_el else None
    day_txt = day_el.get_text(strip=True) if day_el else None
    year = url_ym[0]
    if month_txt and day_txt and _MONTH_DAY_RE.match(month_txt) and day_txt.isdigit():
        try:
            month_no = datetime.strptime(month_txt[:3], "%b").month
            year = resolve_year(month_no, int(day_txt), today or datetime.now(_SD_TZ).date(), not_before=url_ym)
        except ValueError:
            pass  # _combine() rejects the same bad month/day and leaves starts_at None

    time_el = block.select_one(".sds-ec__date-item--time")
    time_txt = re.sub(r"\s+", " ", time_el.get_text(" ", strip=True)) if time_el else ""
    starts_at, ends_at, location = _parse_time_block(time_txt, year, month_txt, day_txt)

    body_el = block.select_one(".sds-ec__date-item--body")
    teaser = body_el.get_text(" ", strip=True) if body_el else ""

    categories = [a.get_text(strip=True) for a in block.select(".sds-ec__date-item--tags a")]
    primary_category = next((c for c in categories if c in CATEGORY_WHITELIST.values()), None)
    bucket = _bucket_for(primary_category, location, title)
    filter_reason = _filter_reason(title, teaser)

    # VIKTIGT: URL:en ensam är INTE ett stabilt dedup-nyckel -- verifierat
    # live 2026-08-10 att SDSU återanvänder samma slug (t.ex.
    # "/events/2026/08/home-soccer") som generisk landningssida för FLERA
    # olika matcher på olika datum ("Soccer vs Manitoba" 13 aug, "Soccer vs
    # Moorhead" 16 aug, ...). Sluggen + starttid tillsammans identifierar
    # den faktiska förekomsten, precis som spec-dokumentet förutsåg
    # ("date+title if URL isn't stable across recurring instances").
    occurrence_key = f"{href}#{starts_at.isoformat() if starts_at else day_txt}"

    return {
        "external_event_id": occurrence_key,
        "title": title,
        "teaser": teaser or None,
        "location": location,
        "starts_at": starts_at,
        "ends_at": ends_at,
        "categories": categories,
        "primary_category": primary_category,
        "bucket": bucket,
        "is_filtered": filter_reason is not None,
        "filter_reason": filter_reason,
        "event_url": f"https://www.sdstate.edu{href}",
        "source": "sdsu_event_calendar",
        "raw_data": {"title": title, "time_text": time_txt, "teaser": teaser, "categories": categories},
        "content_hash": content_hash("sdsu_event", occurrence_key, title, time_txt, location),
    }


def _parse_time_block(time_txt: str, year: int, month_txt: str | None, day_txt: str | None):
    """"7:00 p.m. - 9:00 p.m., Outdoor Areas — Athletics" -> (starts_at, ends_at, location).

    Platsen är ALLT efter det sista kommat -- kan i sig innehålla ett
    bindestreck (t.ex. "Outdoor Areas — Athletics"), så delningen görs på
    " - " FÖRE första kommat, inte generellt över hela strängen.
    """
    location = None
    starts_at = ends_at = None

    if "," in time_txt:
        time_part, location = time_txt.split(",", 1)
        location = location.strip() or None
    else:
        time_part = time_txt

    if month_txt and day_txt and _MONTH_DAY_RE.match(month_txt) and day_txt.isdigit():
        parts = [p.strip() for p in time_part.split(" - ")]
        start_str = parts[0] if parts else None
        end_str = parts[1] if len(parts) > 1 else None
        starts_at = _combine(year, month_txt, day_txt, start_str)
        ends_at = _combine(year, month_txt, day_txt, end_str)

    return starts_at, ends_at, location


def _combine(year: int, month_txt: str, day_txt: str, time_str: str | None):
    if not time_str:
        return None
    try:
        clock = datetime.strptime(time_str.replace(".", ""), "%I:%M %p")
    except ValueError:
        return None
    try:
        date_part = datetime.strptime(f"{year} {month_txt} {day_txt}", "%Y %b %d")
    except ValueError:
        return None
    return datetime(date_part.year, date_part.month, date_part.day,
                     clock.hour, clock.minute, tzinfo=_SD_TZ)
