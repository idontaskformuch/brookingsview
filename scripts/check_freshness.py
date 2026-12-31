"""Watchdog: fails loudly (red X + one GitHub issue per stale item) when a data job that is meant to run on its own has stopped.
Owner 2026-12-03 (3): the run is red only for a NEW finding; a finding an open issue already tracks gives a green run with a
"still open #N" line (run_exit). The alert channel (one alert, a daily reminder, one "resolved") is unchanged. A sport source that has
never succeeded gets 48 hours from its config "added" before "never" is a finding.

The scrape watchdog (check_scrape_liveness.py) covers the twice-daily scrape. This one covers the rest, each with its own check id so the
issues are independent (qa/report.py `scope_checks`: a run of this script only ever opens/closes ops.*-freshness / token issues):

  ops.sport-freshness    sport_sources_health.last_success per ACTIVE sports source (configs sports.enabled or sports.collect)        26 h  (one daily run, 17:00 UTC)
  ops.sport-warning      a `warning:` in sport_sources_health.last_error (a page skipped, a guard that held rows back) that has lasted > 3 days
                         unchanged; the source still counts as fresh, so only this check shows a sport page that fails every day
  ops.ical-empty         one events feed answered 200 with an empty body in every 'ok' events run (scrape_runs.docs_last_error) for > 3 days;
                         the run stays ok and the per-town events staleness (MAX(created_at) over all feeds) cannot see one silent feed
  ops.weather-freshness  weather_snapshots, newest row per town, payload->>'fetched_at' (written every whole hour)    3 h
  ops.alerts-freshness   dispatcher_heartbeat job 'alerts' per town (written by the Worker after each good 15-min fetch) 2 h
  ops.safety-freshness   dispatcher_heartbeat job 'safety' per safety town (wildfire + air quality)                    3 h
  ops.evening-register-freshness  evening_register_* per town with a register: too few venues with a valid rule, or no venue check for 9 days
                         (owner 2026-11-08: Glasgow < 4, Broomfield < 1; a dated rule counts 8 days, a recurring one 36)
  ops.token-expiry       the cron-dispatcher's GITHUB_TOKEN runs out: an issue opens TOKEN_WARN_DAYS before TOKEN_EXPIRES
  ops.evening-register-cutoff  a venue whose latest register check had a model reply cut off at max_tokens: issue only (the refresh run
                         alerts itself and links to this issue; it also runs this check right after itself)
  ops.hours-verified     a place with opening hours whose verified_date is older than HOURS_WARN_DAYS (35), or missing: the site hides
                         hours older than 45 days (placeStaleness.hoursDays), so a missed monthly facility-hours run shows 10 days early
  ops.school-calendar-freshness  a school-calendar snapshot (Brookings /school-calendar/, Broomfield's district rows) whose latest known
                         no-school day is less than 30 days away or past, or whose school year has ended: "kör scripts/refresh_school_calendar.py"
  ops.hours-manual-expiring  a place whose hours were entered by hand (verification_method 'manual': no job re-reads it) that the site
                         hides within MANUAL_EXPIRY_DAYS (14), or already hides; one issue per town (owner 2026-12-01, issue #21)
  ops.contact-mail-failed  a contact-form message whose notification email failed (contact_messages.email_status 'failed'), so nobody was told
                         about it: town, row id and time only (the issue is public), one issue per town (owner 2026-12-23)

Runs on GitHub's own schedule (.github/workflows/freshness-check.yml), not from the Worker: a dead Worker must not silence its own alarm.
The `events` table cannot show alerts liveness (rows are written only when a warning changes); hence the heartbeat table (migration 069).

Usage:
    python -m scripts.check_freshness                  # everything
    python -m scripts.check_freshness --only sport weather
"""
from __future__ import annotations

import argparse
import json
import os
import re
import sys
from datetime import date, datetime, timedelta, timezone
from pathlib import Path

from db.db import get_conn
from qa.report import fingerprint, report_tracked
from scrapers.alert_state import reconcile
from scrapers.alerts import send_alert
from scrapers.event_sources import EMPTY_BODY_PREFIX

ROOT = Path(__file__).resolve().parent.parent

# The cron-dispatcher's GITHUB_TOKEN (fine-grained PAT, Actions: write) expires on this date (recorded 2026-10-21, one year). Change it here
# when the token is renewed; tests/test_freshness.py pins the arithmetic.
TOKEN_EXPIRES = date(2027, 10, 21)
TOKEN_WARN_DAYS = 30  # the issue opens on 2027-09-21

LIMIT_HOURS = {"sport": 26, "weather": 3, "alerts": 2, "safety": 3}
SPORT_WARNING_DAYS = 3
ICAL_EMPTY_DAYS = 3
ICAL_EMPTY_LOOKBACK_DAYS = 14  # runs read per town; a feed empty for the whole window reports "14.0 days"
CHECK_ID = {"sport": "ops.sport-freshness", "sportwarn": "ops.sport-warning", "icalempty": "ops.ical-empty", "weather": "ops.weather-freshness", "alerts": "ops.alerts-freshness",
            "safety": "ops.safety-freshness", "register": "ops.evening-register-freshness", "token": "ops.token-expiry",
            "hours": "ops.hours-verified", "registercut": "ops.evening-register-cutoff",
            "manualexpiry": "ops.hours-manual-expiring", "schoolcal": "ops.school-calendar-freshness",
            "contactmail": "ops.contact-mail-failed"}
# Checks that only open/close an issue: the job that finds the problem already sends its own alert (scripts/refresh_evening_register.py
# alert_cut_off), so notify() would be a second alert for the same problem.
ISSUE_ONLY_CHECKS = {"ops.evening-register-cutoff"}
FRESHNESS_CHECKS = set(CHECK_ID.values())

# Which towns the Worker runs each job for. Mirrors cron-dispatcher/src/{alerts,weather,safety}/towns.ts
# (tests/test_freshness.py fails when they drift apart). Safety is only Moreno Valley and Broomfield.
WEATHER_TOWNS = ["brookings_sd", "moreno_valley_ca", "broomfield_co", "chicago_il", "glasgow", "greater_manchester"]
ALERT_TOWNS = ["brookings_sd", "moreno_valley_ca", "broomfield_co", "chicago_il", "glasgow", "greater_manchester"]
SAFETY_TOWNS = ["moreno_valley_ca", "broomfield_co"]
ALL_TOWNS = ["brookings_sd", "moreno_valley_ca", "broomfield_co", "glasgow"]
TOKEN_TOWN = "dispatcher"  # the token finding belongs to no town
# Whose issues a clean run may close: every town with a config. ALL_TOWNS (the towns of the older checks) lacks Chicago and Manchester, so an
# alerts or contact-mail issue of theirs would never have closed (found 23 Dec 2026).
REPORT_TOWNS = {p.stem for p in (ROOT / "configs").glob("*.json")} | {TOKEN_TOWN}

# Evening register (scripts/refresh_evening_register.py, weekly Monday 11:00 UTC). The site shows a dated rule while it was confirmed <= 7 days
# ago and a recurring one <= 35 (migration 064); the check adds a day of margin to each, because the Monday run lands exactly on the 7-day edge
# and would otherwise open an issue every week. Minimums are the owner's (2026-11-08); baseline then: Glasgow 7 venues with rules, Broomfield 1.
REGISTER_MIN_VENUES = {"glasgow": 4, "broomfield_co": 1}
REGISTER_DATED_DAYS = 8
REGISTER_RECURRING_DAYS = 36
REGISTER_CHECK_MAX_DAYS = 9
REGISTER_PATTERN = "evening-register"  # both findings of a town share it, so they land in one issue

# Opening hours (owner 2026-11-25): the site hides a place's hours once verified_date is more than 45 days old
# (site/src/lib/place-hours.ts isPastStalenessThreshold, SiteConfig.placeStaleness.hoursDays default 45). The facility-hours workflow
# re-reads its sources monthly (first week); an issue at 35 days leaves 10 days to notice and re-run a missed month.
HOURS_WARN_DAYS = 35
HOURS_HIDDEN_DAYS = 45
HOURS_PATTERN = "hours-verified"  # every place of a town in one issue
# Owner 2026-12-01 (issue #21): a hand-entered row (verification_method 'manual') is re-read by no job, so the 35-day warning alone
# leaves it to fall off the site. A separate issue from 14 days before the site hides it (day HOURS_HIDDEN_DAYS + 1).
MANUAL_EXPIRY_DAYS = 14
MANUAL_METHOD = "manual"
MANUAL_PATTERN = "hours-manual"


def is_stale(last: datetime | None, now: datetime, max_hours: float) -> bool:
    """True when there is no success at all or the newest one is older than max_hours. Pure, so it is tested without a DB."""
    return last is None or now - last > timedelta(hours=max_hours)


def age_text(last: datetime | None, now: datetime) -> str:
    return "never" if last is None else f"{(now - last).total_seconds() / 3600:.1f} h ago"


def sport_sources(configs_dir: Path = ROOT / "configs") -> list[tuple[str, str]]:
    """(town_id, source_id) for every source of every town whose config has sports.enabled or sports.collect; source_id as sports/runner.py names it."""
    out: list[tuple[str, str]] = []
    for town in ALL_TOWNS:
        block = json.loads((configs_dir / f"{town}.json").read_text(encoding="utf-8")).get("sports") or {}
        if block.get("enabled") is True or block.get("collect") is True:
            out += [(town, f"{s['adapter']}:{s.get('program', '*')}") for s in block.get("sources", [])]
    return out


NEW_SOURCE_GRACE_HOURS = 48   # owner 2026-12-03 (3), point 3 (B)


def sport_source_added(configs_dir: Path = ROOT / "configs") -> dict[tuple[str, str], datetime]:
    """(town_id, source_id) -> when the source was added, from the source's own "added" ("YYYY-MM-DD", read as 00:00 UTC, or an ISO
    timestamp) in configs/<town>.json sports.sources. A source without "added" is an old one: no grace."""
    out: dict[tuple[str, str], datetime] = {}
    for town in ALL_TOWNS:
        block = json.loads((configs_dir / f"{town}.json").read_text(encoding="utf-8")).get("sports") or {}
        for s in block.get("sources", []):
            if s.get("added"):
                ts = datetime.fromisoformat(str(s["added"]))
                out[(town, f"{s['adapter']}:{s.get('program', '*')}")] = ts if ts.tzinfo else ts.replace(tzinfo=timezone.utc)
    return out


def in_new_source_grace(last: datetime | None, added: datetime | None, now: datetime) -> bool:
    """True while a source that has NEVER succeeded was added less than NEW_SOURCE_GRACE_HOURS ago: its "never" is not a finding yet
    (owner 2026-12-03 (3), B: the Glasgow 16-17 Nov and Brookings 9 Nov reds were sources that had not had their first run). Pure."""
    return last is None and added is not None and now - added < timedelta(hours=NEW_SOURCE_GRACE_HOURS)


def register_towns(configs_dir: Path = ROOT / "configs") -> list[str]:
    """Towns whose config has a venue register (evening_register.venues), in ALL_TOWNS order."""
    return [t for t in ALL_TOWNS if (json.loads((configs_dir / f"{t}.json").read_text(encoding="utf-8")).get("evening_register") or {}).get("venues")]


def valid_register_venues(rows: list[tuple], now: datetime) -> set[str]:
    """venue_id of every venue with at least one rule (venue_id, kind, last_confirmed_at) inside its margin. Pure, so it is tested without a DB."""
    days = {"dated": REGISTER_DATED_DAYS, "recurring": REGISTER_RECURRING_DAYS}
    return {venue for venue, kind, confirmed in rows if kind in days and confirmed is not None and now - confirmed <= timedelta(days=days[kind])}


def register_findings(town: str, valid: int, last_check: datetime | None, now: datetime) -> list[dict]:
    """Up to two findings (too few venues with a valid rule; no venue check lately) with the same check id and pattern, so one issue."""
    base = {"check": CHECK_ID["register"], "town": town, "pattern": REGISTER_PATTERN, "path": f"/{town}/{REGISTER_PATTERN}"}
    out: list[dict] = []
    minimum = REGISTER_MIN_VENUES[town]
    if valid < minimum:
        out.append({**base, "message": f"only {valid} venue(s) have a valid register rule (minimum {minimum}; a dated rule counts {REGISTER_DATED_DAYS} days, "
                                       f"a recurring one {REGISTER_RECURRING_DAYS}). Check the evening-register workflow run and evening_register_venues.status_reason."})
    if last_check is None or now - last_check > timedelta(days=REGISTER_CHECK_MAX_DAYS):
        out.append({**base, "message": f"last venue check {age_text(last_check, now)} (limit {REGISTER_CHECK_MAX_DAYS} days). The weekly evening-register "
                                       "workflow (Mondays 11:00 UTC, started by the dispatcher) has not written evening_register_venues."})
    return out


REGISTER_CUT_PATTERN = "evening-register-cutoff"
REGISTER_CUT_PREFIX = "cut-off reply"  # scrapers/evening_register.py CUT_OFF, first words of status_reason when a reply was cut off


def register_cut_findings(town: str, rows: list[tuple]) -> list[dict]:
    """One finding per venue whose LATEST check had a model reply cut off at max_tokens (rows: venue_id, status_reason). The issue is what
    the refresh run's alert and annotation link to (SWG3 2026-11-25: the annotation said only ".github#28", GitHub's own location for a
    ::warning:: without a file, which is no issue at all). The next weekly check rewrites status_reason, and the issue closes itself."""
    return [{"check": CHECK_ID["registercut"], "town": town, "pattern": f"{REGISTER_CUT_PATTERN}/{venue}",
             "path": f"/{town}/{REGISTER_CUT_PATTERN}/{venue}",
             "message": f"{venue}: the latest evening-register check had a cut-off model reply ({reason}). The page text is cropped to the "
                        "horizon and sent in parts (scrapers/evening_register.py crop_to_horizon, split_for_model); see the run's log."}
            for venue, reason in rows if (reason or "").startswith(REGISTER_CUT_PREFIX)]


def sport_warning_finding(town: str, source_id: str, last_error: str | None, since: datetime | None, now: datetime) -> dict | None:
    """A finding when the source's last_error is a `warning:` that first appeared more than SPORT_WARNING_DAYS ago (the store keeps the time of the
    first identical warning). Pure, so it is tested without a DB. An error ('RuntimeError: ...', 'skipped: ...') is not a warning: a failed run is
    already the freshness check's business."""
    if not last_error or not last_error.startswith("warning:") or since is None or now - since <= timedelta(days=SPORT_WARNING_DAYS):
        return None
    days = (now - since).total_seconds() / 86400
    return {"check": CHECK_ID["sportwarn"], "town": town, "pattern": source_id, "path": f"/{town}/{source_id}",
            "message": f"{source_id}: the same warning has been in sport_sources_health.last_error for {days:.1f} days (limit {SPORT_WARNING_DAYS}): "
                       f"{last_error[:300]} Part of the schedule is not being read; check the {sport_workflow(town)} workflow log."}


def _empty_feeds(text: str | None) -> set[str]:
    if not text or not text.startswith(EMPTY_BODY_PREFIX):
        return set()
    return {n.strip() for n in text[len(EMPTY_BODY_PREFIX):].split(",") if n.strip()}


def ical_empty_findings(town: str, runs: list[tuple], now: datetime) -> list[dict]:
    """runs: (started_at, docs_last_error) of the town's 'ok' events runs, oldest first. A finding per feed that answered an empty body in
    EVERY run since more than ICAL_EMPTY_DAYS ago (one run with a body restarts the count). Pure, so it is tested without a DB."""
    if not runs:
        return []
    out: list[dict] = []
    for name in sorted(_empty_feeds(runs[-1][1])):
        since = runs[-1][0]
        for started, text in reversed(runs):
            if name not in _empty_feeds(text):
                break
            since = started
        if now - since <= timedelta(days=ICAL_EMPTY_DAYS):
            continue
        days = (now - since).total_seconds() / 86400
        out.append({"check": CHECK_ID["icalempty"], "town": town, "pattern": f"events/{name}", "path": f"/{town}/events/{name}",
                    "message": f"events feed '{name}' has answered 200 with an empty body in every events run for {days:.1f} days (limit "
                               f"{ICAL_EMPTY_DAYS}); its rows are kept as they were, so new and changed events are missing. Open the feed URL "
                               f"(configs/{town}.json events.sources) and check the scrape workflow log."})
    return out


def token_findings(today: date) -> list[dict]:
    left = (TOKEN_EXPIRES - today).days
    if left > TOKEN_WARN_DAYS:
        return []
    when = f"expires in {left} days" if left > 0 else "has expired" if left < 0 else "expires today"
    return [{"check": CHECK_ID["token"], "town": TOKEN_TOWN, "pattern": "GITHUB_TOKEN", "path": "/cron-dispatcher",
             "message": f"The cron-dispatcher's GITHUB_TOKEN {when} ({TOKEN_EXPIRES.isoformat()}). Create a new fine-grained token (this repo only, "
                        "Actions: read and write), run `npx wrangler secret put GITHUB_TOKEN` in cron-dispatcher/, then update TOKEN_EXPIRES in "
                        "scripts/check_freshness.py."}]


# School calendars (owner 2026-12-05): the site's school dates are snapshots -- Brookings' /school-calendar/ (written by
# scripts/refresh_school_calendar.py) and Broomfield's district rows on /christmas/ (site/src/config/school-districts/). A finding per
# district when its latest known no-school day is less than SCHOOL_BREAK_WARN_DAYS away (or past), or the school year in the data has ended.
SCHOOL_CALENDAR_DIR = ROOT / "site" / "src" / "config" / "school-calendar"
SCHOOL_DISTRICTS_DIR = ROOT / "site" / "src" / "config" / "school-districts"
# Council term dates entered by hand (Glasgow /school-holidays/, owner 2026-12-08); a file without dates is not published and is skipped.
SCHOOL_HOLIDAYS_DIR = ROOT / "site" / "src" / "config" / "school-holidays"
SCHOOL_BREAK_WARN_DAYS = 30
SCHOOL_REFRESH_TEXT = "kör scripts/refresh_school_calendar.py"


def school_calendars(cal_dir: Path = SCHOOL_CALENDAR_DIR, districts_dir: Path = SCHOOL_DISTRICTS_DIR,
                     holidays_dir: Path = SCHOOL_HOLIDAYS_DIR) -> list[dict]:
    """One entry per district in the snapshots: town, slug, name, latest known no-school day, end of the school year (ISO dates).
    Brookings (refresh_school_calendar.py): breaks = the district's "No School ..." events, year end = the last event's end.
    Broomfield (school-districts/<town>.json, hand-read): breaks and lastDayOfSchool as written there."""
    out = []
    for p in sorted(cal_dir.glob("*.json")):
        d = json.loads(p.read_text(encoding="utf-8"))
        events = d["district"]["events"]
        off = [e["end"] for e in events if e["kind"] == "no_school"]
        out.append({"town": d["townId"], "slug": "district", "name": d["district"]["name"],
                    "last_break": max(off) if off else None, "year_end": max((e["end"] for e in events), default=None),
                    "refresh": f"{SCHOOL_REFRESH_TEXT} --town {d['townId']}"})
    for p in sorted(districts_dir.glob("*.json")):
        d = json.loads(p.read_text(encoding="utf-8"))
        for x in d["districts"]:
            out.append({"town": d["townId"], "slug": x["slug"], "name": x["name"],
                        "last_break": max((b["end"] for b in x["breaks"]), default=None), "year_end": x.get("lastDayOfSchool"),
                        # the script does not read Broomfield's districts yet: the same text, plus where the dates live
                        "refresh": f"{SCHOOL_REFRESH_TEXT} (Broomfield: läs om {x['source']['url']} och uppdatera "
                                   f"site/src/config/school-districts/{d['townId']}.json + raden på /christmas/)"})
    for p in sorted(holidays_dir.glob("*.json")) if holidays_dir.is_dir() else []:
        d = json.loads(p.read_text(encoding="utf-8"))
        entries = [e for y in d.get("years", []) for e in y.get("entries", [])]
        if not d.get("checkedOn") or not entries or d.get("approvedOn", True) is None:
            continue  # no dates yet, or not approved by the owner (Chicago): the page is not built, nothing to go stale
        # Owner 2026-12-08: the council publishes the next school year well ahead; warn from 1 May of the latest year's second
        # calendar year when the following year is not in the file (2027/28 latest -> from 2028-05-01 if 2028/29 is missing).
        latest = max(y["schoolYear"] for y in d["years"] if y.get("entries"))
        end_year = int(latest[:4]) + 1
        us = d.get("locale") == "en-US"  # the district's PDFs, read by us; Glasgow's text is pasted by the owner
        out.append({"town": d["townId"], "slug": "district" if us else "council", "name": d["authority"], "latest_year": latest,
                    "next_year": f"{end_year}{'-' if us else '/'}{str(end_year + 1)[2:]}", "next_year_due": f"{end_year}-05-01",
                    "refresh": f"läs nästa läsårs PDF från {d['source']['url']} (PoliteFetcher) och visa ägaren varje datum" if us else
                               f"be ägaren klistra in nästa läsår från {d['source']['url'].split('://', 1)[1].removeprefix('www.').rsplit('/', 1)[0]}"})
    return out


def school_calendar_summary(c: dict) -> str:
    """The log line for one entry. Two shapes (school_calendars): district snapshots carry last_break/year_end, council term-date files
    (school-holidays/<town>.json) carry latest_year/next_year/next_year_due and neither of the first two (2026-12-09 KeyError)."""
    if "next_year_due" in c:
        return f"latest school year {c['latest_year']}, next ({c['next_year']}) due by {c['next_year_due']}"
    return f"latest no-school day {c.get('last_break')}, year ends {c.get('year_end')}"


def school_calendar_findings(cals: list[dict], today: date) -> list[dict]:
    found = []
    for c in cals:
        if "next_year_due" in c:  # council term dates pasted by the owner: the only rule is the missing next school year
            if today >= date.fromisoformat(c["next_year_due"]):
                found.append({"check": CHECK_ID["schoolcal"], "town": c["town"], "pattern": f"school-calendar/{c['slug']}",
                              "path": f"/{c['town']}/school-calendar/{c['slug']}",
                              "message": f"{c['name']}: läsåret {c['next_year']} saknas i datan (senaste {c['latest_year']}); {c['refresh']}."})
            continue
        why = []
        if c["last_break"] is None:
            why.append("no no-school day in the data")
        else:
            left = (date.fromisoformat(c["last_break"]) - today).days
            if left < SCHOOL_BREAK_WARN_DAYS:
                why.append(f"latest known no-school day {c['last_break']} " + (f"is in {left} days" if left > 0 else "is today" if left == 0 else "has passed"))
        if c["year_end"] and today > date.fromisoformat(c["year_end"]):
            why.append(f"the school year in the data ended {c['year_end']}")
        if why:
            found.append({"check": CHECK_ID["schoolcal"], "town": c["town"], "pattern": f"school-calendar/{c['slug']}",
                          "path": f"/{c['town']}/school-calendar/{c['slug']}",
                          "message": f"{c['name']}: {'; '.join(why)}. {c['refresh']}."})
    return found


HOURS_SCOPE_TS = ROOT / "site" / "src" / "config" / "hours-scope.ts"


def unconfirmed_hours(path: Path = HOURS_SCOPE_TS) -> set[tuple[str, str]]:
    """(town_id, slug) of every place in UNCONFIRMED_HOURS (site/src/config/hours-scope.ts, read here so there is one list): the site
    already hides their hours as unconfirmed, so their age is not a re-verification problem (owner 2026-11-25, Broomfield Auditorium)."""
    text = path.read_text(encoding="utf-8")
    block = text[text.index("export const UNCONFIRMED_HOURS"):]
    block = block[:block.index("\n};")]
    out: set[tuple[str, str]] = set()
    town = None
    for line in block.splitlines()[1:]:
        m_town = re.match(r"^  ([a-z_]+): \{", line)
        m_slug = re.match(r"^    '([a-z0-9-]+)': \{", line)
        if m_town:
            town = m_town.group(1)
        elif m_slug and town:
            out.add((town, m_slug.group(1)))
    return out


HOURS_LINK_ONLY_TS = ROOT / "site" / "src" / "lib" / "hours-link-only.ts"


def hours_link_only(path: Path = HOURS_LINK_ONLY_TS) -> set[tuple[str, str]]:
    """(town_id, slug) of every place in HOURS_LINK_ONLY (site/src/lib/hours-link-only.ts, the one list): the site never shows their
    hours, only a link to the place's own page, so their age is not a re-verification problem (owner 2026-12-01, the SDSU museums)."""
    text = path.read_text(encoding="utf-8")
    block = text[text.index("export const HOURS_LINK_ONLY"):]
    block = block[:block.index("\n};")]
    out: set[tuple[str, str]] = set()
    town = None
    for line in block.splitlines()[1:]:
        m_town = re.match(r"^  ([a-z_]+): \{", line)
        m_slug = re.match(r"^    '([a-z0-9-]+)':", line)
        if m_town:
            town = m_town.group(1)
        elif m_slug and town:
            out.add((town, m_slug.group(1)))
    return out


def hours_skip() -> set[tuple[str, str]]:
    """Places the hours checks leave out: hours the site hides as unconfirmed, and link-only hours."""
    return unconfirmed_hours() | hours_link_only()


def hours_findings(rows: list[tuple], today: date, skip: set[tuple[str, str]] | None = None) -> list[dict]:
    """rows: (town_id, slug, verified_date, verification_method) of every place with opening hours (hours_structured or place_hours rows).
    A finding per place whose verified_date is missing or more than HOURS_WARN_DAYS before today, except the (town, slug) in `skip`
    (unconfirmed hours the site already hides). Pure, so it is tested without a DB."""
    out: list[dict] = []
    for town, slug, verified, method in rows:
        if skip and (town, slug) in skip:
            continue
        age = None if verified is None else (today - verified).days
        if age is not None and age <= HOURS_WARN_DAYS:
            continue
        when = "never verified" if age is None else f"last verified {verified.isoformat()} ({age} days ago)"
        out.append({"check": CHECK_ID["hours"], "town": town, "pattern": HOURS_PATTERN, "path": f"/{town}/{HOURS_PATTERN}/{slug}",
                    "message": f"{slug}: opening hours {when}; warn after {HOURS_WARN_DAYS} days, the site hides them after {HOURS_HIDDEN_DAYS} "
                               f"(verification_method {method or 'none'}). Check the facility-hours workflow run (reverify, brookings-catalog, briggs) "
                               "or re-verify by hand from the source."})
    return out


def manual_expiry_findings(rows: list[tuple], today: date, skip: set[tuple[str, str]] | None = None) -> list[dict]:
    """rows as hours_findings. A finding per MANUAL place whose hours the site hides within MANUAL_EXPIRY_DAYS (or already hides):
    hidden from verified_date + HOURS_HIDDEN_DAYS + 1. Pure."""
    out: list[dict] = []
    for town, slug, verified, method in rows:
        if method != MANUAL_METHOD or verified is None or (skip and (town, slug) in skip):
            continue
        hidden = verified + timedelta(days=HOURS_HIDDEN_DAYS + 1)
        left = (hidden - today).days
        if left > MANUAL_EXPIRY_DAYS:
            continue
        when = f"hidden on the site from {hidden.isoformat()} (in {left} days)" if left > 0 else f"hidden on the site since {hidden.isoformat()}"
        out.append({"check": CHECK_ID["manualexpiry"], "town": town, "pattern": MANUAL_PATTERN, "path": f"/{town}/{MANUAL_PATTERN}/{slug}",
                    "message": f"{slug}: opening hours entered by hand (verification_method manual), last verified {verified.isoformat()}; "
                               f"{when}. No job re-reads a manual row: re-verify by hand from the source and set verified_date, "
                               "or give the place a reader."})
    return out


def sport_workflow(town: str, workflows_dir: Path = ROOT / ".github" / "workflows") -> str:
    """The workflow that runs this town's sports (the file whose run line is `sports.runner --town <town>`), e.g. glasgow-sports.
    Owner 2026-12-03 (4), C4: the alert used to name brookings-sports for Glasgow's sources too."""
    for path in sorted(workflows_dir.glob("*.yml")):
        if re.search(rf"sports\.runner --town {re.escape(town)}\b", path.read_text(encoding="utf-8")):
            return path.stem
    return f"{town} sports (no workflow runs sports.runner --town {town})"


_HINT = {"sport": " Check the {workflow} workflow run and sport_sources_health.last_error.",
         "weather": " Check the cron-dispatcher Worker's logs (forecast fetch) and weather_snapshots.",
         "alerts": " Check the cron-dispatcher Worker's logs and dispatcher_heartbeat.last_error.",
         "safety": " Check the cron-dispatcher Worker's logs and dispatcher_heartbeat.last_error."}


def skip_note(reason: str | None, at: datetime | None) -> str:
    """The last recorded reason a sports source was skipped (robots.txt unreadable/refused, with its status code), for the alert text."""
    return f" Last skipped {at:%Y-%m-%d %H:%M} UTC: {reason}." if reason and at else ""


def stale_finding(kind: str, town: str, what: str, last: datetime | None, now: datetime, note: str = "") -> dict:
    return {"check": CHECK_ID[kind], "town": town, "pattern": what, "path": f"/{town}/{what}",
            "message": f"{what}: last success {age_text(last, now)} (limit {LIMIT_HOURS[kind]} h)." + note
                       + (_HINT[kind].format(workflow=sport_workflow(town)) if kind == "sport" else _HINT[kind])}


# Failed rows that are dealt with (read by hand, or tests). Add a row's id here once it has been read; until then its town's issue stays open.
# 1-3: the owner's tests of 30 Aug 2026 (compared with the known test rows 23 Dec). 13, 14: the owner's Manchester tests of 23 Dec 2026 (Resend
# key restricted to another domain).
CONTACT_FAILED_DONE = {1, 2, 3, 13, 14}
CONTACT_PATTERN = "contact-mail"  # every failed row of a town in one issue


def contact_mail_findings(rows: list[tuple]) -> list[dict]:
    """rows: (town_id, id, created_at) of contact_messages with email_status 'failed'. Nothing about the visitor is read or reported: the
    repository, and so its issues, is public. Pure."""
    return [{"check": CHECK_ID["contactmail"], "town": town, "pattern": CONTACT_PATTERN, "path": f"/{town}/{CONTACT_PATTERN}/{row_id}",
             "message": f"contact_messages row {row_id}, {at:%Y-%m-%d %H:%M} UTC: the notification email failed. Read the row in the database; "
                        "the reason is in the site Worker's logs (\"[contact] email failed\"). Then add the id to CONTACT_FAILED_DONE."}
            for town, row_id, at in rows if row_id not in CONTACT_FAILED_DONE]


def _parse_ts(value: str | None) -> datetime | None:
    if not value:
        return None
    return datetime.fromisoformat(value.replace("Z", "+00:00"))


def _skip_columns(conn, town: str, source_id: str) -> tuple[str | None, datetime | None]:
    """(last_skip_reason, last_skip_at) from migration 076; (None, None) while that migration has not run (or the row has none)."""
    try:
        conn.execute("SAVEPOINT skip_cols")
        row = conn.execute("SELECT last_skip_reason, last_skip_at FROM sport_sources_health WHERE town_id = %s AND source_id = %s", (town, source_id)).fetchone()
        conn.execute("RELEASE SAVEPOINT skip_cols")
        return (row[0], row[1]) if row else (None, None)
    except Exception:  # noqa: BLE001 -- column missing
        conn.execute("ROLLBACK TO SAVEPOINT skip_cols")
        return None, None


def collect(conn, now: datetime, only: set[str], today: date) -> tuple[list[dict], list[str]]:
    findings: list[dict] = []
    lines: list[str] = []

    def judge(kind: str, town: str, what: str, last: datetime | None, note: str = "") -> None:
        stale = is_stale(last, now, LIMIT_HOURS[kind])
        lines.append(f"  [freshness] {kind} {town}/{what}: {'STALE' if stale else 'ok'} -- {age_text(last, now)}")
        if stale:
            findings.append(stale_finding(kind, town, what, last, now, note))

    if "sport" in only:
        added = sport_source_added()
        for town, source_id in sport_sources():
            row = conn.execute("SELECT last_success FROM sport_sources_health WHERE town_id = %s AND source_id = %s", (town, source_id)).fetchone()
            last = row[0] if row else None
            if in_new_source_grace(last, added.get((town, source_id)), now):
                lines.append(f"  [freshness] sport {town}/{source_id}: ok -- never, new source (added {added[(town, source_id)].isoformat()}, "
                             f"grace {NEW_SOURCE_GRACE_HOURS} h)")
                continue
            skip = _skip_columns(conn, town, source_id)
            judge("sport", town, source_id, last, skip_note(*skip))
    if "sportwarn" in only:
        for town, source_id in sport_sources():
            row = conn.execute("SELECT last_error, last_error_at FROM sport_sources_health WHERE town_id = %s AND source_id = %s", (town, source_id)).fetchone()
            found = sport_warning_finding(town, source_id, row[0] if row else None, row[1] if row else None, now)
            lines.append(f"  [freshness] sportwarn {town}/{source_id}: {'ISSUE' if found else 'ok'}")
            if found:
                findings.append(found)
    if "icalempty" in only:
        for town in ALL_TOWNS:
            runs = conn.execute("SELECT started_at, docs_last_error FROM scrape_runs WHERE town_id = %s AND source_key = 'events' AND status = 'ok' "
                                "AND started_at > %s ORDER BY started_at", (town, now - timedelta(days=ICAL_EMPTY_LOOKBACK_DAYS))).fetchall()
            found = ical_empty_findings(town, runs, now)
            lines.append(f"  [freshness] icalempty {town}: {'ISSUE ' + ', '.join(f['pattern'] for f in found) if found else 'ok'}")
            findings += found
    if "weather" in only:
        for town in WEATHER_TOWNS:
            row = conn.execute("SELECT payload->>'fetched_at' FROM weather_snapshots WHERE town_id = %s ORDER BY observed_for DESC LIMIT 1", (town,)).fetchone()
            judge("weather", town, "weather", _parse_ts(row[0]) if row else None)
    for kind, towns in (("alerts", ALERT_TOWNS), ("safety", SAFETY_TOWNS)):
        if kind in only:
            for town in towns:
                row = conn.execute("SELECT last_ok FROM dispatcher_heartbeat WHERE town_id = %s AND job = %s", (town, kind)).fetchone()
                judge(kind, town, kind, row[0] if row else None)
    if "register" in only:
        for town in register_towns():
            rows = conn.execute("SELECT e.venue_id, e.kind, e.last_confirmed_at FROM evening_register_entries e "
                                "JOIN evening_register_venues v ON v.town_id = e.town_id AND v.venue_id = e.venue_id "
                                "WHERE e.town_id = %s AND v.status = 'ok' AND e.active", (town,)).fetchall()
            row = conn.execute("SELECT max(checked_at) FROM evening_register_venues WHERE town_id = %s", (town,)).fetchone()
            last = row[0] if row else None
            valid = len(valid_register_venues(rows, now))
            found = register_findings(town, valid, last, now)
            lines.append(f"  [freshness] register {town}: {'STALE' if found else 'ok'} -- {valid} venue(s) with a valid rule (min {REGISTER_MIN_VENUES[town]}), "
                         f"last check {age_text(last, now)}")
            findings += found
    if "registercut" in only:
        for town in register_towns():
            rows = conn.execute("SELECT venue_id, status_reason FROM evening_register_venues WHERE town_id = %s ORDER BY venue_id", (town,)).fetchall()
            cut = register_cut_findings(town, rows)
            lines.append(f"  [freshness] registercut {town}: {'ISSUE' if cut else 'ok'} -- "
                         + (", ".join(f["pattern"].split("/")[-1] for f in cut) if cut else "no cut-off reply in the latest checks"))
            findings += cut
    hour_rows = None
    if set(only) & {"hours", "manualexpiry"}:   # one read for both checks (places with opening hours)
        hour_rows = conn.execute("SELECT town_id, slug, verified_date, verification_method FROM places p WHERE hours_structured IS NOT NULL "
                                 "OR EXISTS (SELECT 1 FROM place_hours ph WHERE ph.place_id = p.id) ORDER BY town_id, slug").fetchall()
    if "hours" in only:
        rows = hour_rows
        h = hours_findings(rows, today, hours_skip())
        lines.append(f"  [freshness] hours: {len(h)} of {len(rows)} place(s) with hours verified more than {HOURS_WARN_DAYS} days ago or never"
                     + "".join(f"\n    {f['town']}: {f['message'].split(';')[0]}" for f in h))
        findings += h
    if "manualexpiry" in only:
        m = manual_expiry_findings(hour_rows, today, hours_skip())
        lines.append(f"  [freshness] manualexpiry: {len(m)} hand-entered place(s) hidden on the site within {MANUAL_EXPIRY_DAYS} days or already"
                     + "".join(f"\n    {f['town']}: {f['path'].rsplit('/', 1)[-1]}" for f in m))
        findings += m
    if "schoolcal" in only:
        cals = school_calendars()
        s = school_calendar_findings(cals, today)
        lines.append(f"  [freshness] schoolcal: {len(s)} of {len(cals)} district snapshot(s) need a refresh"
                     + "".join(f"\n    {c['town']}/{c['slug']}: {school_calendar_summary(c)}" for c in cals))
        findings += s
    if "contactmail" in only:
        rows = conn.execute("SELECT town_id, id, created_at AT TIME ZONE 'UTC' FROM contact_messages WHERE email_status = 'failed' ORDER BY id").fetchall()
        c = contact_mail_findings(rows)
        lines.append(f"  [freshness] contactmail: {len(c)} contact message(s) whose email failed" + "".join(f"\n    {f['town']}: row {f['path'].rsplit('/', 1)[-1]}" for f in c))
        findings += c
    if "token" in only:
        t = token_findings(today)
        lines.append(f"  [freshness] token: {'ISSUE' if t else 'ok'} -- expires {TOKEN_EXPIRES.isoformat()}")
        findings += t
    return findings, lines


def _alert(msg: str, towns: list[str]) -> None:
    print(f"ALERT: {msg}", file=sys.stderr)
    send_alert(msg, title=f"[{','.join(towns)}] stale data jobs")


def notify(conn, findings: list[dict], only_checks: set[str]) -> None:
    """One alert when a problem appears, one reminder a day while it lasts, one "resolved" when it is gone (scrapers/alert_state.py), per check.
    Falls back to the old alert on every run if the state cannot be kept, so an alert is never lost."""
    for check in sorted(only_checks - ISSUE_ONLY_CHECKS):
        mine =[f for f in findings if f["check"] == check]
        active = {f"freshness|{check}|{f['town']}|{f['path']}": f"{f['town']}: {f['message']}" for f in mine}
        towns = sorted({f["town"] for f in mine})
        title = f"[{','.join(towns)}] {check}" if towns else check
        if reconcile(conn, f"freshness|{check}|", active, title=title) is None and mine:
            _alert("Stale data jobs:\n  " + "\n  ".join(f"{f['check']} {f['town']}: {f['message']}" for f in mine), towns)


def _run_url() -> str:
    repo, run = os.environ.get("GITHUB_REPOSITORY"), os.environ.get("GITHUB_RUN_ID")
    return f"https://github.com/{repo}/actions/runs/{run}" if repo and run else ""


DONE_FILE_ENV = "FRESHNESS_DONE_FILE"


def mark_done() -> None:
    """Owner 2026-12-10 (alt 2): the last act of a run that got through the checks, the issue step and ntfy, whatever its exit code. The
    workflow's report step reads it: marker -> the run did its job (red for a new finding is 3 dec (3) A, not a crash) -> no workflow
    alert; no marker -> the script crashed -> the job's real status goes to ci_status_report (ntfy). No env var (a local run): nothing."""
    path = os.environ.get(DONE_FILE_ENV)
    if path:
        Path(path).write_text("done\n", encoding="utf-8")


def main() -> int:
    marker = os.environ.get(DONE_FILE_ENV)
    if marker:
        Path(marker).unlink(missing_ok=True)  # a marker from before this run never counts
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--only", nargs="+", choices=sorted(CHECK_ID), help="run just these checks (default: all)")
    args = ap.parse_args()
    only = set(args.only or CHECK_ID)
    now = datetime.now(timezone.utc)
    with get_conn() as conn:
        findings, lines = collect(conn, now, only, now.date())
        only_checks = {CHECK_ID[k] for k in only}
        notify(conn, findings, only_checks)
    print("\n".join(lines))
    tracked: dict[str, int] | None = None
    try:  # always called (also with no findings) so a fixed item closes its own issue; only this script's own check ids are in scope
        _, tracked = report_tracked(findings, scope_towns=REPORT_TOWNS, clean_to_close=2, run_url=_run_url(),
                                    scope_checks=lambda c: c in only_checks)
    except Exception as exc:  # pragma: no cover -- the red X below must never depend on GitHub's API
        print(f"  [freshness] issue reporting failed: {exc}", file=sys.stderr)
    code, still_open = run_exit(findings, tracked)
    for number, f in still_open:
        line = f"still open #{number} (no new finding): {f['check']} {f['town']} {f['pattern']}"
        print(f"  [freshness] {line}")
        summary = os.environ.get("GITHUB_STEP_SUMMARY")
        if summary:
            with open(summary, "a", encoding="utf-8") as fh:
                fh.write(f"- {line}\n")
    mark_done()
    return code


def run_exit(findings: list[dict], tracked: dict[str, int] | None) -> tuple[int, list[tuple[int, dict]]]:
    """(exit code, [(issue number, finding)] already tracked). Owner 2026-12-03 (3), A: the run is red only for a NEW finding -- one
    whose fingerprint has no open issue that already tracks it (qa/report.report_tracked; an issue that comes back after a clean run
    is new again). A finding an open issue already tracks gives a green run with a pointer to that issue. tracked=None (issues could
    not be read, or no GitHub token: a local run) keeps the old rule, red on any finding, so an alarm is never lost. The alert
    channel (notify() / scrapers/alert_state.py: one alert, one reminder a day, one "resolved") is not affected. Pure."""
    if not findings:
        return 0, []
    if tracked is None:
        return 1, []
    still_open = [(tracked[fingerprint(f)], f) for f in findings if fingerprint(f) in tracked]
    new = [f for f in findings if fingerprint(f) not in tracked]
    return (1 if new else 0), still_open


if __name__ == "__main__":
    raise SystemExit(main())
