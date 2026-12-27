/**
 * Global design constants (multi-authority A5b, owner 2026-12-12): the same for every town, so they are not in a town config. City-tunable
 * values live in the country profile / city config tiers instead. Grouped by the module that uses them; each module imports its own
 * values from here (under its old local name where that differs) and re-exports the ones it exported before, so no import changed.
 * status-tokens.mjs keeps its own WCAG ratios because plain Node (qa/web/checks.mjs) loads it; they are re-exported here by name.
 */

// ---- config/holiday-pages/title-rules.ts ----
export const HOLIDAY_TITLE_OK_MAX = 65;
export const HOLIDAY_TITLE_WARN_MAX = 70;

// ---- lib/accent-contrast.ts ----
export const MIN_ACCENT_INK_TEXT = 4.5;
export const MIN_ACCENT_NON_TEXT = 3;
export const MIN_TEXT_ON_FILLED_ACCENT = 4.5;

// ---- lib/alerts.ts ----
export const ALERT_NO_END_TTL_MS = 24 * 3_600_000;

// ---- lib/answer-facility.ts ----
export const FACILITY_TITLE_MAX = 60;
export const FACILITY_NEXT_CLOSED_DAYS = 30;

// ---- lib/build-checks.ts ----
export const BUILD_CHECK_TITLE_MAX_LENGTH = 65;
export const BUILD_CHECK_MIN_H1_WORDS = 4;
export const BUILD_CHECK_MAX_TITLE_H1_SIMILARITY = 0.8;
export const THIS_WEEK_IMAGE_COVERAGE_HORIZON_WEEKS = 8;
export const THIS_WEEK_IMAGE_COVERAGE_WARN_THRESHOLD = 4;
export const THIS_WEEK_IMAGE_COVERAGE_FAIL_THRESHOLD = 1;
export const SEASON_POOL_SHIFT_WARNING_DAYS = 30;
export const HOLIDAY_WINDOW_WARNING_DAYS = 30;
export const HOLIDAY_MIN_POOL_SIZE = 3;

// ---- lib/city-answers.ts ----
/** An answer whose sources were read more than this many days ago is shown as unconfirmed (owner 2026-11-19). */
export const UNCONFIRMED_AFTER_DAYS = 120;

// ---- lib/client/facilities-week.ts ----
/** Closed-all-day names in the digest before "+N more" (the digest-line pattern, standards.md). */
export const FACILITIES_DIGEST_MAX_CLOSED = 3;

// ---- lib/client/help-page.ts ----
export const HELP_COLLAPSE_AT = 6;

// ---- lib/client/park-sports.ts ----
/** Rows shown per section before "Show all" (standards, principle 10). */
export const PARK_SPORTS_SHOWN = 7;

// ---- lib/day-digest.ts ----
/** Categories named in a digest line, most first. */
export const DIGEST_MAX_CATEGORIES = 2;

// ---- lib/db.ts ----
export const STALLED_AFTER_DAYS = 90;

// ---- lib/election.ts ----
/** Days after the election when a page becomes noindex (spec: 30). */
export const ELECTION_NOINDEX_AFTER_DAYS = 30;
/** /election-results stays indexable with the frozen unofficial numbers until 1 December (Election Day + 28), then
 *  noindex (owner B4, 2026-11-11). astro.config.mjs mirrors this for the sitemap. */
export const ELECTION_RESULTS_INDEX_DAYS = 28;
/** Days after Election Day during which the CityStatus row points at /election-results (certification
 *  is not source-verified; matches the Worker's fetchUntil of 2026-11-30). */
export const ELECTION_RESULTS_WINDOW_DAYS = 27;

// ---- lib/evening-meta.ts ----
export const EVENING_TITLE_MAX = 60;
/** A venue name longer than this is left out of a description (it would push the others out). */
export const VENUE_MAX = 32;

// ---- lib/evening-verdict.ts ----
export const EVENING_GRACE_HOURS = 72;
export const EVENING_GRACE_BUILDS = 3;
/** Pause before the one retry of a failed live read. */
export const LIVE_READ_RETRY_MS = 5000;

// ---- lib/event-calendar.ts ----
/** Upcoming dated events read for .ics files. No town is near it (2026-11-13: 28 at most); one past it loses the link, not a file,
 *  and the build warns when the read fills it. */
export const EVENT_ICS_LIMIT = 500;

// ---- lib/event-day-view.ts ----
/** Days listed one by one on the page; later items go to `furtherOut`. */
export const EVENT_DAY_WINDOW = 7;

// ---- lib/event-entries.ts ----
export const SAME_EVENT_MINUTES = 15;

// ---- lib/event-pop.ts ----
export const EVENT_POP_RELATIVE_MAX_DAYS = 6;

// ---- lib/event-ranking.ts ----
export const VENUE_TIER_WEIGHT = 10;
export const CROSS_MATCH_WEIGHT = 5;

// ---- lib/facilities-week.ts ----
/** This many places with the same week become one row. Two stay apart: one row saved is not worth hiding a name. */
export const FACILITIES_MERGE_MIN = 3;
/** Names shown on a merged row before "+N" (owner 3 Dec: "Pioneer, Hillcrest, Larson +16"). */
export const FACILITIES_MEMBER_NAMES_SHOWN = 3;

// ---- lib/facility-page-meta.ts ----
/** How many days ahead a day calendar must cover, all with the same pattern, before its regular week is told as "Open" (owner order
 *  2026-11-26 (16) 1: four weeks). */
export const FACILITY_CALENDAR_WEEKS = 4;

// ---- lib/front-page.ts ----
/** Insight lines on the compact holiday card (Fas 1c). */
export const FRONT_MAX_CARD_INSIGHTS = 2;

// ---- lib/getting-home.ts ----
/** "Getting home" for /tonight (Glasgow): the last Subway trains and a pointer to ScotRail's planner, from official sources only.
 *  Owner 2026-10-28 (steg 3). Every block carries its source link and a "checked <date>"; a block not re-checked within
 *  GETTING_HOME_MAX_AGE_DAYS is dropped from the page rather than shown with an old date (same rule as the T5 rows).
 *
 *  Subway times: SPT's own timetable page (spt.co.uk/subway/subway-timetables/), read 2026-10-29. The page has no effective date, so
 *  the block says "check SPT before you travel" and event nights/holidays are named as exceptions.
 *  Rail: ScotRail publishes last trains per route and day, not one network-wide time, so no time is invented here; the block links
 *  the official planner. Per-route last trains need a source decision (owner). */
export const GETTING_HOME_MAX_AGE_DAYS = 30;

// ---- lib/help-view.ts ----
export const HELP_NEXT_DATES = 3;
/** Days before and after a holiday whose /help/ changes the front-page holiday lead names (help-resources Phase 3, owner 2026-12-09). */
export const HELP_HOLIDAY_DAYS = 3;
/** /help/ cards: a closure is shown when it starts at most this many days ahead. */
export const HELP_CLOSED_DAYS = 30;
/** /help/ cards: "January 1: call before you go." is shown from this many days before the holiday (owner 27 Dec 2026). */
export const HELP_CALL_FIRST_DAYS = 7;

// ---- lib/holiday-festive.ts ----
/** The empty-state rule (owner 2026-11-26 (6)): the strip is left out when fewer than this many of its days have events. */
export const MIN_STRIP_EVENT_DAYS = 3;
/** A matrix cell holds at most about this many characters ("Closed", "No trains", "Last 21:00", "10:00–20:00"); longer source text
 *  goes to a numbered footnote under the matrix (owner 2026-11-26 (6); ScotRail's "Last trains leave earlier than normal"). */
export const FESTIVE_MAX_CELL = 15;
/** MAX_CLOSED in a digest line, then "+N more". */
export const FESTIVE_MAX_CLOSED = 3;


// ---- lib/holiday-view.ts ----
/** A group longer than this shows the first FOLD_AFTER rows and the rest behind a "Show N more" toggle. */
export const HOLIDAY_FOLD_AFTER = 8;
export const HOLIDAY_MAX_INSIGHTS = 2;
/** Closures grid (Tillägg B, owner 2026-11-20): one row per place with `days`, one column per affected day (the union of the
 *  rows' days, in order). A cell is 'closed' (muted), 'hours' (bold: differs from usual) or 'usual' (a day the source does
 *  not list for that place: its usual hours, which for some places means closed that weekday, so it never says "Open").
 *  More than GRID_GROUP_AFTER places -> grouped City services / Recreation / Food & help. One "Checked" date for the
 *  grid: the newest row check, not a span. Null when no row has `days`. */
export const HOLIDAY_GRID_GROUP_AFTER = 6;
export const HOLIDAY_GRID_COMPACT_AFTER = 4;

// ---- lib/hours-spec.ts ----
/** Days of pill rows built around the build date: yesterday (a window past midnight) plus two weeks, so a page that misses a
 *  daily build or two still has a full week ahead to scan. */
export const HOURS_CLIENT_DAYS_BEFORE = 1;
export const HOURS_CLIENT_DAYS_AFTER = 14;

// ---- lib/local-day.ts ----
/** An event with a known start but no end is treated as over this long after it
 *  starts (owner rule: a passed event must never sit under Today/Tonight). */
export const DEFAULT_EVENT_MS = 3 * 3_600_000;

// ---- lib/meeting-decisions.ts ----
export const STALE_PENDING_DAYS = 60;

// ---- lib/meetings-view.ts ----
export const MEETING_MAX_ITEM_TITLE = 200;
/** Meetings per archive page (towns on the structured layout only). */
export const MEETING_ARCHIVE_PAGE_SIZE = 25;

// ---- lib/meta-description.ts ----
export const META_DESCRIPTION_MIN = 120;
/** The one meta description cap (owner 12 Dec 2026): every page type, the QA check and the audit script. Search results cut near
 *  155-160, so 155 leaves no description shown with an ellipsis. */
export const META_DESCRIPTION_MAX = 155;

// ---- lib/new-year-events.ts ----
/** Upcoming rows read: enough to reach Jan 2 from early December (the weekend page reads 200 for three days). */
export const NEW_YEAR_STORY_LIMIT = 3000;
export const NEW_YEAR_ARTS_LIMIT = 1000;

// ---- lib/news-sitemap.ts ----
export const NEWS_SITEMAP_WINDOW_HOURS = 48;

// ---- lib/noindex.ts ----
export const THIN_CONTENT_WORD_THRESHOLD = 250;
/** A facility page whose OWN text (description + services) is shorter than this is noindex: it is only fact rows (address, phone, hours).
 *  Every town (owner B9, 2026-11-16; Glasgow 28 Oct and Broomfield 4 Nov before that). Mirrored in astro.config.mjs
 *  THIN_FACILITY_MIN_OWN_WORDS; src/lib/thin-facility-mirror.test.ts fails if the two disagree. */
export const THIN_FACILITY_MIN_OWN_WORDS = 25;

// ---- lib/og.ts ----
export const OG_WIDTH = 1200;
export const OG_HEIGHT = 630;

// ---- lib/old-events.ts ----
export const PRUNE_EVENT_AFTER_DAYS = 30; // owner 2026-10-28 (was 60)

// ---- lib/open-tonight-list.ts ----
/** "closes soon" when less than this is left before closing. */
export const CLOSES_SOON_MS = 3_600_000;

// ---- lib/osm-hours.ts ----
/** A range that runs past midnight is believed only if it ends by 06:00. */
export const MAX_OVERNIGHT_END_MIN = 6 * 60;
/** Hours beyond 24:00 on the same line mean "after midnight" ("11:00-25:00" closes at 01:00), believed only up to 06:00 like an overnight range. */
export const OSM_MAX_HOUR = 30;

// ---- lib/osm-open-late.ts ----
/** A snapshot older than this gives no Open late block (owner 2026-10-29). */
export const SNAPSHOT_MAX_AGE_DAYS = 14;
export const CHECK_DATE_MAX_MONTHS = 12;
export const LAST_EDIT_MAX_MONTHS = 24;

// ---- lib/rail.ts ----
/** The main column's first screen at 1440x900 below the masthead, in rem (900 px minus the ~13rem masthead and section nav, rounded down). */
export const RAIL_FIRST_SCREEN_REM = 42;
export const RAIL_MORE_MEETINGS = 3;
/** Days shown by the weather module. One more than shown ships, so the browser can drop a day that has passed since the build. */
export const RAIL_WEATHER_DAYS = 3;

// ---- lib/restrictions.ts ----
export const RESTRICTIONS_STALE_AFTER_MS = 48 * 3600_000;

// ---- lib/safety-view.ts ----
/** The browser drops a payload this old (the endpoint is cached for a minute; a tab left open for hours must not keep showing a fire). */
export const SAFETY_PAYLOAD_MAX_AGE_MS = 15 * 60_000;
/** An air reading older than this is not shown (same as the Worker). */
export const SAFETY_AIR_MAX_AGE_MS = 3 * 60 * 60_000;

// ---- lib/sports-hub-page.ts ----
export const SPORTS_FORM_MIN = 3;

// ---- lib/sports-hub.ts ----
export const SPORTS_RESULT_DAYS = 7;

// ---- lib/sports-season.ts ----
export const SPORTS_OFF_SEASON_DAYS = 14;


// ---- lib/this-week-images.ts ----
/** Minimum pool size (per town+season) for the 60-day no-repeat rule to be
 *  sustainable FOREVER under a weekly rotation, not just lucky for a while:
 *  with N images shown once a week each, the same image repeats every N
 *  weeks. N=9 -> 63 days (>= 60, holds). N=8 -> 56 days (< 60, WILL
 *  eventually violate the rule no matter how usage history plays out) --
 *  this is a structural fact about the rotation, not a heuristic. */
export const MIN_POOL_SIZE_FOR_60_DAY_RULE = 9;
/** The brief's own stated minimum (see config/this-week-images.ts's module
 *  comment) -- a pool at or above MIN_POOL_SIZE_FOR_60_DAY_RULE but below
 *  this is mechanically safe but thinner than intended (less real variety
 *  week to week), worth a build warning, not a failure. */
export const RECOMMENDED_MIN_POOL_SIZE = 13;

// ---- lib/ticketmaster.ts ----
/** Discovery API's default quota for a Public API key is 2 requests/sec and 5000 calls/day (developer.ticketmaster.com/support/faq/, checked
 *  2026-11-08; an older version of this comment named a higher per-second figure that no longer applies). A single town fetch realistically needs 1-2 pages (size=200 per
 *  page), but every request goes through discoveryFetch() below: one shared limiter spaces ALL requests of the process at most
 *  MAX_REQUESTS_PER_SECOND apart (also when two towns' fetches run concurrently), the page count is hard-capped, and a daily counter stops
 *  fetching at DAILY_CALL_LIMIT so a runaway build can't use up the key for every other build that day. */
export const TM_PAGE_SIZE = 200;
export const TM_MAX_PAGES = 5;
export const TM_MAX_REQUESTS_PER_SECOND = 1.8; // owner 2026-11-08, under the 2/sec quota
export const TM_DAILY_CALL_LIMIT = 4500; // owner 2026-11-08, under the 5000/day quota
/** A window shorter than this that still reaches the cap is not split again (it is reported as capped instead). */
export const TM_MIN_WINDOW_MS = 6 * 60 * 60 * 1000;
/** Leaf windows per query, a backstop against a runaway split: 32 windows x 5 pages = 160 calls at most. */
export const TM_MAX_WINDOWS = 32;
/** HTTP 429, 5xx and network errors (owner 2026-12-11, after A2): up to 4 retries, 1 s, 2 s, 4 s, 8 s, each +-30 % random jitter, or
 *  the response's own Retry-After when it has one (capped at RETRY_AFTER_MAX_MS). After the last retry: a 429 fails the build
 *  (TicketmasterRateLimited: a partial list is never deployed, the previous deploy stays live). A 5xx or network error before ANY event
 *  arrived fails the build too (TicketmasterFetchFailed, owner 2026-12-12: empty event pages are worse than yesterday's build); after
 *  earlier pages/windows returned events it logs an ::error:: with the missing date range, keeps those events and the build goes on.
 *  401/403 and the daily limit are never retried. */
export const TM_RETRY_MAX = 4;
export const TM_RETRY_429_BASE_MS = 1000;
export const TM_RETRY_429_JITTER = 0.3;
export const TM_RETRY_AFTER_MAX_MS = 60_000;
/** A venue is dropped when its postcode's centroid lies more than this many times the query radius from the query centre. */
export const TM_VENUE_POSTCODE_MAX_RADIUS_FACTOR = 1.5;

// ---- lib/today-instants.ts ----
export const TODAY_SOON_MS = 3 * 86_400_000;

// ---- lib/today-shows.ts ----
/** A Ticketmaster listing has a start and no end; it counts as on for this long (the same 3 h rule as other events without an end). */
export const TM_ASSUMED_HOURS = 3;

// ---- lib/tonight-cards.ts ----
export const TONIGHT_SOON_MINUTES = 90;
export const TONIGHT_IMMINENT_MINUTES = 60;
export const TONIGHT_SURPRISE_WINDOW_MS = 3 * 3_600_000;
export const TONIGHT_WALK_MAX_MINUTES = 10;
/** Closer than this the "walk" is the same building or the same street corner: not a night out to suggest. */
export const TONIGHT_WALK_MIN_MINUTES = 2;

// ---- lib/town-numbers.ts ----
export const TOWN_NUMBERS_WEEKS = 12;
/** Spec: "3-4 tal". At most this many rows, in NUMBER_ORDER. */
export const TOWN_NUMBERS_MAX = 4;
/** Fewer rows than this and the module is not shown (a single number is not "the town in numbers"). */
export const TOWN_NUMBERS_MIN = 2;
/** Max distance of a week's successful reads from the window's median, as a share of the median (Beslut 7 tillägg). */
export const TOWN_NUMBERS_READS_MAX_DEVIATION = 0.25;

// ---- lib/traffic-earlier.ts ----
export const TRAFFIC_EARLIER_DAYS = 7;

// ---- lib/traffic-hero.ts ----
/** "Listed until" only for a closure whose source end is at least this far ahead. */
export const LISTED_UNTIL_MIN_HOURS = 48;

// ---- lib/traffic-read.ts ----
export const TRAFFIC_LAST_LISTED_MAX_DAYS = 7;

// ---- lib/traffic-verdict.ts ----
export const TRAFFIC_GRACE_HOURS = 72;
export const TRAFFIC_GRACE_READS = 3;
/** A read that started longer ago than this is out of date: no current list, not counted (lib/traffic-read.ts). */
export const TRAFFIC_READ_MAX_AGE_HOURS = 26;

// ---- lib/ui/ui-helpers.ts ----
/** Chips rule (standards: Chips): a chip needs >= 3 items, at least 2 chips must qualify, and the label never carries a number
 *  (a count would disagree with whatever header counts something else). Fewer than 2 qualifying chips -> no chip row at all. */
export const CHIP_MIN_ITEMS = 3;
export const CHIP_MIN_CHIPS = 2;

// ---- lib/ui/ui-html.ts ----
export const CHART_HOUR_COL = 56;
export const CHART_PLOT_H = 44;
export const CHART_RAIN_H = 26;
export const CHART_WET_POP = 50;
export const SPARK_W = 120;
export const SPARK_H = 28;
export const SPARK_PAD = 3;

// ---- lib/weather-model.ts ----
/** An hour counts as wet at this chance of precipitation (%) or above. */
export const WEATHER_WET_POP = 50;
/** A dry spell shorter than this many hours is "Dry until 3pm"; a wet spell further away than this is "Rain from 6pm". */
export const WEATHER_NEAR_HOURS = 6;
/** "Dry for the next N hours" is only said when the forecast covers at least this many hours. */
export const WEATHER_MIN_DRY_CLAIM_HOURS = 12;
/** The feels-like temperature is only shown when it differs from the temperature by at least this many degrees. */
export const WEATHER_FEELS_DIFF = 2;
/** A chance of precipitation under this is not printed in the day rows. */
export const WEATHER_POP_SHOWN = 10;
/** The "same weather" line needs a run this long. */
export const WEATHER_RUN_DAYS = 3;
/** "all week" is only said when the run covers at least this many days. */
export const WEATHER_ALL_WEEK_MIN_RUN_DAYS = 5;
/** The summary never contradicts the hero (owner 2026-11-21, Brookings: "Slight Chance Light Rain" over "Dry for the next 24 hours").
 *  "Dry for the next N hours" stands only when no hour has a chance of precipitation of SMALL_CHANCE_POP or more AND the hero's
 *  conditions name no precipitation. Otherwise "Small chance of rain, up to 22%": the highest hour's chance, the word from the
 *  hero's conditions (else from that hour's), rain/snow/showers/sleet. With no chance given at all the line is left out. */
export const WEATHER_SMALL_CHANCE_POP = 15;

// ---- lib/week-groups.ts ----
/** A row on several days at the same time counts as "all week" from this many days: it leaves the day blocks for the week's carousel
 *  (owner 2026-11-26 (7), principle 4: break the rhythm; a daily class is not news on each of its days). */
export const WEEK_CAROUSEL_MIN_DAYS = 3;

// ---- lib/ticketmaster.ts, lib/day-digest.ts (the browser loads the second, never the first) ----
export const SOLD_OUT_LABEL = 'Sold out';

// ---- lib/whats-on.ts ----
/** A listing that started more than this long ago is over (no end time in the Discovery API for most listings). */
export const WHATS_ON_ENDED_AFTER_MS = 3 * 3_600_000;

// ---- lib/client/area-lookup-us.ts (Chicago A9 C1) ----
/** A ZIP lists every community area holding at least this share of its area (owner 17 Dec: a ZIP spanning several areas gives a
 *  pick-list, never one guess). 1 %: 7 of 59 ZIPs give one answer, 52 a pick-list (max 8); 5 %: 13 and 46 (max 6).
 *  Owner chose 1 % on 17 Dec 2026. The table itself keeps every area from 1 %. */
export const CHICAGO_ZIP_MIN_SHARE = 0.01;

// ---- lib/status-tokens.mjs (defined there: plain Node loads it) ----
export { MIN_TEXT as STATUS_MIN_TEXT, MIN_NON_TEXT as STATUS_MIN_NON_TEXT } from './status-tokens.mjs';
