/**
 * Enda filen som pratar med databasen.
 *
 * Allt annat i site/ tar emot färdig data och behöver aldrig veta varifrån den
 * kom -- samma princip som scraper-lagret, där ingen parser vet vilken ort den
 * kör för. Vill vi byta datalager senare är det den här filen som ändras.
 *
 * Två sorters innehåll, medvetet åtskilda:
 *
 *   REDAKTIONELLT (stories)  möten, evenemang, varningar. AI-formaterade,
 *                            guardrail-validerade, en sida var.
 *   STRUKTURERAT (källtabeller)  matcher, väder, råvarupriser. Läses direkt och
 *                            renderas som tabeller och rutor -- ALDRIG som egna
 *                            sidor. 109 nästan identiska matchsidor vore precis
 *                            den "scaled content"-signal som fällde vertoq.net.
 *
 * Alla frågor filtreras på town_id från configen, så samma kod betjänar nästa
 * ort utan ändring.
 */
import type { WarmingRow, WarmingSnapshot } from './warming-centers';
import type { ParkActivity, ParkSportsSnapshot } from './park-sports';
import type { SmallSportsSource } from './small-sports';
import type { SessionSource } from './open-sessions';
import { eventsAtRegister, withRegister, type RegisterPark } from './park-register';
import { zipPointsFor } from './zip-points';
import { areaAt } from './client/area-lookup-us';
import type { LateLicense, LateLicenseSnapshot } from './city-open-late';
import type { StoredHours } from './hours-spec';
import { isCountedOccurrence, listedEventRows } from './event-occurrence.mjs';
import type { MeetingRow } from './meetings-view';
import type { RestrictionCheck } from './restrictions';
import type { CipProject, CipUpdate } from './capital-projects';
import { neon } from '@neondatabase/serverless';
import { siteConfig } from './site-config';
import { PRUNE_EVENT_AFTER_DAYS } from './old-events';
import { isSectionBuilt, linksToBuiltSection } from './sections';
import { hasTownPage } from './town-pages';
import { forCountry, formatClockCompact } from './country-profile';
import { currentSeason, type SportEventRow, type SportPhase } from './sport-events';
import { gamesFromEvents, upcomingGames } from './sport-games';
import { exportableSportEvents } from './sport-export';
import { keepSportmonksTeams } from './sportmonks-teams';
import type { HubRow } from './sports-hub';
import { townSportsBlock } from './town-sports-config';

/** Locale for calendar-date text ("Tue, October 27" vs "Tue 27 October"). Times still en-US. */
const DATE_LOCALE = forCountry(siteConfig.country, 'en-US', 'en-GB');
import { activeAlerts, isAlertActive } from './alerts';
import { pickSignGame } from './sign-game';
import { computeClosureWatchState, schoolSourceHealth, type ClosureWatchStatus, type SchoolSourceRun, type WeatherAlert } from './closure-watch';
import { schoolAlertsSourceFor } from './about-sources';
import { SHARED_CONTENT_SOURCE_TYPES } from './cross-site-canonical';
import { resolveCluster } from './clusters';
import { ownPageHref, linkTarget, publicBody } from './ai-text';
import { LIBRARY_EARLY_CLOSE } from '../config/library-early-close';
import { portalStories, PORTAL_HORIZON_DAYS, type BranchClosures, type PortalEventRecord } from './portal-events';
import { runningPortalSourceNames } from './data-portal';
import { calendarDayDiff, seriesKicker } from './time';
import { registerRuleSupported, type RegisterRow } from './evening-items';
import { registerDatesConfirmHolidays } from './register-venues';
import { isAllDay } from './local-day';
import { ELECTION_BY_TOWN } from '../config/election';
import { unconfirmedHoursSlugs } from '../config/hours-scope';
import { applyHoursLinkOnly, hoursLinkOnlySlugs, type HoursLink } from './hours-link-only';
import { readLastValid } from '../../../election-results/src/read';
import { toPublic, type PublicResults } from '../../../election-results/src/api';
import { TOWNS as ELECTION_TOWNS } from '../../../election-results/src/towns';
import { daysBetween, todayIn } from './election';
import { countVisible, helpPageHasEnough } from './help-visibility';
import { calendarDateParts } from './calendar-date';
import type { Season } from './this-week-images';
import { neutralWeekImage, pickWeekImage, recordedWeekImage } from './city-face';
import type { ImageRef } from './images';
import type { ThisWeekImage } from '../config/this-week-images';
import type { DateYMD } from './holidays';
import type { MeetingDecision } from './meeting-decisions';
import { FROZEN_EVENT_SOURCES, hiddenFrozenSlugs } from './frozen-sources.mjs';
import { hasVenueClosures, venueClosedAt } from './venue-closures';
import { buildNow, buildNowMs, pinnedNowIso } from './build-clock.mjs';
import { STALLED_AFTER_DAYS } from './constants';
import { localCopy } from './british-copy';
import { withReadCache } from './query-cache';
import { readAllPages, type TmEventRow, type TmRunRow } from './ticketmaster-store';
export { STALLED_AFTER_DAYS };

// Per-build read cache (A6 step 1, owner 12 Dec 2026; rules in lib/query-cache.ts): on in a production build only.
const sql = withReadCache(neon(import.meta.env.DATABASE_URL), import.meta.env.PROD && !process.env.VITEST);
if (import.meta.env.PROD && !process.env.VITEST && typeof process !== 'undefined' && process.on) {
  process.on('exit', () => {
    const s = sql.stats;
    if (s.calls > 0) console.log(`[db] ${s.calls} queries, ${s.sent} sent to the database, ${s.hits} from the build's read cache`);
  });
}

/** Per-build prefetch (A6 1b, owner 12 Dec 2026): a lookup that every page of one kind makes with its own key (decisions per
 *  meeting, project per matter, related stories, hours per place) reads all rows of that kind once and each page takes its share
 *  from memory. Same rule as the read cache: kept for the build only in a production build; under astro dev and vitest every call
 *  reads again. A failed load is not kept. Callers copy what they hand out, so no page can change another page's rows. */
const PER_BUILD = import.meta.env.PROD && !process.env.VITEST;
function perBuild<T>(load: () => Promise<T>): () => Promise<T> {
  let kept: Promise<T> | null = null;
  return () => {
    if (!PER_BUILD) return load();
    if (!kept) {
      const p = load();
      kept = p;
      p.catch(() => { if (kept === p) kept = null; });
    }
    return kept;
  };
}

function groupBy<R, K>(rows: R[], key: (r: R) => K): Map<K, R[]> {
  const out = new Map<K, R[]>();
  for (const r of rows) {
    const k = key(r);
    const list = out.get(k);
    if (list) list.push(r); else out.set(k, [r]);
  }
  return out;
}

/** AI_META_GATE (owner 2026-11-11): the meta of an old model-written story (generated_by 'ai:*', from before meta_only) is shown
 *  only when scripts/validate_ai_meta.py has checked it against the source row and marked it "_checked": true; otherwise the
 *  query returns NULL for it (fail closed). The marker itself is never handed to a page. Every story query that selects
 *  `meta` uses the same CASE expression; ai-meta-gate.test.ts holds them to it. */

// Härleds från siteConfig (SITE_CITY), inte en egen env-variabel -- en separat
// TOWN_ID att komma ihåg att sätta i synk med SITE_CITY är precis den sortens
// fallgrop som gör att en stads build visar en annan stads branding över en
// tredje stads data. Ett enda reglage (SITE_CITY) styr både identitet och data.
export const TOWN_ID = siteConfig.townId;

/** FROZEN_FILTER (owner 2026-11-13, lib/frozen-sources.mjs): stories from a frozen events source dated after its window are left out of
 *  every story query that can return an event, so they are neither built nor linked. One lookup per build; every such query carries
 *  `slug != ALL(${hidden}::text[])` (frozen-filter.test.ts holds them to it). The same lookup runs in astro.config.mjs for the sitemap. */
let frozenHiddenPromise: Promise<string[]> | null = null;
export function frozenHidden(): Promise<string[]> {
  const frozen = FROZEN_EVENT_SOURCES[TOWN_ID];
  if (!frozen) return Promise.resolve([]);
  frozenHiddenPromise ??= (async () => {
    const rows = (await sql`
      SELECT DISTINCT s.slug, s.occurs_at, ev.source
        FROM stories s
        JOIN events ev ON ev.town_id = s.town_id
         AND (s.slug = 'event-' || ev.id::text OR (s.slug LIKE 'event-series-%' AND ev.url = s.source_url))
       WHERE s.town_id = ${TOWN_ID} AND s.source_type = 'event' AND ev.source = ANY(${Object.keys(frozen)}::text[])
    `) as { slug: string; occurs_at: string | null; source: string }[];
    return hiddenFrozenSlugs(rows, frozen, siteConfig.timezone);
  })();
  return frozenHiddenPromise;
}

/** Everything a LIST leaves out: the frozen slugs, plus events dated on a day or at an hour their building is closed (owner 25 Dec 2026,
 *  lib/venue-closures.ts). getAllStories keeps frozenHidden: the program's own page stays built and says when it is closed. */
let listHiddenPromise: Promise<string[]> | null = null;
export function listHidden(): Promise<string[]> {
  if (!hasVenueClosures(TOWN_ID)) return frozenHidden();
  listHiddenPromise ??= (async () => {
    const rows = (await sql`
      SELECT slug, venue_raw, occurs_at
        FROM stories
       WHERE town_id = ${TOWN_ID} AND source_type = 'event' AND venue_raw IS NOT NULL AND occurs_at IS NOT NULL
    `) as { slug: string; venue_raw: string; occurs_at: string }[];
    const closed = rows.filter((r) => venueClosedAt(TOWN_ID, r.venue_raw, r.occurs_at, siteConfig.timezone)).map((r) => r.slug);
    return [...new Set([...(await frozenHidden()), ...closed])];
  })();
  return listHiddenPromise;
}

export type SourceType =
  | 'meeting' | 'meeting_followup' | 'event' | 'alert' | 'weekly'
  | 'culture_essay' | 'editorial' | 'vetenskap_kronika' | 'kvick_essa'
  | 'media_recension' | 'vardagsmiddag' | 'home_sales_digest' | 'sports_digest' | 'local_sports_digest' | 'university_digest'
  | 'announcement' | 'workplace_watch_digest' | 'jackrabbits_season_summary' | 'new_in_town_digest';

/** Presentation-layer label per source_type, för Byline-raden. Ingen egen DB-kolumn --
 *  category är en ren funktion av source_type, inget som behöver lagras separat. */
export const CATEGORY_LABELS: Partial<Record<SourceType, string>> & { meeting: string } = {
  culture_essay: 'Culture essay',
  editorial: 'Editorial',
  vetenskap_kronika: 'Science',
  kvick_essa: 'Commentary',
  media_recension: 'Review',
  vardagsmiddag: 'Recipe',
  home_sales_digest: 'Market digest',
  sports_digest: 'Sports digest',
  local_sports_digest: 'Local sports notes',
  university_digest: 'University digest',
  // Handskrivet, inte skrapat eller AI-genererat -- t.ex. sajtnyheter som
  // "vi lanserade ett arkadspel". byline sätts (se StoryCard.astro:s
  // hasByline-villkor) så den här kickern faktiskt används i stället för
  // att falla tillbaka på "Events".
  announcement: 'Announcement',
  workplace_watch_digest: 'Worker Pulse',
  new_in_town_digest: 'New in Town',
  // Fas 2.3 (breadcrumbs, see NEEDS-HUMAN-REVIEW.md): the remaining
  // source_types that get their own /s/[slug]/ page but weren't in this
  // map before -- StoryCard.astro already computes its own "Events"/"City
  // hall"/"Alert" kicker for these locally instead of reading this map, so
  // adding them here is new (for breadcrumbs specifically), not a change
  // to any existing rendering.
  event: 'Events',
  meeting: localCopy('City hall', siteConfig.townId),
  meeting_followup: localCopy('City hall', siteConfig.townId),
  weekly: 'This week',
};

/** De sex innehållstyperna från Content Track v1 -- en sammanhållen lista så att
 *  nya sidor/frågor inte behöver skriva om den varje gång. home_sales_digest/
 *  sports_digest är INTE med här -- egen cadence (månadsvis respektive
 *  veckovis) via ai_pipeline/home_sales_digest.py och
 *  ai_pipeline/sports_weekly_digest.py, inte del av den dagliga rotationen
 *  (weekly_rotation.py), samma undantag som 'weekly'. */
export const CONTENT_TRACK_TYPES: SourceType[] = [
  'culture_essay', 'editorial', 'vetenskap_kronika', 'kvick_essa', 'media_recension', 'vardagsmiddag',
];

/** Extra 1: every real row of these six types is AI-generated today (every
 *  one of them carries a `generated_by` of the form "ai:<model>", confirmed
 *  live against the DB) -- CONTENT_TRACK_TYPES itself IS the AI-written
 *  content track, not an incidental correlation with it, so gating the
 *  reader-facing "AI-written" label on source_type (reused here, not a new
 *  parallel list) is both simpler and exactly what the brief asked for:
 *  "every card for reviews, recipes, editorials and columns" -- every card
 *  of these categories, not a per-row generated_by sniff that would quietly
 *  stop labeling a row if some future editorial workflow ever hand-wrote
 *  one under the same source_type. */
/** Source types a retired content track (SiteConfig.contentTrackRetired) must never read back: empty for towns that still show the track.
 *  `source_type != ALL(empty array)` is true, so the filter is a no-op there. */
/** Digest types no town builds any more (owner 3 dec (10)): Home Sales (A2), Worker Pulse (A3) and the weekly sports recaps from MLB's data (owner 27 Dec 2026). The Worker answers their
 *  /s/ addresses itself (410, or 301 to /workplace-watch/ in Moreno Valley). */
const GONE_DIGEST_TYPES: SourceType[] = ['home_sales_digest', 'workplace_watch_digest', 'sports_digest'];
const RETIRED_TYPES: SourceType[] = [...(siteConfig.contentTrackRetired ? CONTENT_TRACK_TYPES : []), ...GONE_DIGEST_TYPES];

export function isAiWrittenContent(sourceType: SourceType): boolean {
  return CONTENT_TRACK_TYPES.includes(sourceType);
}

/** Vilken kategori-sida en Content Track-story hör hemma på när den arkiveras
 *  bort från förstasidan. culture_essay/vetenskap_kronika/kvick_essa delar
 *  /columns -- tre krönike-varianter i en sektion, inte tre tunna sidor.
 *  home_sales_digest/sports_digest pekar till sina respektive tabellsidor
 *  trots att de inte är i CONTENT_TRACK_TYPES ovan -- href-uppslaget är
 *  oberoende av rotationslistan. */
export const CATEGORY_HREFS: Partial<Record<SourceType, string>> = {
  sports_digest: '/sports/',
  university_digest: '/university/',
  // Fas 2.3 (breadcrumbs) -- see CATEGORY_LABELS' own comment just above
  // for why these are new here specifically for that purpose. 'alert' is
  // deliberately NOT included: there's no dedicated alerts section page,
  // and guessing one (e.g. /events/) would misrepresent an alert's actual
  // parent section -- its breadcrumb just skips straight to the page
  // title instead of asserting a wrong middle crumb.
  event: '/events/',
  meeting: '/city-hall/',
  meeting_followup: '/city-hall/',
  weekly: '/this-week/',
};

export interface Story {
  id: number;
  title: string;
  slug: string;
  body: string;
  source_type: SourceType;
  source_url: string | null;
  occurs_at: string | null;
  published_at: string;
  generated_by: string;
  byline: string | null;
  image_path: string | null;
  // Real, content-specific alt text (see db/migrations/025_image_alt.sql) --
  // NULL for every story published before this column existed (forward-only,
  // no retroactive backfill, see NEEDS-HUMAN-REVIEW.md "Image pipeline
  // overhaul") and for all scraped content (meetings/events/alerts never
  // get an illustration at all). Callers fall back to a generic template
  // when this is null, never render a blank alt attribute.
  image_alt: string | null;
  rating: number | null;
  // Endast vardagsmiddag (recept) sätter detta -- strukturerad ingredienslista,
  // en rad per ingrediens. NULL för allt annat innehåll, se db/migrations/005.
  ingredients: string[] | null;
  // Endast vardagsmiddag, samma mönster som ingredients men för steg-för-steg-
  // instruktionerna. NULL för allt annat innehåll, se db/migrations/008.
  instructions: string[] | null;
  // Endast source_type='event' -- den skrapade, rå LOCATION-strängen (se
  // scrapers/parsers/events.py), aldrig sluggad/normaliserad. Resolvas mot
  // `facilities` HÄR vid render/build, aldrig cachad som ett facility-id på
  // raden -- se resolveVenue() nedan och ai_pipeline/venue_registry.py:s
  // moduldocstring för varför. Optional (inte bara `| null`) eftersom
  // frågor som inte behöver den (t.ex. getActiveAlerts) inte selectar den.
  venue_raw?: string | null;
  // Sant för en "series"-story byggd av ai_pipeline.publish.group_recurring_
  // events -- en enda URL som representerar MÅNGA instanser, så den kan
  // aldrig peka på EN verklig plats/tid utan att bryta Googles en-URL-per-
  // event-regel. Se [slug].astro för hur det här styr JSON-LD-emission.
  is_recurring_series?: boolean;
  // Endast source_type='event', enkla (icke-serie) rader -- se
  // ai_pipeline/publish.py. Optional för samma skäl som venue_raw ovan.
  ends_at?: string | null;
  // Events correctness Phase 1 (2026-10-08, db/migrations/051): satt på en
  // gammal, individuellt publicerad event-rad som retroaktivt slogs ihop
  // in i en is_recurring_series-rad (scripts/merge_recurring_event_
  // duplicates.py) -- pekar på DEN kanoniska radens slug. "Keep data, stop
  // rendering": raden tas aldrig bort, men varje frågefunktion som listar
  // events filtrerar AND superseded_by_slug IS NULL, så den gamla
  // dubblettkortet slutar visas utan att historiken försvinner. Dess egen
  // /s/[slug]/-sida 301:ar till den kanoniska via site/server/event-series-
  // redirects.json (samma mönster som legacy-meeting-redirects.json).
  // NULL för alla andra rader (alla andra source_type, och varje event som
  // aldrig blivit en dubblett).
  superseded_by_slug?: string | null;
  // Handkurerad flagga -- förstasidans "Worth knowing"-block (se
  // NEEDS-HUMAN-REVIEW.md "Homepage Curation" och db/migrations/022) tar in
  // en rad även om den inte matchar någon regelbaserad kategori. false på
  // alla befintliga rader; ingen UI att sätta den från än, bara SQL för
  // hand. Optional av samma skäl som venue_raw/is_recurring_series ovan --
  // bara frågor som faktiskt behöver den selectar den.
  featured?: boolean;
  // Image pool rotation (Addendum 2, db/migrations/043) -- the durable
  // category-pool slot ai_pipeline/assign_category_image_rotation.py
  // assigned this story, an ever-incrementing counter NOT modded against
  // any pool size (see that migration's own comment). NULL until that
  // script's next run catches it up, and for any story that never needs
  // tier 4 at all -- resolveImage() falls back to its existing stable
  // hash-pick when this is null, so a story is never left imageless while
  // waiting. Optional for the same reason venue_raw is.
  category_image_index?: number | null;
  // Tone-v2 structured extraction (db/migrations/027_story_meta.sql) --
  // meeting/event/alert rows only, NULL for every content-track story and
  // every row published before this shipped (forward-only, no retroactive
  // backfill, same convention as image_alt). Events correctness Step A,
  // point 3 (2026-10-08): `cost`/`audience` are the two keys actually
  // rendered (price/age-from-prose was banned, see guardrails.py's
  // check_no_date_time_price_age_claims docstring) -- the rest of the shape
  // exists because format_prompt.py's model output includes it, but
  // nothing reads it yet. Optional for the same reason venue_raw is.
  meta?: EventMeta | null;
  /** getActiveAlerts() only: the source's own fields (events.title, source, raw_data.level), for the front page's allowlist. Never the story body. */
  alert?: { source: string | null; title: string | null; level: string | null };
}

/** See Story.meta's own comment. All keys are free-text model output,
 *  absent (never a fabricated empty string) when the source had nothing to
 *  extract -- callers must render nothing for a missing key, never a
 *  placeholder. */
export interface EventMeta {
  venue?: string;
  address?: string;
  phone?: string;
  when?: string;
  recurrence?: string;
  audience?: string;
  cost?: string;
  registration?: string;
  /** Not model output: the source's own category (Glasgow Life channel, or "Kids & families" from its age text),
   *  set by ai_pipeline/publish.py and shown as the card kicker instead of "Around Town". */
  category?: string;
  /** Extra tags beside the category, from the source's own text (Glasgow: "Kids & families"), set by publish.py. */
  tags?: string[];
  /** Portal listings only (lib/portal-events.ts): the record's own map point, which places it in an area. */
  lat?: number;
  lon?: number;
}

export interface Game {
  id: number;
  sport: string;
  opponent: string;
  home_away: string | null;
  starts_at: string | null;
  venue: string | null;
  result: string | null;
  /** Set when the row comes from sport_events (lib/sport-games.ts). */
  time_tba?: boolean;
  exhibition?: boolean;
  phase?: SportPhase;
}

export interface WeatherPeriod {
  name: string;
  start: string;
  temp: number | null;
  unit: string;
  short: string;
  wind: string;
  is_daytime: boolean;
}

/** FAS 2: en rad ur weather_snapshots.payload.hourly -- se scrapers/parsers/
 *  noaa.py. Skiljer sig från WeatherPeriod genom att INTE ha `name` (NWS
 *  timprognos ger alltid en tom sträng där -- frontend etiketterar varje
 *  timme själv från `start`, se weather.astro). */
export interface HourlyWeatherPeriod {
  start: string;
  temp: number | null;
  unit: string;
  short: string;
  wind: string;
  is_daytime: boolean;
}

export interface AgPrice {
  commodity: string;
  price: number | null;
  unit: string | null;
  as_of: string | null;
}

/** One commodity's price with direction/trend context -- see
 *  NEEDS-HUMAN-REVIEW.md "Brookings — Farm Report Depth". Everything here
 *  is computed from real stored monthly rows (ag_prices, one row per
 *  commodity+month -- see scrapers/parsers/usda.py), never estimated or
 *  interpolated: a missing month is a missing month, not smoothed over. */
export interface AgPriceSeries {
  commodity: string;
  unit: string | null;
  latest: { price: number; as_of: string } | null;
  /** The point immediately before `latest` in the stored history --
   *  labeled with ITS OWN real as_of date, never assumed to be "last
   *  calendar month" (NASS sometimes skips a month, and this must stay
   *  honest about a gap rather than mislabel a 2-month-old point as
   *  "last month"). */
  previous: { price: number; as_of: string } | null;
  /** The stored point exactly 12 calendar months before `latest`, if one
   *  exists -- omitted (not guessed) when the history doesn't reach back
   *  that far or that specific month is missing. */
  yearAgo: { price: number; as_of: string } | null;
  /** Chronological (oldest first), up to 13 months -- see _HISTORY_MONTHS
   *  in usda.py. */
  history: { price: number; as_of: string }[];
  rangeMin: number | null;
  rangeMax: number | null;
}

export interface PropertySale {
  address: string | null;
  sale_price: number | null;
  sale_date: string | null;
  // Riverside County's parcel identifier -- the stable per-property
  // identity a permalink page keys on (see db/migrations/019 and
  // NEEDS-HUMAN-REVIEW.md, "Week 4 -- Home Sales Address Pages": verified
  // zero collisions across all 2,610 real rows, and (pin, doc_number)
  // together are the real unique-sale identity, so the SAME pin
  // legitimately repeats across multiple rows -- a genuine sale history,
  // not a duplicate). Optional for the same reason venue_raw is on
  // Story -- only queries that need it select it.
  pin?: string | null;
  doc_number?: string | null;
}

/** En rad ur regional_sports_games -- se db/migrations/009_regional_sports.sql.
 *  Namnet skiljer sig medvetet från Game (Jackrabbits, ur sport_events) ovan: det är ett annat
 *  bord med annan form (flera lag, status/resultat som ÄNDRAS över tid) för
 *  städer utan ett eget lokalt lag att bevaka, t.ex. Moreno Valleys
 *  Inland Empire 66ers/Angels/Dodgers via /sports. Blandas aldrig ihop med
 *  Jackrabbits/sport_events/jackrabbits.astro. */
export interface RegionalGame {
  league: string;
  team_name: string;
  team_abbr: string | null;
  opponent_name: string;
  home_away: string | null;
  game_date: string | null;
  game_time_utc: string | null;
  status: string;
  team_score: number | null;
  opponent_score: number | null;
  venue: string | null;
  relevance_tier: string;
}

/* ------------------------------------------------------------------ stories */

/** Kommande och pågående -- det startsidan och sektionssidorna visar.
 *  Events correctness Phase 1: `superseded_by_slug IS NULL` excludes an
 *  old individually-published event row once it's been retroactively
 *  merged into a recurring-series story (see Story's own doc comment on
 *  that column) -- a no-op filter for every other source_type, which
 *  never sets the column. `excludeRecurring` leaves recurring series out before the LIMIT, so a cap counts only dated events
 *  (the .ics list, owner 2026-11-13: series took 37 of Moreno's 52 rows read and never get a file). */
export async function getUpcomingStories(
  sourceTypes: SourceType[],
  limit = 20,
  { excludeRecurring = false }: { excludeRecurring?: boolean } = {},
): Promise<Story[]> {
  const hidden = await listHidden();
  return (await sql`
    SELECT id, title, slug, body, source_type, source_url, occurs_at, published_at, generated_by,
           byline, image_path, image_alt, rating, ingredients, instructions,
           venue_raw, is_recurring_series, ends_at, category_image_index,
           CASE WHEN generated_by LIKE 'ai:%' AND (meta->>'_checked') IS DISTINCT FROM 'true' THEN NULL ELSE meta - '_checked' END AS meta -- see AI_META_GATE
      FROM stories
     WHERE town_id = ${TOWN_ID}
       AND source_type = ANY(${sourceTypes})
       -- A meeting with a real start time counts as held 2 h after it starts (everything else keeps 12 h; date-only meetings are midnight anchors).
       AND occurs_at >= COALESCE(${pinnedNowIso()}::timestamptz, now()) - CASE WHEN source_type = 'meeting' AND ${siteConfig.meetingsHaveTime ?? false}::boolean THEN interval '2 hours' ELSE interval '12 hours' END
       AND superseded_by_slug IS NULL
       AND slug != ALL(${hidden}::text[]) -- FROZEN_FILTER
       AND (NOT ${excludeRecurring}::boolean OR NOT COALESCE(is_recurring_series, false))
     ORDER BY occurs_at ASC
     LIMIT ${limit}
  `) as Story[];
}

/** Candidates for the homepage "Worth knowing" block (see
 *  NEEDS-HUMAN-REVIEW.md "Homepage Curation"): civic decisions with
 *  public-testimony opportunities, secondary alerts, and hand-flagged
 *  items. "city_hall"/"planning" in the brief map to the real source_type
 *  values that actually exist here (meeting/meeting_followup) -- there is
 *  no separate "planning" or "city_hall" source_type in this schema, a
 *  Planning Commission item is just a 'meeting' row like any other civic
 *  body's. The -24h floor matches the brief's "passed by more than 24
 *  hours" rule; featured rows bypass it (an evergreen flag, not tied to a
 *  specific occurs_at). Final selection (cap 3, alert-banner dedup, theme-
 *  collision check) happens in lib/homepage-curation.ts, not here -- this
 *  just gathers real, town-scoped candidates.
 */
export async function getWorthKnowingCandidates(limit = 12): Promise<Story[]> {
  const hidden = await listHidden();
  const rows = (await sql`
    SELECT id, title, slug, body, source_type, source_url, occurs_at, published_at,
           generated_by, byline, image_path, image_alt, rating, ingredients, instructions, featured
      FROM stories
     WHERE town_id = ${TOWN_ID}
       AND (
             source_type IN ('meeting', 'meeting_followup', 'alert')
             OR featured = true
           )
       AND (
             featured = true
             OR (occurs_at IS NOT NULL AND occurs_at >= COALESCE(${pinnedNowIso()}::timestamptz, now()) - interval '24 hours')
             -- A row with no occurs_at (e.g. a meeting whose date never made it
             -- onto the story) has no real-world moment to measure the 24h
             -- floor against -- age it out by published_at instead so it
             -- doesn't stay eligible forever (see QA finding #2, 2026-10).
             OR (occurs_at IS NULL AND published_at >= COALESCE(${pinnedNowIso()}::timestamptz, now()) - interval '24 hours')
           )
       AND superseded_by_slug IS NULL
       AND slug != ALL(${hidden}::text[]) -- FROZEN_FILTER
     ORDER BY featured DESC, occurs_at ASC NULLS LAST
     LIMIT ${limit}
  `) as Story[];
  // Alert-type candidates must still be in force (same rule as every other
  // alert surface) -- the 24 h occurs_at window above only bounds how old.
  const live = new Map((await getActiveAlerts()).map((a) => [a.id, a]));
  return rows
    .filter((r) => r.source_type !== 'alert' || live.has(r.id))
    .map((r) => (r.source_type === 'alert' ? { ...r, ends_at: live.get(r.id)!.ends_at } : r));
}

/** Candidates for the homepage "Latest from <site>" strip -- the site's
 *  editorial verticals (Editorials/Columns/Reviews/Recipes), never events/
 *  alerts/meetings/the weekly roundup (each of those already has its own
 *  homepage slot). Priority tiebreak on same-published_at ties is applied
 *  in lib/homepage-curation.ts, not the SQL ORDER BY -- see
 *  selectLatestFrom()'s own comment for why a fixed genre order needs real
 *  code, not something ORDER BY can express directly. Fetches more than
 *  the final 3 so that tiebreak has real candidates to work with. */
const EDITORIAL_SOURCE_TYPES: SourceType[] =
  ['editorial', 'culture_essay', 'kvick_essa', 'vetenskap_kronika', 'media_recension', 'vardagsmiddag'];

export async function getLatestFromCandidates(limit = 8): Promise<Story[]> {
  return (await sql`
    SELECT id, title, slug, body, source_type, source_url, occurs_at, published_at,
           generated_by, byline, image_path, image_alt, rating, ingredients, instructions
      FROM stories
     WHERE town_id = ${TOWN_ID}
       AND source_type = ANY(${EDITORIAL_SOURCE_TYPES})
       AND source_type != ALL(${RETIRED_TYPES})
       -- Postgres sorts NULL first in DESC order, so an unpublished row
       -- (published_at set back to NULL, e.g. scripts/scan_contamination.py's
       -- quarantine flow) would otherwise outrank every real published story
       -- for this exact homepage slot -- confirmed live 2026-09-03, see
       -- NEEDS-HUMAN-REVIEW.md's "unpublished" rows. Explicit filter, not
       -- reliance on ORDER BY placement.
       AND published_at IS NOT NULL
       AND superseded_by_slug IS NULL
     ORDER BY published_at DESC
     LIMIT ${limit}
  `) as Story[];
}

/** Front-page demotion handoff ("demote shared content from the feature
 *  slot"): candidates for the homepage's "More to read" compact row --
 *  ONLY the shared/town-agnostic content-track types (recipe, media
 *  review, science column -- see cross-site-canonical.ts's
 *  isSharedContentType()/SHARED_CONTENT_SOURCE_TYPES, the one existing
 *  shared/unique flag this reuses rather than duplicating). A dedicated
 *  query, not a client-side filter over getLatestFromCandidates(): that
 *  function mixes all 6 content-track types in one published_at-DESC list
 *  capped at a small `limit`, so a recent run of local (feature-eligible)
 *  content could push a shared item below this row's own cap before any
 *  filtering happened. category_image_index/venue_raw included because
 *  media_recension resolves its image through the movie_review category
 *  pool (see images.ts's resolveImage() tier 4), not image_path. */
export async function getRecentCompactContent(limit = 3): Promise<Story[]> {
  return (await sql`
    SELECT id, title, slug, body, source_type, source_url, occurs_at, published_at,
           generated_by, byline, image_path, image_alt, rating, ingredients, instructions,
           venue_raw, is_recurring_series, ends_at, category_image_index
      FROM stories
     WHERE town_id = ${TOWN_ID}
       AND source_type = ANY(${SHARED_CONTENT_SOURCE_TYPES})
       AND source_type != ALL(${RETIRED_TYPES})
       AND published_at IS NOT NULL
       AND superseded_by_slug IS NULL
     ORDER BY published_at DESC
     LIMIT ${limit}
  `) as Story[];
}

/** Passerat innehåll, nyast först. Arkiv -- inte det sajten leder med. */
export async function getPastStories(
  sourceTypes: SourceType[],
  limit = 20,
  maxAgeDays: number | null = null, // "Recently" only: with a paused source nothing refreshes the list, so it must not drift into old news (owner 2026-11-24)
): Promise<Story[]> {
  const hidden = await listHidden();
  return (await sql`
    SELECT id, title, slug, body, source_type, source_url, occurs_at, published_at, generated_by,
           byline, image_path, image_alt, rating, ingredients, instructions,
           venue_raw, is_recurring_series, ends_at, category_image_index
      FROM stories
     WHERE town_id = ${TOWN_ID}
       AND source_type = ANY(${sourceTypes})
       AND source_type != ALL(${RETIRED_TYPES})
       AND slug != ALL(${hidden}::text[]) -- FROZEN_FILTER
       AND (${maxAgeDays}::int IS NULL OR occurs_at > COALESCE(${pinnedNowIso()}::timestamptz, now()) - make_interval(days => ${maxAgeDays}::int))
       AND occurs_at < COALESCE(${pinnedNowIso()}::timestamptz, now()) - CASE WHEN source_type = 'meeting' AND ${siteConfig.meetingsHaveTime ?? false}::boolean THEN interval '2 hours' ELSE interval '12 hours' END
       -- "Recently" is what has ENDED. A recurring programme is not a past event
       -- (its occurs_at is just the date it was first seen), and a multi-week
       -- exhibition that started a while ago is still on.
       AND NOT COALESCE(is_recurring_series, false)
       AND COALESCE(ends_at, occurs_at) < COALESCE(${pinnedNowIso()}::timestamptz, now()) - CASE WHEN source_type = 'meeting' AND ${siteConfig.meetingsHaveTime ?? false}::boolean THEN interval '2 hours' ELSE interval '12 hours' END
       -- A series the scraper could not expand into dated occurrences (kind 'recurring') is still a programme, not a past event.
       AND NOT EXISTS (SELECT 1 FROM events ev WHERE ev.town_id = stories.town_id AND stories.slug = 'event-' || ev.id::text
                          AND ev.raw_data->>'kind' = 'recurring')
       AND superseded_by_slug IS NULL
     ORDER BY occurs_at DESC
     LIMIT ${limit}
  `) as Story[];
}

/**
 * Dagens krönika/recension/recept -- den från Content Track v1 som publicerats
 * sedan midnatt lokal tid (ortens EGEN tidszon, siteConfig.timezone -- INTE
 * hårdkodat till en ort. Se formatDate/formatTime nedan för samma fix och
 * varför: fram till denna ändring visade Moreno Valley-bygget allt i
 * America/Chicago, ~2 timmar fel).
 *
 * Visas pushigt på förstasidan bara publiceringsdagen. Efter det hittas den
 * bara via sin kategori-sida (getContentByType) -- precis som andra
 * nyhetssajter kör "dagens ledare/recension" på ettan och arkiverar den till
 * en sektion när nästa dags innehåll tar över.
 */
export async function getTodaysFeature(): Promise<Story | null> {
  const rows = (await sql`
    SELECT id, title, slug, body, source_type, source_url, occurs_at, published_at, generated_by,
           byline, image_path, image_alt, rating, ingredients, instructions,
           venue_raw, is_recurring_series, ends_at, category_image_index
      FROM stories
     WHERE town_id = ${TOWN_ID}
       AND source_type = ANY(${CONTENT_TRACK_TYPES})
       AND source_type != ALL(${RETIRED_TYPES})
       AND published_at::date = (COALESCE(${pinnedNowIso()}::timestamptz, now()) AT TIME ZONE ${siteConfig.timezone})::date
       AND superseded_by_slug IS NULL
     ORDER BY published_at DESC
     LIMIT 1
  `) as Story[];
  return rows[0] ?? null;
}

/** Fullt arkiv för en kategori-sida (recept, recensioner, ledare, krönikor),
 *  nyast först. Till skillnad från getTodaysFeature filtreras inte på dagens
 *  datum -- kategori-sidan är den permanenta hemvisten för allt innehåll av
 *  den typen, inte bara det som nyss publicerades. */
export async function getContentByType(sourceTypes: SourceType[], limit = 40): Promise<Story[]> {
  return (await sql`
    SELECT id, title, slug, body, source_type, source_url, occurs_at, published_at, generated_by,
           byline, image_path, image_alt, rating, ingredients, instructions,
           venue_raw, is_recurring_series, ends_at, category_image_index
      FROM stories
     WHERE town_id = ${TOWN_ID}
       AND source_type = ANY(${sourceTypes})
       AND source_type != ALL(${RETIRED_TYPES})
       -- see getLatestFromCandidates' comment: NULL sorts first in DESC,
       -- so an unpublished row must be filtered explicitly, not just outranked.
       AND published_at IS NOT NULL
       AND superseded_by_slug IS NULL
     ORDER BY published_at DESC
     LIMIT ${limit}
  `) as Story[];
}

/** /events/past/: every published event row as the archive lists it -- lib/event-occurrence.mjs listedEventRows() (an occurrence a
 *  series replaced is listed on its own date, a merged cross-source duplicate is not; owner 2026-11-19). Same columns and filters as
 *  getContentByType(['event'], ...) had, without its LIMIT and without "superseded_by_slug IS NULL". Ordered by published_at DESC. */
export async function getEventArchiveStories(): Promise<Story[]> {
  const hidden = await listHidden(); // not built, so never listed (today only rows dated after now, so nothing changes yet)
  const rows = (await sql`
    SELECT id, title, slug, body, source_type, source_url, occurs_at, published_at, generated_by,
           byline, image_path, image_alt, rating, ingredients, instructions,
           venue_raw, is_recurring_series, ends_at, category_image_index, superseded_by_slug
      FROM stories
     WHERE town_id = ${TOWN_ID}
       AND source_type = 'event'
       AND published_at IS NOT NULL
       AND slug != ALL(${hidden}::text[]) -- FROZEN_FILTER
     ORDER BY published_at DESC
  `) as (Story & { superseded_by_slug: string | null })[];
  return listedEventRows(rows, siteConfig.timezone);
}

/** Month in Review (Fas 7a): published event stories whose occurs_at falls in
 *  [start, end) -- lib/month-gate.mjs monthQueryWindow(), which the module
 *  narrows to the local month. Same filters as getContentByType(), without
 *  its LIMIT and with lib/event-occurrence.mjs instead of "superseded_by_slug IS NULL"; astro.config.mjs's /month/ sitemap
 *  mirror runs the same WHERE and the same filter. */
export async function getEventStoriesOccurringBetween(start: Date, end: Date): Promise<Story[]> {
  // Occurrences, not stories (lib/event-occurrence.mjs, owner 2026-11-19): a past occurrence superseded by its series still counts.
  // FROZEN_FILTER (owner 2026-11-19 "grinden ska räkna exakt det som visas"): a row the site does not build is not counted either.
  const hidden = await listHidden();
  const rows = (await sql`
    SELECT id, title, slug, body, source_type, source_url, occurs_at, published_at, generated_by,
           byline, image_path, image_alt, rating, ingredients, instructions,
           venue_raw, is_recurring_series, ends_at, category_image_index, superseded_by_slug
      FROM stories
     WHERE town_id = ${TOWN_ID}
       AND source_type = 'event'
       AND published_at IS NOT NULL
       AND occurs_at >= ${start.toISOString()} AND occurs_at < ${end.toISOString()}
       AND slug != ALL(${hidden}::text[]) -- FROZEN_FILTER
  `) as (Story & { superseded_by_slug: string | null })[];
  return rows.filter(isCountedOccurrence);
}

/** Month in Review: earliest published_at for a given source_type -- a
 *  proxy for "when our own scraper/pipeline started covering this town",
 *  used as the coverage floor the same way getTrafficIncidentsFirstEverSeen()
 *  etc. are. published_at (when WE published it), not occurs_at (which an
 *  events scraper can backdate/forward-date arbitrarily on import), is the
 *  real "source start" signal here. */
export async function getEarliestPublishedDate(sourceTypes: SourceType[]): Promise<string | null> {
  const rows = await sql`
    SELECT MIN(published_at) AS first_published FROM stories
     WHERE town_id = ${TOWN_ID} AND source_type = ANY(${sourceTypes}) AND superseded_by_slug IS NULL
  `;
  return (rows[0] as { first_published: string | null })?.first_published ?? null;
}

/** Stories eligible for the Google News sitemap (see NEEDS-HUMAN-REVIEW.md,
 *  "Google News sitemap") -- published within the last 48 hours, every real
 *  reported/edited content type EXCEPT the generic AI content track
 *  (CONTENT_TRACK_TYPES): recipes were already excluded as evergreen, not
 *  news (the one source_type this codebase's own existing JSON-LD type
 *  selection already treats as generic 'Article' rather than any
 *  NewsArticle-flavored type, see article-jsonld.ts's own
 *  ARTICLE_TYPE_BY_SOURCE_TYPE); the other five joined it on generation
 *  stopping (AdSense "low value content" remediation, Phase 0) -- no new
 *  row of any of the six can appear here going forward, but the 48-hour
 *  window meant the exclusion needed widening rather than leaving to decay
 *  on its own. Filtered again in lib/news-sitemap.ts's pure
 *  buildNewsSitemapXml() too (defense in depth / unit-testable without a
 *  DB), but filtering here first keeps this cheap to run on every hourly
 *  build -- no reason to fetch the whole stories table just to throw away
 *  everything older than 2 days. */
export async function getStoriesForNewsSitemap(): Promise<Story[]> {
  const hidden = await listHidden();
  return (await sql`
    SELECT id, title, slug, body, source_type, source_url, occurs_at, published_at, generated_by,
           byline, image_path, image_alt, rating, ingredients, instructions,
           venue_raw, is_recurring_series, ends_at, category_image_index
      FROM stories
     WHERE town_id = ${TOWN_ID}
       AND source_type != ALL(${CONTENT_TRACK_TYPES})
       AND source_type != ALL(${RETIRED_TYPES})
       AND published_at >= COALESCE(${pinnedNowIso()}::timestamptz, now()) - interval '48 hours'
       AND superseded_by_slug IS NULL
       AND slug != ALL(${hidden}::text[]) -- FROZEN_FILTER
     ORDER BY published_at DESC
  `) as Story[];
}

export async function getStoryBySlug(slug: string): Promise<Story | null> {
  const rows = (await sql`
    SELECT id, title, slug, body, source_type, source_url, occurs_at, published_at, generated_by,
           byline, image_path, image_alt, rating, ingredients, instructions,
           venue_raw, is_recurring_series, ends_at, category_image_index,
           CASE WHEN generated_by LIKE 'ai:%' AND (meta->>'_checked') IS DISTINCT FROM 'true' THEN NULL ELSE meta - '_checked' END AS meta -- see AI_META_GATE
      FROM stories
     WHERE town_id = ${TOWN_ID} AND slug = ${slug}
     LIMIT 1
  `) as Story[];
  return rows[0] ?? null;
}

/** Alla slugs -- används av getStaticPaths för att generera storysidorna. */
export async function getAllStories(): Promise<Story[]> {
  const hidden = await frozenHidden();
  return (await sql`
    SELECT id, title, slug, body, source_type, source_url, occurs_at, published_at, generated_by,
           byline, image_path, image_alt, rating, ingredients, instructions,
           venue_raw, is_recurring_series, ends_at, category_image_index, superseded_by_slug,
           CASE WHEN generated_by LIKE 'ai:%' AND (meta->>'_checked') IS DISTINCT FROM 'true' THEN NULL ELSE meta - '_checked' END AS meta -- see AI_META_GATE
      FROM stories
     WHERE town_id = ${TOWN_ID}
       AND source_type != ALL(${RETIRED_TYPES})
       AND slug != ALL(${hidden}::text[]) -- FROZEN_FILTER
     ORDER BY occurs_at DESC NULLS LAST
  `) as Story[];
}

/**
 * Varningar som fortfarande gäller -- den ENDA källan för alla varningsytor
 * (statusremsa, Right Now, /today, startsidans lead, CityStatus).
 *
 * Slutregeln bor i lib/alerts.ts: events.ends_at, annars sluttid parsad ur
 * texten (county_alert), annars 24 h efter start. Tidigare släpptes rader med
 * ends_at NULL igenom i 14 dagar. Den returnerade storyn får sin upplösta
 * sluttid i `ends_at` så att sidorna kan skriva ut den (data-ends) och dölja
 * varningen i webbläsaren om den löper ut mellan två byggen.
 */
export async function getActiveAlerts(now: Date = buildNow()): Promise<Story[]> {
  const rows = (await sql`
    SELECT s.id, s.title, s.slug, s.body, s.source_type, s.source_url,
           s.occurs_at, s.published_at, s.generated_by,
           s.byline, s.image_path, s.rating, s.ingredients, s.instructions,
           e.ends_at AS event_ends_at, e.starts_at AS event_starts_at,
           e.title AS raw_title, e.raw_data->>'body' AS raw_body,
           e.source AS event_source, e.raw_data->>'category' AS event_category,
           e.raw_data->>'level' AS event_level
      FROM stories s
      LEFT JOIN events e ON e.town_id = s.town_id AND s.slug = 'alert-' || e.id
     WHERE s.town_id = ${TOWN_ID}
       AND s.source_type = 'alert'
       AND s.occurs_at >= COALESCE(${pinnedNowIso()}::timestamptz, now()) - interval '60 days'
     ORDER BY s.occurs_at DESC
  `) as (Story & {
    event_ends_at: string | null; event_starts_at: string | null;
    raw_title: string | null; raw_body: string | null;
    event_source: string | null; event_category: string | null; event_level: string | null;
  })[];
  const live = activeAlerts(
    rows.map((row) => ({
      row,
      ends_at: row.event_ends_at,
      starts_at: row.event_starts_at ?? row.occurs_at,
      title: row.raw_title ?? row.title,
      body: row.raw_body,
      source: row.event_source,
      category: row.event_category,
    })),
    now, siteConfig.timezone,
  );
  return live.map(({ row, endsAt }) => {
    const { event_ends_at: _a, event_starts_at: _b, raw_title: _c, raw_body: _d, event_source: _e, event_category: _f, event_level: _g, ...story } = row;
    return { ...story, ends_at: endsAt.toISOString(), alert: { source: row.event_source, title: row.raw_title, level: row.event_level } } as Story;
  });
}

let knownAlertIds: Promise<number[]> | null = null;
/** events.id of every alert the pages of THIS build show (alert stories are 'alert-<events.id>'). Asked once per build; the browser compares it
 *  with /api/alerts (lib/live-alerts.ts) to find alerts that appeared, or ended early, after the build. */
export function getKnownAlertEventIds(): Promise<number[]> {
  knownAlertIds ??= getActiveAlerts().then((rows) => rows.map((r) => Number(/^alert-(\d+)$/.exec(r.slug)?.[1])).filter((n) => Number.isFinite(n) && n > 0));
  return knownAlertIds;
}

/**
 * Veckosammanfattningen för innevarande vecka -- med fallback till senast
 * tillgängliga vecka (2026-10-07, Broomfield-spåret) när ingen finns inom
 * 8-dagarsfönstret: ai_pipeline/weekly.py skriver INGEN story alls den vecka
 * underlaget (meetings+events+games) är helt tomt (se dess egen
 * "inget att sammanfatta"-tidig-retur) -- en stad vars events-tabell
 * strukturellt saknar en fungerande scraper (Broomfield, se
 * configs/broomfield_co.json's events-källa) kan då hamna utan NÅGON
 * story inom 8 dagar även om en äldre finns. Utan denna fallback
 * försvann hela startsidans "week ahead"-sektion spårlöst
 * ({weekly && <WeeklyRoundup .../>} i index.astro) istället för att visa
 * den senaste riktiga veckan med sitt eget datum. Callern avgör om detta
 * är "aktuell vecka" eller en äldre fallback genom att jämföra `occurs_at`
 * mot currentWeekInfo() -- ingen separat `isStale`-flagga här, samma
 * "redan upplöst input"-princip som resten av filen.
 *
 * Fallbacken är begränsad till 28 dagar (2026-10-08): en vecka äldre än
 * det är inte längre "senast tillgänglig", det är bara gammalt -- då är
 * ingen sektion bättre än en missvisande. index.astro's {weekly &&
 * <WeeklyRoundup .../>} hoppar redan över rendering vid null.
 */
export async function getLatestWeekly(): Promise<Story | null> {
  const recent = (await sql`
    SELECT id, title, slug, body, source_type, source_url, occurs_at, published_at, generated_by,
           byline, image_path, image_alt, rating, ingredients, instructions,
           venue_raw, is_recurring_series, ends_at, category_image_index
      FROM stories
     WHERE town_id = ${TOWN_ID}
       AND source_type = 'weekly'
       AND occurs_at >= COALESCE(${pinnedNowIso()}::timestamptz, now()) - interval '8 days'
       AND superseded_by_slug IS NULL
     ORDER BY occurs_at DESC
     LIMIT 1
  `) as Story[];
  if (recent[0]) return recent[0];

  const fallback = (await sql`
    SELECT id, title, slug, body, source_type, source_url, occurs_at, published_at, generated_by,
           byline, image_path, image_alt, rating, ingredients, instructions,
           venue_raw, is_recurring_series, ends_at, category_image_index
      FROM stories
     WHERE town_id = ${TOWN_ID}
       AND source_type = 'weekly'
       AND occurs_at >= COALESCE(${pinnedNowIso()}::timestamptz, now()) - interval '28 days'
       AND superseded_by_slug IS NULL
     ORDER BY occurs_at DESC
     LIMIT 1
  `) as Story[];
  return fallback[0] ?? null;
}

/** Every 'weekly' story ever generated (occurs_at = that week's Monday, see
 *  ai_pipeline/weekly.py's main()) -- the authoritative list of which weeks
 *  get a /this-week/<iso-week>/ archive page. Deliberately NOT an
 *  independent enumeration of ISO weeks: a week only gets a page because
 *  weekly.py itself already decided it was real and generated content for
 *  it, never because this file speculatively guessed one into existence. */
export async function getAllWeeklyStories(): Promise<Story[]> {
  return (await sql`
    SELECT id, title, slug, body, source_type, source_url, occurs_at, published_at, generated_by,
           byline, image_path, image_alt, rating, ingredients, instructions
      FROM stories
     WHERE town_id = ${TOWN_ID} AND source_type = 'weekly'
       AND superseded_by_slug IS NULL
     ORDER BY occurs_at ASC
  `) as Story[];
}

/** This week's rotating image for the "This week" segment (db/migrations/
 *  050_this_week_image_usage.sql) -- see lib/this-week-images.ts's
 *  selectThisWeekImage() for the actual pick algorithm, kept pure/DB-free
 *  there specifically so it's unit-testable without a database. This
 *  function is the thin, DB-touching shell around it: read any already-
 *  saved pick for this exact (town, iso week) first -- a rebuild within the
 *  same week reuses it rather than re-rolling, which is also what makes the
 *  pick STABLE rather than merely "probably the same" -- and only select +
 *  persist a new one when none exists yet.
 *
 *  A missing photo never fails the build (owner 1 Jan 2027): without an eligible one the page takes a neutral photo of the town
 *  (lib/city-face.ts neutralWeekImage) or none, and scripts/check_season_images.py has opened an issue 30 days ahead. */
export async function resolveThisWeekImage(
  isoYearWeek: string,
  season: Season,
  pool: ThisWeekImage[],
  weekMonday: DateYMD,
  weekSunday: DateYMD,
): Promise<(ImageRef & { id: string }) | null> {
  // The pick itself is lib/city-face.ts's pickWeekImage() (pure, simulated over a whole year in city-face.test.ts): an active holiday's
  // pool first, minus the photo reserved for the holiday's page; the season pool otherwise or when the holiday pool has nothing eligible.
  const existing = (await sql`
    SELECT image_id FROM this_week_image_usage
     WHERE town_id = ${TOWN_ID} AND iso_year_week = ${isoYearWeek}
  `) as { image_id: string }[];
  if (existing.length > 0) {
    const found = recordedWeekImage(TOWN_ID, existing[0].image_id, weekMonday, weekSunday, pool);
    if (found) return found;
    // Removed from the pool during curation: another photo is picked, the build goes on (owner 1 Jan 2027).
    console.warn(`::warning::[this-week-image] ${TOWN_ID} ${isoYearWeek}: the recorded photo "${existing[0].image_id}" is no longer in the pool; another one is shown`);
  }

  const history = (await sql`
    SELECT image_id, shown_at FROM this_week_image_usage WHERE town_id = ${TOWN_ID}
  `) as { image_id: string; shown_at: string }[];
  const input = {
    town: TOWN_ID, isoYearWeek, monday: weekMonday, sunday: weekSunday, seasonPool: pool,
    history: history.map((h) => ({ imageId: h.image_id, shownAt: new Date(h.shown_at) })), now: buildNow(),
  };
  const pick = pickWeekImage(input);
  if (pick.holidayFellBack) {
    console.warn(
      `resolveThisWeekImage: active holiday "${pick.holiday!.holiday}" for town "${TOWN_ID}" week ` +
      `"${isoYearWeek}" has no eligible image -- falling back to the season pool ("${season}"). Add curated ` +
      `images via scripts/source_this_week_images.py --holiday ${pick.holiday!.holiday}.`,
    );
  }
  if (!pick.image) {
    const neutral = neutralWeekImage(input);
    console.warn(`::warning::[this-week-image] ${TOWN_ID} ${isoYearWeek}: no ${season} photo to show; ${neutral ? `${neutral.path} instead` : 'the page has none'}. Add photos: scripts/source_this_week_images.py`);
    return neutral;
  }
  await recordThisWeekImageUse(isoYearWeek, pick.image.id);
  return pick.image;
}

/** True only in a production build: the CI build step that is followed by a wrangler deploy sets
 *  IMAGE_HISTORY_WRITE=1 (owner 2026-11-18, Fas 0.5). Everywhere else (local build, astro dev, review-shots,
 *  battery, tests) the build never writes to the live database. */
export function historyWriteEnabled(): boolean {
  return process.env.IMAGE_HISTORY_WRITE === '1';
}

/** The ONLY database write the site makes (build-write-gate.test.ts holds every other file to zero writes).
 *  Without the flag the same pick is still returned by the caller, just not persisted: a later production
 *  build that week computes it from the same history and records it. */
async function recordThisWeekImageUse(isoYearWeek: string, imageId: string): Promise<void> {
  if (!historyWriteEnabled()) return;
  await sql`
    INSERT INTO this_week_image_usage (town_id, iso_year_week, image_id)
    VALUES (${TOWN_ID}, ${isoYearWeek}, ${imageId})
    ON CONFLICT (town_id, iso_year_week) DO NOTHING
  `;
}

/** Every story of the given source_type(s), oldest first, no date window --
 *  for /this-week/[week].astro's day-by-day view (events + meetings), which
 *  needs to reach arbitrarily far back into the archive. Same "fetch broad
 *  once, filter in TS" pattern as getSeasonGames/getRegionalSports/
 *  getAllArtsEvents above. */
export async function getStoriesForWeekly(sourceTypes: SourceType[]): Promise<Story[]> {
  const hidden = await listHidden();
  // Superseded rows: an event occurrence a series replaced is still listed on its day (lib/event-occurrence.mjs listedEventRows(),
  // owner 2026-11-19); every other superseded row stays out, as before. lib/week-count.mjs counts with the same rule.
  const rows = (await sql`
    SELECT id, title, slug, body, source_type, source_url, occurs_at, published_at, generated_by,
           byline, image_path, image_alt, rating, ingredients, instructions,
           venue_raw, is_recurring_series, ends_at, category_image_index, featured, superseded_by_slug
      FROM stories
     WHERE town_id = ${TOWN_ID}
       AND source_type = ANY(${sourceTypes})
       AND occurs_at IS NOT NULL
       AND (superseded_by_slug IS NULL OR source_type = 'event')
       AND slug != ALL(${hidden}::text[]) -- FROZEN_FILTER
     ORDER BY occurs_at ASC
  `) as (Story & { superseded_by_slug: string | null })[];
  const listedEvents = new Set(listedEventRows(rows.filter((r) => r.source_type === 'event'), siteConfig.timezone));
  return rows.filter((r) => (r.source_type === 'event' ? listedEvents.has(r) : true));
}

/** getWorthKnowingCandidates()'s -24h-floor rolling window doesn't fit an
 *  ARCHIVED week (past or future relative to now) -- this is the same
 *  candidate shape (civic decisions + featured items), scoped instead to an
 *  explicit [start, end) instant range, for lib/this-week.ts's
 *  selectWeeklyLead() to pick a week's single "worth knowing" lead from. */
export async function getWorthKnowingCandidatesInRange(start: Date, end: Date, limit = 12): Promise<Story[]> {
  return (await sql`
    SELECT id, title, slug, body, source_type, source_url, occurs_at, published_at,
           generated_by, byline, image_path, image_alt, rating, ingredients, instructions, featured
      FROM stories
     WHERE town_id = ${TOWN_ID}
       AND source_type IN ('meeting', 'meeting_followup', 'alert')
       AND occurs_at >= ${start.toISOString()} AND occurs_at < ${end.toISOString()}
       AND superseded_by_slug IS NULL
     ORDER BY featured DESC, occurs_at ASC
     LIMIT ${limit}
  `) as Story[];
}

/**
 * Relaterade artiklar till en given story.
 *
 * Strategi utan taggning eller ämnesmodell: samma källtyp först (ett möte leder
 * till andra möten, ett evenemang till andra evenemang), sorterat på närhet i
 * TID snarare än publiceringsdatum -- det är så en läsare uppfattar relevans på
 * en sajt som handlar om vad som händer. Räcker inte det fylls resten på med
 * närliggande poster oavsett typ, så listan aldrig blir tom.
 */
export async function getRelatedStories(
  story: Pick<Story, 'slug' | 'source_type' | 'occurs_at'>,
  limit = 3,
): Promise<Story[]> {
  // One read per build (A6 1b): every story that can be "related" from any page, ranked here exactly as the old per-page query
  // ranked it: distance in microseconds (occurs_us, computed by Postgres; the anchor is a Date, so whole milliseconds), then id.
  const anchorUs = BigInt(new Date(story.occurs_at ?? buildNow().toISOString()).getTime()) * 1000n;
  const pool = await relatedPool();
  const near = (rows: RelatedPoolRow[], n: number) => rows
    .map((r) => ({ r, d: r.us > anchorUs ? r.us - anchorUs : anchorUs - r.us }))
    .sort((a, b) => (a.d < b.d ? -1 : a.d > b.d ? 1 : a.r.id - b.r.id))
    .slice(0, Math.max(0, n))
    .map(({ r }) => structuredClone(r.story));

  const sameType = near(pool.filter((r) => r.story.slug !== story.slug && r.story.source_type === story.source_type), limit);
  if (sameType.length >= limit) return sameType;

  const seen = new Set([story.slug, ...sameType.map((s) => s.slug)]);
  return [...sameType, ...near(pool.filter((r) => !seen.has(r.story.slug)), limit - sameType.length)];
}

interface RelatedPoolRow { id: number; us: bigint; story: Story }

/** The candidates for getRelatedStories(): the WHERE of the old per-page queries minus "not this slug" and "this source type",
 *  which getRelatedStories() applies itself. Ties on distance go to the lower id (the old query's ORDER BY ..., id). */
const relatedPool = perBuild(async (): Promise<RelatedPoolRow[]> => {
  const hidden = await listHidden();
  const rows = (await sql`
    SELECT id, title, slug, body, source_type, source_url, occurs_at, published_at, generated_by,
           byline, image_path, image_alt, rating, ingredients, instructions,
           venue_raw, is_recurring_series, ends_at, category_image_index,
           (extract(epoch FROM occurs_at) * 1000000)::bigint::text AS occurs_us
      FROM stories
     WHERE town_id = ${TOWN_ID}
       AND source_type != ALL(${CONTENT_TRACK_TYPES})
       AND source_type != ALL(${RETIRED_TYPES})
       AND occurs_at IS NOT NULL
       AND published_at IS NOT NULL
       AND superseded_by_slug IS NULL
       AND slug != ALL(${hidden}::text[]) -- FROZEN_FILTER
       -- An event whose page is not built (lib/old-events.ts isPrunedEvent, same day count) is never linked (F18 2026-11-13).
       AND NOT (source_type = 'event' AND is_recurring_series IS NOT TRUE
                AND coalesce(ends_at, occurs_at) < COALESCE(${pinnedNowIso()}::timestamptz, now()) - make_interval(days => ${PRUNE_EVENT_AFTER_DAYS}))
  `) as (Story & { occurs_us: string })[];
  return rows.map(({ occurs_us, ...story }) => ({ id: Number(story.id), us: BigInt(occurs_us), story: story as Story }));
});

/**
 * "You might also like" -- site/src/components/RelatedContent.astro. Unlike
 * getRelatedStories() above (which finds OTHER stories near the same date),
 * this is for pages that AREN'T a single story -- section landing pages
 * like /traffic, /events, /university, /workplace-watch -- where the "next
 * click" is a small, deliberately curated set of OTHER SECTIONS and the
 * town's own game, not a database query result. Purely rule-based, no AI
 * call: every branch below is either a fixed link or a plain `stories`/
 * `school_alerts` lookup already used elsewhere in this file.
 *
 * town-gating is implicit, not an explicit parameter: TOWN_ID (module-level,
 * derived from siteConfig/SITE_CITY) already determines which game and
 * which of University/Workplace Watch apply, and 'university'/
 * 'workplace_watch' are only ever passed in by pages that are ALREADY
 * town-gated by redirect (university.astro/workplace-watch/index.astro) --
 * same pattern as everywhere else in this codebase, not a new mechanism.
 */
export type RelatedPageType =
  | 'traffic' | 'events' | 'university' | 'workplace_watch'
  | 'city_hall' | 'closure_watch' | 'new_in_town'
  | 'facilities' | 'free_things' | 'holiday';

export interface RelatedItem {
  href: string;
  title: string;
  kicker: string;
  description?: string | null;
}

/** ISO week slug ("2026-w35") for a 'weekly' story's own occurs_at (its
 *  Monday) -- mirrors lib/this-week.ts's weekInfoForInstant()/isoWeekInfo()
 *  exactly, but deliberately duplicated rather than imported: this.ts
 *  imports FROM db.ts (calendarDateParts), so importing this-week.ts back
 *  here would be a circular module dependency. Same "duplicate across
 *  layers" tradeoff this codebase already makes for OUTLIER_PRICE_FLOOR /
 *  normalize_venue(). */
function isoWeekSlug(occursAt: string, timezone: string): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(new Date(occursAt));
  const get = (t: string) => Number(parts.find((p) => p.type === t)!.value);
  const local = new Date(Date.UTC(get('year'), get('month') - 1, get('day')));
  const dayNum = (local.getUTCDay() + 6) % 7;
  local.setUTCDate(local.getUTCDate() - dayNum + 3); // nearest Thursday
  const isoYear = local.getUTCFullYear();
  const jan4 = new Date(Date.UTC(isoYear, 0, 4));
  const jan4DayNum = (jan4.getUTCDay() + 6) % 7;
  const week1Monday = new Date(jan4.getTime() - jan4DayNum * 86_400_000);
  const isoWeek = Math.round((local.getTime() - week1Monday.getTime()) / (7 * 86_400_000)) + 1;
  return `${isoYear}-w${String(isoWeek).padStart(2, '0')}`;
}

/** Where a link to a 'weekly' story's week goes: the rolling /this-week/ page for the current week (F18, owner 2026-11-13),
 *  the week's own dated page for an earlier week (getLatestWeekly() can fall back to one; its title names that week). */
export function weekPageHref(occursAt: string): string {
  const slug = isoWeekSlug(occursAt, siteConfig.timezone);
  return slug === isoWeekSlug(buildNow().toISOString(), siteConfig.timezone) ? '/this-week/' : `/this-week/${slug}/`;
}

async function latestStoryByType(sourceType: SourceType): Promise<RelatedItem | null> {
  const rows = (await sql`
    SELECT title, slug, body, generated_by, published_at
      FROM stories
     WHERE town_id = ${TOWN_ID} AND source_type = ${sourceType}
       AND published_at IS NOT NULL
       AND superseded_by_slug IS NULL
     ORDER BY published_at DESC
     LIMIT 1
  `) as { title: string; slug: string; body: string; generated_by: string | null }[];
  const row = rows[0];
  const href = row ? ownPageHref(row) : null;
  if (!row || !href) return null; // text withheld (lib/ai-text.ts): its page is an empty shell, so it is not offered
  const text = publicBody(row);
  return {
    href,
    title: row.title,
    kicker: CATEGORY_LABELS[sourceType] ?? sourceType,
    description: text.length > 90 ? text.slice(0, 90) + '…' : text,
  };
}

/** Topical authority handoff, Phase 5: which cluster route key each
 *  `RelatedPageType` corresponds to, so `getRelatedContent()` can ask
 *  `resolveCluster()` (site/src/lib/clusters.ts, Phase 1) what this page's
 *  cluster is. `new_in_town` is deliberately absent -- that feature is
 *  dark for every town today (no `hasNewInTown: true` anywhere in
 *  site-config.ts), so it was never given a cluster membership either;
 *  its own branch below stays completely untouched, same as before this
 *  phase. */
const RELATED_PAGE_TYPE_ROUTE_KEY: Partial<Record<RelatedPageType, string>> = {
  traffic: 'traffic',
  closure_watch: 'closures',
  events: 'events',
  university: 'university',
  workplace_watch: 'workplace-watch',
  city_hall: 'city-hall',
  facilities: 'facilities/detail', // only ever called from facilities/[slug].astro
};

/** "An upcoming event, an active closure, a recent digest" -- the
 *  handoff's own three examples of what counts as a same-cluster sibling
 *  worth surfacing first. Only implemented for clusters where a real,
 *  non-self-referential signal exists: `civic`'s only real caller
 *  (`city_hall`, the hub) already shows upcoming meetings prominently in
 *  its own primary content, and `places`/`local_life` have no single
 *  obvious "fresh" story type across every town -- both return `null`,
 *  falling through to the hub link (or nothing) instead of forcing a
 *  signal that doesn't exist. `excludePageType` skips a digest type that
 *  would be self-referential (e.g. `workplace_watch` linking to its own
 *  most recent `workplace_watch_digest`) -- mirrors the existing
 *  hand-tuned choice the `workplace_watch` branch below already made
 *  (it surfaces the `home_sales_digest` instead, never its own type). */
async function freshClusterSignal(clusterKey: string, currentPageType: RelatedPageType): Promise<RelatedItem | null> {
  switch (clusterKey) {
    case 'whats_happening': {
      const [nextEvent] = await getUpcomingStories(['event'], 1);
      const href = nextEvent ? linkTarget(nextEvent) : null;
      return nextEvent && href
        ? { href, title: nextEvent.title, kicker: 'Events', description: formatOccursAt(nextEvent) }
        : null;
    }
    case 'getting_around': {
      // Self-referential on closures.astro itself -- that page already IS
      // "the active closure," not a sibling pointing at one.
      if (currentPageType === 'closure_watch') return null;
      const [closure] = await getActiveSchoolAlerts();
      return closure
        ? { href: closure.url || '/events/', title: closure.title || 'School closure alert', kicker: 'School alert', description: closure.district }
        : null;
    }
    default:
      return null; // civic, places, local_life -- see doc comment above
  }
}

/** The cluster's own hub, as a related-content item -- only reached when
 *  the current page ISN'T the hub itself. Deliberately generic wording
 *  (a NEW case this phase adds, e.g. Broomfield's own `/jobs/`, gets this
 *  version); an existing branch below that already hand-tunes a link to
 *  the same href keeps its own more specific wording instead -- see
 *  `getRelatedContent()`'s own merge step. */
function hubRelatedItem(hubRoute: string): RelatedItem | null {
  switch (hubRoute) {
    case 'city-hall':
      return { href: '/city-hall/', title: 'City hall', kicker: 'City hall', description: 'Council and commission meetings, summarized in plain language.' };
    case 'events':
      return { href: '/events/', title: "What's on", kicker: 'Events', description: 'Everything happening this week, in one place.' };
    case 'traffic':
      return { href: '/traffic/', title: 'Traffic', kicker: 'Traffic', description: 'Current road incidents and closures.' };
    case 'workplace-watch':
      return { href: '/workplace-watch/', title: 'Worker Pulse', kicker: 'Worker Pulse', description: `Employer review trends for ${siteConfig.cityName}.` };
    case 'facilities':
      return { href: '/facilities/', title: 'Facilities', kicker: 'Facilities', description: 'Every park, library and civic building we track.' };
    case 'jackrabbits':
      return { href: '/jackrabbits/', title: 'Jackrabbits', kicker: 'Sports', description: 'Schedule and results.' };
    case 'sports':
      return { href: '/sports/', title: 'Home games nearby', kicker: 'Sports', description: 'Upcoming home games of the teams in the area, by team.' };
    default:
      return null;
  }
}

export async function getRelatedContent(pageType: RelatedPageType): Promise<RelatedItem[]> {
  const items: RelatedItem[] = [];

  // Topical authority handoff, Phase 5: a priority layer ABOVE every
  // per-pageType rule below, never a replacement for them (the handoff's
  // own explicit instruction) -- computed here, merged in at the very end
  // once `items` is fully populated by the existing (unchanged) branches.
  const clusterRouteKey = RELATED_PAGE_TYPE_ROUTE_KEY[pageType];
  const resolvedCluster = clusterRouteKey ? resolveCluster(clusterRouteKey, siteConfig) : null;
  const priorityItems: RelatedItem[] = [];
  if (resolvedCluster) {
    const fresh = await freshClusterSignal(resolvedCluster.primary.clusterKey, pageType);
    if (fresh) priorityItems.push(fresh);
    if (resolvedCluster.primary.role !== 'hub') {
      const hubItem = hubRelatedItem(resolvedCluster.hubRoute);
      if (hubItem) priorityItems.push(hubItem);
    }
  }

  // Arkadspelet -- olika spel per ort (Fas 1/2-arbetet denna session), inte
  // via CATEGORY_HREFS eftersom spelen inte är egna stories.
  const gameItem: RelatedItem | null = hasTownPage(siteConfig, 'play')
    ? { href: '/play/', title: 'Play Prairie Hopper', kicker: 'Play', description: 'Our free arcade game — how far can you get?' }
    : hasTownPage(siteConfig, 'burro-bonanza')
      ? { href: '/burro-bonanza/', title: 'Play Burro Bonanza', kicker: 'Play', description: "Our free match-3 game — help Dusty clear the trail." }
      : null;

  if (pageType === 'traffic') {
    const [nextEvent] = await getUpcomingStories(['event'], 1);
    const nextEventHref = nextEvent ? linkTarget(nextEvent) : null;
    if (nextEvent && nextEventHref) {
      items.push({ href: nextEventHref, title: nextEvent.title, kicker: 'Events', description: formatOccursAt(nextEvent) });
    }
    const [closure] = await getActiveSchoolAlerts();
    if (closure) {
      items.push({ href: closure.url || '/events/', title: closure.title || 'School closure alert', kicker: 'School alert', description: closure.district });
    }
    if (siteConfig.hasClosureWatch) {
      items.push({ href: '/closures/', title: 'Closure Watch', kicker: 'Closure Watch', description: 'Active weather alerts and what they mean for school closures.' });
    }
    // Fas 2 (SEO hub-linking, see NEEDS-HUMAN-REVIEW.md): roadwork and
    // closure decisions come out of city council/county commission
    // meetings -- no keyword classifier exists to pick out a specific
    // "roadwork" meeting from the rest, so this links the hub itself
    // rather than guessing at one meeting's relevance.
    items.push({ href: '/city-hall/', title: 'City hall', kicker: 'City hall', description: 'Council and commission decisions on roads, permits and closures.' });
    if (gameItem) items.push(gameItem);
  } else if (pageType === 'closure_watch') {
    if (siteConfig.trafficSource) items.push({ href: '/traffic/', title: 'Traffic', kicker: 'Traffic', description: 'Current road incidents and closures.' });
    items.push({ href: '/events/', title: "What's on", kicker: 'Events', description: 'Community events this week.' });
    items.push({ href: '/city-hall/', title: 'City hall', kicker: 'City hall', description: 'Council and commission decisions, including school-district-adjacent items.' });
    // No arcade game here (owner spec Fas 4 2026-11-20): a page about school closures does not advertise a game.
  } else if (pageType === 'new_in_town') {
    const digest = await latestStoryByType('new_in_town_digest');
    if (digest) items.push(digest);
    items.push({ href: '/events/', title: "What's on", kicker: 'Events', description: 'Community events this week.' });
    if (siteConfig.trafficSource) items.push({ href: '/traffic/', title: 'Traffic', kicker: 'Traffic', description: 'Current road incidents and closures.' });
    if (gameItem) items.push(gameItem);
  } else if (pageType === 'events') {
    if (siteConfig.trafficSource) items.push({ href: '/traffic/', title: 'Traffic', kicker: 'Traffic', description: 'Current road incidents and closures.' });
    const weekly = await getLatestWeekly();
    if (weekly && weekly.occurs_at) {
      items.push({
        href: weekPageHref(weekly.occurs_at),
        title: weekly.title, kicker: 'This week', description: null,
      });
    }
    if (isSectionBuilt('facilities', siteConfig)) {
      items.push({ href: '/facilities/', title: 'Venues & facilities', kicker: 'Facilities', description: `Parks, libraries and ${forCountry(siteConfig.country, 'community centers', 'community centres')} that host these events.` });
    }
    items.push({ href: '/events/free/', title: 'Free things to do', kicker: 'Free', description: 'Always-free facilities and free events, in one place.' });
    items.push({ href: '/events/past/', title: 'Past events', kicker: 'Archive', description: 'Every community event covered here, by month.' });
    if (siteConfig.university) {
      items.push({ href: '/university/', title: `What's on at ${siteConfig.university.name}`, kicker: 'University', description: 'Athletics, music and more.' });
    } else if (siteConfig.hasWorkplaceWatch) {
      items.push({ href: '/workplace-watch/', title: 'Worker Pulse', kicker: 'Worker Pulse', description: `Employer review trends for ${siteConfig.cityName}.` });
    }
  } else if (pageType === 'university') {
    const [nextEvent] = await getUpcomingStories(['event'], 1);
    const nextEventHref = nextEvent ? linkTarget(nextEvent) : null;
    if (nextEvent && nextEventHref) {
      items.push({ href: nextEventHref, title: nextEvent.title, kicker: 'Events', description: formatOccursAt(nextEvent) });
    }
    items.push({ href: '/events/campus/', title: 'Arts & culture at SDSU', kicker: 'Events', description: 'Music, theater and special events on campus.' });
    items.push({ href: '/jackrabbits/', title: 'Jackrabbits', kicker: 'Sports', description: 'Schedule and results.' });
    if (siteConfig.trafficSource) items.push({ href: '/traffic/', title: 'Traffic', kicker: 'Traffic', description: 'Current road incidents and closures.' });
    if (gameItem) items.push(gameItem);
  } else if (pageType === 'workplace_watch') {
    // Owner 2026-12-03 (2), point 5: no link to the (closed) home-sales digest from this indexable page.
    // Real bug found building the topical authority handoff's Phase 3
    // (both description strings hardcoded "Moreno Valley" unconditionally,
    // even though hasWorkplaceWatch is also true for Broomfield -- a
    // leftover from when Worker Pulse was Moreno-Valley-only, never
    // updated when it was extended). siteConfig.cityName is correct for
    // every town this branch can ever run for. (The /jobs/ link went with /jobs/, owner 4 dec (1).)
    items.push({ href: '/events/', title: "What's on", kicker: 'Events', description: `This week in ${siteConfig.cityName}.` });
    if (gameItem) items.push(gameItem);
  } else if (pageType === 'city_hall') {
    items.push({ href: '/city-hall/archive/', title: 'Meeting archive', kicker: 'Archive', description: 'Every past meeting covered here, by month.' });
    items.push({ href: '/city-hall/projects/', title: 'Active city hall projects', kicker: 'City hall', description: 'Real developments and ordinances, tracked meeting by meeting.' });
    items.push({ href: '/events/', title: "What's on", kicker: 'Events', description: 'Community events this week.' });
  } else if (pageType === 'free_things' || pageType === 'holiday') {
    // /events/free/ and the holiday pages (help-resources Phase 3, owner 2026-12-09): only the town's /help/ page, and only where it is
    // built; otherwise nothing, and the module is not drawn.
    if (await helpPageIsBuilt()) items.push(HELP_RELATED_ITEM);
  } else if (pageType === 'facilities') {
    items.push({ href: '/events/free/', title: 'Free things to do', kicker: 'Free', description: 'Always-free facilities and free events, in one place.' });
    items.push({ href: '/facilities/', title: 'Venues & facilities', kicker: 'Facilities', description: 'Every park, library and civic building we track.' });
    items.push({ href: '/events/', title: "What's on", kicker: 'Events', description: 'Community events this week.' });
  }

  // Merge: each priority slot is promoted to the front, using the
  // EXISTING branch's own item for that href when one already exists
  // (several branches above already hand-tune a hub or fresh-digest link
  // with more specific wording than this generic layer's own default --
  // that specificity should always win, only the ORDERING changes) and
  // falling back to this layer's own generic item only where the existing
  // rules had a real gap (e.g. Broomfield's own /jobs/ page, which never
  // got a Work and Money link before this phase because the old branch
  // only checked `isMorenoValley`). Every remaining existing item follows,
  // in its original order -- nothing from the old rules is ever dropped.
  const priorityHrefs = new Set(priorityItems.map((p) => p.href));
  const merged: RelatedItem[] = priorityItems.map((p) => items.find((i) => i.href === p.href) ?? p);
  for (const item of items) {
    if (!priorityHrefs.has(item.href)) merged.push(item);
  }
  // Election 2026 (/vote): linked from city hall and events until the election is over (static, no copy of its content).
  const election = ELECTION_BY_TOWN[siteConfig.townId];
  if ((pageType === 'city_hall' || pageType === 'events') && election?.enabled
      && daysBetween(todayIn(siteConfig.timezone), election.election_date) >= 0) {
    merged.unshift({ href: '/vote/', title: 'How to vote', kicker: 'Election 2026', description: 'Key dates, where to vote and what is on the ballot, from official sources.' });
  }
  // The site's own words for the council pages, as the town says them (lib/british-copy.ts).
  const own = (t: string) => localCopy(t, siteConfig.townId);
  return merged.filter((item) => linksToBuiltSection(item.href, siteConfig)) // lib/sections.ts (F18 2026-11-13)
    .map((i) => (['/city-hall/', '/city-hall/projects/'].includes(i.href) ? { ...i, title: own(i.title), kicker: own(i.kicker), description: i.description && own(i.description) } : i));
}

/* -------------------------------------------------- strukturerad data ------ */

/** A City Council row straight from the meetings table (Legistar), for the council guide's "Coming up". */
export interface CouncilMeetingRow {
  meeting_date: string;
  time: string | null;
  location: string | null;
  agenda_url: string | null;
  agenda_status: string | null;
}

/** Upcoming City Council meetings, read directly from `meetings` (not stories). Only rows held in the
 *  council chambers: the Legistar calendar also lists off-site quorum notices for the same body (a
 *  parade, a ribbon cutting) that are not meetings residents can attend to speak at. Date-only column. */
export async function getUpcomingCouncilMeetings(limit = 6): Promise<CouncilMeetingRow[]> {
  return (await sql`
    SELECT meeting_date,
           raw_data->>'EventTime' AS time,
           replace(raw_data->>'EventLocation', E'

', ', ') AS location,
           agenda_url,
           raw_data->>'EventAgendaStatusName' AS agenda_status
      FROM meetings
     WHERE town_id = ${TOWN_ID}
       AND body = 'City Council'
       AND meeting_date >= (COALESCE(${pinnedNowIso()}::timestamptz, now()) AT TIME ZONE 'UTC')::date
       AND raw_data->>'EventLocation' ILIKE '%Chambers%'
     ORDER BY meeting_date ASC
     LIMIT ${limit}
  `) as CouncilMeetingRow[];
}

/** Meeting rows for the structured /city-hall/ view, from `meetings` directly (see lib/meetings-view.ts), each with the slug of
 *  its plain-language story when one exists and its text may be shown. The window starts a day back so a meeting later today is never cut off by the
 *  UTC-midnight anchor of a bare-date source; the caller decides what is still upcoming. */
export async function getMeetingRowsForView(limit = 80): Promise<MeetingRow[]> {
  return (await sql`
    SELECT m.id, m.body, m.meeting_date, m.agenda_url, m.minutes_url, m.raw_data, m.created_at, m.authority_id,
           (SELECT s.slug FROM stories s
             WHERE s.town_id = m.town_id AND s.meeting_id = m.id AND s.source_type = 'meeting' AND s.superseded_by_slug IS NULL
               AND COALESCE(s.generated_by, '') NOT LIKE 'ai:%' -- model-written text is withheld (lib/ai-text.ts): no link to an empty page
             ORDER BY s.published_at DESC LIMIT 1) AS story_slug
      FROM meetings m
     WHERE m.town_id = ${TOWN_ID}
       AND m.body IS NOT NULL
       AND m.meeting_date >= COALESCE(${pinnedNowIso()}::timestamptz, now()) - interval '1 day'
     ORDER BY m.meeting_date ASC
     LIMIT ${limit}
  `) as MeetingRow[];
}

/** Area hubs (A7a): the meetings held in the last `days` days, newest first, in the same row shape as getMeetingRowsForView
 *  (authority_id included, so lib/areas.ts meetingInArea can pick an area's own). */
export async function getRecentMeetingRows(days = 60, limit = 80): Promise<MeetingRow[]> {
  return (await sql`
    SELECT m.id, m.body, m.meeting_date, m.agenda_url, m.minutes_url, m.raw_data, m.created_at, m.authority_id,
           (SELECT s.slug FROM stories s
             WHERE s.town_id = m.town_id AND s.meeting_id = m.id AND s.source_type = 'meeting' AND s.superseded_by_slug IS NULL
               AND COALESCE(s.generated_by, '') NOT LIKE 'ai:%' -- model-written text is withheld (lib/ai-text.ts)
             ORDER BY s.published_at DESC LIMIT 1) AS story_slug
      FROM meetings m
     WHERE m.town_id = ${TOWN_ID}
       AND m.body IS NOT NULL
       AND m.meeting_date < COALESCE(${pinnedNowIso()}::timestamptz, now())
       AND m.meeting_date >= COALESCE(${pinnedNowIso()}::timestamptz, now()) - make_interval(days => ${days})
     ORDER BY m.meeting_date DESC
     LIMIT ${limit}
  `) as MeetingRow[];
}

/** Area hubs (A7a, decision 4): per meetings.authority_id, how many meetings, the last one held and the newest scrape, as dates in
 *  the town's zone. lib/areas.ts hubIndexDecision reads it. */
export async function getMeetingAuthorityStats(): Promise<import('./areas').AuthorityMeetingStats[]> {
  const tz = siteConfig.timezone;
  const rows = (await sql`
    SELECT authority_id, count(*)::int AS meetings,
           to_char(max((meeting_date AT TIME ZONE ${tz})::date)
                     FILTER (WHERE meeting_date <= COALESCE(${pinnedNowIso()}::timestamptz, now())), 'YYYY-MM-DD') AS last_held,
           to_char(max((created_at AT TIME ZONE ${tz})::date), 'YYYY-MM-DD') AS newest_scraped
      FROM meetings
     WHERE town_id = ${TOWN_ID} AND body IS NOT NULL
     GROUP BY authority_id
  `) as Array<{ authority_id: string | null; meetings: number; last_held: string | null; newest_scraped: string | null }>;
  return rows.map((r) => ({ authorityId: r.authority_id, meetings: Number(r.meetings), lastHeldYmd: r.last_held, newestScrapedYmd: r.newest_scraped }));
}

/** Designrunda d (2026-12-03): the meeting row each meeting story is about (stories.meeting_id), by story slug, for the archive's
 *  compact rows (organ, date, time, agenda and minutes links). A story without a meeting row is simply not in the map. */
export async function getStoryMeetings(): Promise<Map<string, import('./meeting-rows').StoryMeeting>> {
  const rows = (await sql`
    SELECT s.slug, m.body, m.meeting_date, m.agenda_url, m.minutes_url, m.raw_data
      FROM stories s JOIN meetings m ON m.id = s.meeting_id
     WHERE s.town_id = ${TOWN_ID} AND s.source_type IN ('meeting', 'meeting_followup')
  `) as Array<{ slug: string; body: string | null; meeting_date: string | Date; agenda_url: string | null; minutes_url: string | null; raw_data: Record<string, any> | null }>;
  return new Map(rows.map(({ slug, ...m }) => [slug, m]));
}

/** The sport_events rows of one program in the current season (see lib/sport-events.ts), soonest first. Local sports Phase 1: replaces
 *  getSeasonGames for /jackrabbits. Rows are never deleted, so the season window is applied here, not left to the table. */
export async function getSportEvents(programId: string, now: Date = buildNow()): Promise<SportEventRow[]> {
  const season = currentSeason(now, siteConfig.timezone);
  const rows = (await sql`
    SELECT id, sport, gender, start_at, tz, status, time_tba, neutral_site, exhibition, venue,
           home_program_id, home_name, away_program_id, away_name, score_home, score_away
      FROM sport_events
     WHERE town_id = ${TOWN_ID} AND program_id = ${programId} AND withdrawn_at IS NULL
       AND start_at >= ${season.start.toISOString()} AND start_at < ${season.end.toISOString()}
     ORDER BY start_at ASC, id ASC
  `) as Record<string, any>[];
  return rows.map((r) => ({
    id: Number(r.id), sport: r.sport, gender: r.gender, startAt: new Date(r.start_at), tz: r.tz, status: r.status,
    timeTba: r.time_tba, neutralSite: r.neutral_site, exhibition: r.exhibition, venue: r.venue,
    homeProgramId: r.home_program_id, homeName: r.home_name, awayProgramId: r.away_program_id, awayName: r.away_name,
    scoreHome: r.score_home, scoreAway: r.score_away,
  }));
}

/** A club team's games with the link back to where the schedule comes from (sport_events.url). Same season window as getSportEvents;
 *  a club program is never read by the pages that count the Jackrabbits record. */
export interface ClubGame extends SportEventRow { url: string | null }
export async function getClubGames(programId: string, now: Date = buildNow()): Promise<{ name: string; games: ClubGame[] } | null> {
  const season = currentSeason(now, siteConfig.timezone);
  const prog = (await sql`SELECT name FROM sport_programs WHERE town_id = ${TOWN_ID} AND id = ${programId}`) as Record<string, any>[];
  if (!prog.length) return null;
  const rows = (await sql`
    SELECT id, sport, gender, start_at, tz, status, time_tba, neutral_site, exhibition, venue, url,
           home_program_id, home_name, away_program_id, away_name, score_home, score_away
      FROM sport_events
     WHERE town_id = ${TOWN_ID} AND program_id = ${programId} AND withdrawn_at IS NULL
       AND start_at >= ${season.start.toISOString()} AND start_at < ${season.end.toISOString()}
     ORDER BY start_at ASC, id ASC
  `) as Record<string, any>[];
  return { name: prog[0].name, games: rows.map((r) => ({
    id: Number(r.id), sport: r.sport, gender: r.gender, startAt: new Date(r.start_at), tz: r.tz, status: r.status,
    timeTba: r.time_tba, neutralSite: r.neutral_site, exhibition: r.exhibition, venue: r.venue, url: r.url,
    homeProgramId: r.home_program_id, homeName: r.home_name, awayProgramId: r.away_program_id, awayName: r.away_name,
    scoreHome: r.score_home, scoreAway: r.score_away,
  })) };
}

/** sport_events rows for an export or feed (ICS, JSON, RSS, API route), already filtered: rows from a source whose terms forbid redistribution
 *  (Sportmonks) are dropped here and nowhere else decides it. Export builders must call THIS, never getSportEvents/getClubGames
 *  (no-redistribution.test.ts enforces it). Same season window as getSportEvents. */
export interface ExportableSportEvent extends SportEventRow { source: string; sourceUid: string }
export async function getExportableSportEvents(programId: string, now: Date = buildNow()): Promise<ExportableSportEvent[]> {
  const season = currentSeason(now, siteConfig.timezone);
  const rows = (await sql`
    SELECT id, source, source_uid, sport, gender, start_at, tz, status, time_tba, neutral_site, exhibition, venue,
           home_program_id, home_name, away_program_id, away_name, score_home, score_away
      FROM sport_events
     WHERE town_id = ${TOWN_ID} AND program_id = ${programId} AND withdrawn_at IS NULL
       AND start_at >= ${season.start.toISOString()} AND start_at < ${season.end.toISOString()}
     ORDER BY start_at ASC, id ASC
  `) as Record<string, any>[];
  // keepSportmonksTeams: second guard (owner 2026-12-04); Sportmonks rows are already dropped by exportableSportEvents.
  return exportableSportEvents(keepSportmonksTeams(rows.map((r) => ({
    id: Number(r.id), source: r.source as string, sourceUid: r.source_uid as string, sport: r.sport, gender: r.gender,
    startAt: new Date(r.start_at), tz: r.tz, status: r.status, timeTba: r.time_tba, neutralSite: r.neutral_site,
    exhibition: r.exhibition, venue: r.venue, homeProgramId: r.home_program_id, homeName: r.home_name,
    awayProgramId: r.away_program_id, awayName: r.away_name, scoreHome: r.score_home, scoreAway: r.score_away,
  })), townSportsBlock(TOWN_ID)));
}

/** The sports hub's rows (lib/sports-hub.ts, S6): every non-withdrawn row of the given programs from `from` to `to`. A PAGE reader:
 *  Sportmonks rows are included (display is allowed) and filtered on team_ids again in sports-hub hubGames; never use it for an export. */
export async function getHubSportEvents(programIds: string[], from: Date, to: Date): Promise<HubRow[]> {
  if (!programIds.length) return [];
  const rows = (await sql`
    SELECT id, source, program_id, home_program_id, home_name, away_program_id, away_name, start_at, tz, time_tba, status,
           score_home, score_away, venue, competition, url
      FROM sport_events
     WHERE town_id = ${TOWN_ID} AND program_id = ANY(${programIds}) AND withdrawn_at IS NULL
       AND start_at >= ${from.toISOString()} AND start_at < ${to.toISOString()}
     ORDER BY start_at ASC, id ASC
  `) as Record<string, any>[];
  return rows.map((r) => ({
    id: Number(r.id), source: r.source, programId: r.program_id, homeProgramId: r.home_program_id, homeName: r.home_name,
    awayProgramId: r.away_program_id, awayName: r.away_name, startAt: new Date(r.start_at), tz: r.tz, timeTba: Boolean(r.time_tba),
    status: r.status, scoreHome: r.score_home == null ? null : Number(r.score_home), scoreAway: r.score_away == null ? null : Number(r.score_away),
    venue: r.venue, competition: r.competition, url: r.url,
  }));
}

/** Jackrabbits games for the pages that list games next to other things. Read from sport_events through the shared rule in
 *  lib/sport-events.ts (lib/sport-games.ts only reshapes): current season only, upcoming = not started or in progress, exhibitions flagged. */
export async function getUpcomingGames(limit = 10): Promise<Game[]> {
  const now = buildNow();
  return upcomingGames(await getSportEvents('sdsu', now), 'sdsu', now, limit);
}

/** Every scheduled or final game of the current season, soonest first; `sport` is a team key (football, mbb, wbb, volleyball). */
export async function getSeasonGames(sport?: string): Promise<Game[]> {
  const now = buildNow();
  return gamesFromEvents(await getSportEvents('sdsu', now), 'sdsu', now, sport);
}

/** Alla matcher för orten, primary-lag (t.ex. 66ers för Moreno Valley) före
 *  secondary (LA-lagen i stort), sen datumordning -- sidan grupperar per
 *  team_name och Map-insättningsordningen följer denna sortering, så primary
 *  lag renderas överst utan att /sports.astro behöver sortera själv. */
export async function getRegionalSports(): Promise<RegionalGame[]> {
  return (await sql`
    SELECT league, team_name, team_abbr, opponent_name, home_away, game_date,
           game_time_utc, status, team_score, opponent_score, venue, relevance_tier
      FROM regional_sports_games
     WHERE town_id = ${TOWN_ID}
     ORDER BY relevance_tier, team_name, game_date ASC
  `) as RegionalGame[];
}

/** En rad ur school_alerts -- se db/migrations/010_school_alerts.sql och
 *  scrapers/parsers/school_alerts_v1.py. message är distriktets EGEN
 *  ordalydelse, oparafraserad -- rendera den rakt av, kör den aldrig genom
 *  någon AI-formatering. is_closure är förberäknad (nyckelordsmatchning) i
 *  parsern, inte här. */
export interface SchoolAlert {
  district: string;
  title: string | null;
  message: string;
  url: string | null;
  posted_at: string;
  is_closure: boolean;
}

/** Skolstängningar/förseningar/nödmeddelanden från de senaste dagarna --
 *  bannern på förstasidan visar bara DESSA (is_closure=true), inte hela
 *  distriktets allmänna meddelandeflöde (se school_alerts_v1.py:s
 *  moduldocstring för varför tabellen ändå innehåller alla poster).
 *  max_age_days är kort (3) med flit -- en stängningsnotis är bara relevant
 *  runt själva händelsen, till skillnad från NWS/county-varningar
 *  (getActiveAlerts, 14 dagar) som kan gälla en längre pågående situation. */
/** Fire/water restrictions (lib/restrictions.ts): per kind, the newest check (any state) and the newest check that was not
 *  'unknown'. Both are needed: a failed newest check means "unknown" even when an older one succeeded, and the page still says
 *  when the last successful check was. */
export async function getRestrictionChecks(): Promise<{ latest: RestrictionCheck[]; lastGood: RestrictionCheck[] }> {
  const [latest, lastGood] = await Promise.all([
    sql`SELECT DISTINCT ON (kind) kind, state, alerts, alert_count, source_url, checked_at
          FROM restriction_checks
         WHERE town_id = ${TOWN_ID} ORDER BY kind, checked_at DESC, id DESC`,
    sql`SELECT DISTINCT ON (kind) kind, state, alerts, alert_count, source_url, checked_at
          FROM restriction_checks
         WHERE town_id = ${TOWN_ID} AND state <> 'unknown' ORDER BY kind, checked_at DESC, id DESC`,
  ]);
  const norm = (rows: unknown[]) => (rows as RestrictionCheck[]).map((r) => ({
    ...r,
    alerts: Array.isArray(r.alerts) ? r.alerts.map((a) => ({ title: String(a.title ?? ''), since_at: a.since_at ?? null, url: a.url ?? null })) : null,
    checked_at: new Date(r.checked_at).toISOString(),
  }));
  return { latest: norm(latest), lastGood: norm(lastGood) };
}

export async function getActiveSchoolAlerts(maxAgeDays = 3): Promise<SchoolAlert[]> {
  return (await sql`
    SELECT district, title, message, url, posted_at, is_closure
      FROM school_alerts
     WHERE town_id = ${TOWN_ID}
       AND is_closure = true
       AND posted_at >= COALESCE(${pinnedNowIso()}::timestamptz, now()) - (${maxAgeDays} || ' days')::interval
     ORDER BY posted_at DESC
  `) as SchoolAlert[];
}

/** Active NWS alerts from the raw events table (source='nws_alert'), scoped
 *  to the alert-event names Closure Watch actually cares about (see
 *  siteConfig.closureWatch.relevantAlertEvents / configs/<town_id>.json's
 *  features.closure_watch.relevant_alert_events). Reads the RAW row, not the
 *  AI-formatted 'alert'-type story (see ai_pipeline/publish.py) -- the state
 *  machine needs the exact NWS event name for a deterministic match, and
 *  "not a new data source" (Handoff Feature A §2.2) means no AI in this
 *  path at all. */
async function getActiveWeatherAlerts(relevantEvents: string[]): Promise<WeatherAlert[]> {
  if (relevantEvents.length === 0) return [];
  const rows = (await sql`
    SELECT title, venue, url, starts_at, ends_at, raw_data
      FROM events
     WHERE town_id = ${TOWN_ID} AND source = 'nws_alert'
       AND title = ANY(${relevantEvents})
       AND starts_at >= COALESCE(${pinnedNowIso()}::timestamptz, now()) - interval '60 days'
     ORDER BY starts_at DESC
  `) as { title: string; venue: string | null; url: string | null; starts_at: string; ends_at: string | null; raw_data: Record<string, unknown> | null }[];
  // Same end rule as every other alert surface (lib/alerts.ts).
  const now = buildNow();
  return rows
    .filter((r) => isAlertActive({ ends_at: r.ends_at, starts_at: r.starts_at, title: r.title }, now, siteConfig.timezone))
    .map((r) => ({
    event: r.title,
    areaDesc: r.venue,
    url: r.url,
    startsAt: r.starts_at,
    endsAt: r.ends_at,
    headline: (r.raw_data?.headline as string) ?? null,
    description: (r.raw_data?.description as string) ?? null,
    instruction: (r.raw_data?.instruction as string) ?? null,
  }));
}

async function closureHistoryCount(alertEvent: string): Promise<number> {
  const rows = (await sql`
    SELECT count(*)::int AS n FROM closure_history
     WHERE town_id = ${TOWN_ID} AND alert_event = ${alertEvent}
  `) as { n: number }[];
  return rows[0]?.n ?? 0;
}

/**
 * Closure Watch's full page-render data: the state (Confirmed/Watch/Clear,
 * see lib/closure-watch.ts). No model-written prose is read (owner 2026-11-06).
 * Callers must already be town-gated (siteConfig.hasClosureWatch), same
 * pattern as getRelatedContent's 'university'/'workplace_watch' cases --
 * this throws if siteConfig.closureWatch is missing rather than silently
 * defaulting, since that would mean the two config systems drifted (see
 * tests/test_feature_flags.py, which should have already caught that).
 */
export async function getClosureWatchStatus(): Promise<ClosureWatchStatus> {
  const feat = siteConfig.closureWatch;
  if (!feat) throw new Error('getClosureWatchStatus() called but siteConfig.closureWatch is not set');

  const src = schoolAlertsSourceFor(TOWN_ID, feat.districtName);
  const [closures, alerts, runs] = await Promise.all([
    getActiveSchoolAlerts(),
    getActiveWeatherAlerts(feat.relevantAlertEvents),
    src ? getSchoolSourceRuns(src.key) : Promise.resolve({ latest: null, lastGood: null }),
  ]);
  const alert = alerts[0] ?? null;
  const historicalCount = alert ? await closureHistoryCount(alert.event) : 0;
  const minRequired = alert
    ? feat.minHistoricalClosuresForWatch[alert.event] ?? feat.minHistoricalClosuresForWatch.default ?? 0
    : 0;
  const source = schoolSourceHealth(src?.runs ?? false, runs.latest, runs.lastGood, { label: feat.noticesLabel, url: feat.districtUrl });
  return computeClosureWatchState(closures, alert, historicalCount, minRequired, source);
}

/** The district source's latest finished read (ok/degraded/error; skipped, stub, manual and still-running rows are not reads) and
 *  its latest successful one (owner 2026-12-05 p2: "Last checked" shows only that). */
async function getSchoolSourceRuns(sourceKey: string): Promise<{ latest: SchoolSourceRun | null; lastGood: SchoolSourceRun | null }> {
  const [latest, lastGood] = await Promise.all([
    sql`SELECT status, finished_at FROM scrape_runs
         WHERE town_id = ${TOWN_ID} AND source_key = ${sourceKey} AND status IN ('ok', 'degraded', 'error') AND finished_at IS NOT NULL
         ORDER BY started_at DESC LIMIT 1`,
    sql`SELECT status, finished_at FROM scrape_runs
         WHERE town_id = ${TOWN_ID} AND source_key = ${sourceKey} AND status IN ('ok', 'degraded') AND finished_at IS NOT NULL
         ORDER BY started_at DESC LIMIT 1`,
  ]);
  const norm = (rows: unknown[]): SchoolSourceRun | null => {
    const r = (rows as { status: string; finished_at: string }[])[0];
    return r ? { status: r.status, finished_at: new Date(r.finished_at).toISOString() } : null;
  };
  return { latest: norm(latest), lastGood: norm(lastGood) };
}

/** En rad ur local_businesses -- se db/migrations/031_local_businesses.sql
 *  och ai_pipeline/new_in_town_digest.py. Bara needs_review=false rader
 *  läses här: en 'closed'-uppgift med bara en källa är avsiktligt osynlig
 *  för sajten tills en andra, oberoende källa bekräftat den (se den
 *  modulens moduldocstring för hela tvåkälls-regeln) -- denna funktion är
 *  den enda platsen render-vägen läser tabellen, så det finns bara ETT
 *  ställe att komma ihåg det filtret. */
export interface LocalBusiness {
  name: string;
  category: string | null;
  status: 'opened' | 'opening_soon' | 'closed';
  address: string | null;
  source_url: string;
  source_name: string;
  reported_date: string | null;
  first_seen: string;
}

export async function getLocalBusinesses(limit = 60): Promise<LocalBusiness[]> {
  return (await sql`
    SELECT name, category, status, address, source_url, source_name, reported_date, first_seen
      FROM local_businesses
     WHERE town_id = ${TOWN_ID} AND needs_review = false
     ORDER BY first_seen DESC
     LIMIT ${limit}
  `) as LocalBusiness[];
}

/** En rad ur traffic_incidents -- se db/migrations/011_traffic_incidents.sql
 *  och scrapers/parsers/traffic_v1.py. Strukturerad data, ingen AI. */
export interface TrafficIncident {
  incident_type: string;
  title: string;
  description: string | null;
  road: string | null;
  severity: string | null;
  lat: number | null;
  lon: number | null;
  ends_at: string | null;
  last_seen_at: string;
  /** The source's own start time, when it gives one. Optional: only getTrafficIncidentsStartedSince() below reads it. */
  starts_at?: string | null;
  // Set once on insert, never touched by the ON CONFLICT DO UPDATE re-scrape
  // (see migration 011 and scrapers/parsers/traffic_v1.py's update_columns) --
  // the real "first seen" timestamp, unlike last_seen_at. Optional: only
  // getTrafficIncidentsFirstSeenInMonth() below needs it.
  created_at?: string;
}

/** Trafikincidenter som fortfarande verkar aktuella -- (a) ingen känd
 *  sluttid ELLER sluttiden är i framtiden, OCH (b) källan har rapporterat
 *  incidenten nyligen (senaste 3 timmarna). Del (b) behövs eftersom många
 *  CHP-incidenter aldrig får en explicit sluttid -- utan den skulle en
 *  incident från igår kväll fortsätta visas som "aktuell" för evigt.
 *
 *  FAS 2: sorterar nu på severity (closure > injury > incident > planned,
 *  se traffic_v1.py:_classify_severity) före last_seen_at, så det
 *  allvarligaste ligger överst i stället för bara senast sedd. */
export async function getActiveTrafficIncidents(maxAgeHours = 3): Promise<TrafficIncident[]> {
  return (await sql`
    SELECT incident_type, title, description, road, severity, lat, lon, ends_at, last_seen_at
      FROM traffic_incidents
     WHERE town_id = ${TOWN_ID} AND incident_type <> 'transit_alert' -- road incidents only (transit: getTransitAlertsListedAt)
       AND (ends_at IS NULL OR ends_at >= COALESCE(${pinnedNowIso()}::timestamptz, now()))
       AND last_seen_at >= COALESCE(${pinnedNowIso()}::timestamptz, now()) - (${maxAgeHours} || ' hours')::interval
     ORDER BY
       CASE severity WHEN 'closure' THEN 0 WHEN 'injury' THEN 1 WHEN 'incident' THEN 2 WHEN 'planned' THEN 3 ELSE 4 END,
       last_seen_at DESC
  `) as TrafficIncident[];
}

/** Traffic Phase 5: the empty state ("No incidents in <Town> right now")
 *  needs a "last checked" time even when zero incidents pass the In-
 *  Town/Approach-roads filter (or even when the raw feed itself currently
 *  has nothing active) -- this is deliberately NOT scoped by the same
 *  maxAgeHours/ends_at filters getActiveTrafficIncidents() uses, since
 *  it answers a different question ("when did we last hear from the
 *  source at all", not "is anything active right now"). Null only when
 *  this town has never stored a single incident. */
export async function getTrafficLastChecked(): Promise<string | null> {
  const rows = await sql`
    SELECT MAX(last_seen_at) AS last_checked FROM traffic_incidents WHERE town_id = ${TOWN_ID} AND incident_type <> 'transit_alert'
  `;
  return (rows[0] as { last_checked: string | null })?.last_checked ?? null;
}

/** /traffic/: the latest FINISHED successful read of the traffic feed (scrape_runs). A run still in progress ('running', no
 *  finished_at) or one that failed is never the latest read. The page takes every time from this one row (lib/traffic-read.ts):
 *  started_at cuts the list and decides "out of date", finished_at is the clock shown. */
export interface TrafficReadRun { status: string; started_at: string; finished_at: string | null }
/** finished_at of a source's latest successful read (scrape_runs status ok), or null. /city-hall/ shows it while city_meetings
 *  is paused (lib/meetings-paused.ts). */
export async function getLastOkRun(sourceKey: string): Promise<string | null> {
  const rows = await sql`
    SELECT finished_at FROM scrape_runs
     WHERE town_id = ${TOWN_ID} AND source_key = ${sourceKey} AND status = 'ok' AND finished_at IS NOT NULL
     ORDER BY finished_at DESC LIMIT 1
  `;
  const at = (rows[0] as { finished_at: string | Date } | undefined)?.finished_at;
  return at ? new Date(at).toISOString() : null;
}

/** /traffic/ for a transit-alerts town (pages/[transit].astro): the latest finished ok read of `sourceKey`, the same rule as below. */
export async function getLatestOkRead(sourceKey: string): Promise<TrafficReadRun | null> {
  const rows = await sql`
    SELECT status, started_at, finished_at FROM scrape_runs
     WHERE town_id = ${TOWN_ID} AND source_key = ${sourceKey} AND status = 'ok' AND finished_at IS NOT NULL
     ORDER BY started_at DESC LIMIT 1
  `;
  return (rows[0] as TrafficReadRun | undefined) ?? null;
}

/** The transit alerts the read that started at `readStart` listed (cta_alerts_v1 stamps last_seen_at per read), not yet ended. */
export async function getTransitAlertsListedAt(readStart: string): Promise<import('./transit-alerts').TransitAlertRow[]> {
  return (await sql`
    SELECT external_incident_id, title, description, road, starts_at, ends_at, last_seen_at, raw_data
      FROM traffic_incidents
     WHERE town_id = ${TOWN_ID} AND incident_type = 'transit_alert'
       AND last_seen_at >= ${readStart}
       AND (ends_at IS NULL OR ends_at >= COALESCE(${pinnedNowIso()}::timestamptz, now()))
     ORDER BY starts_at ASC NULLS FIRST, external_incident_id
  `) as import('./transit-alerts').TransitAlertRow[];
}

export async function getTrafficLatestRead(): Promise<TrafficReadRun | null> {
  const rows = await sql`
    SELECT status, started_at, finished_at FROM scrape_runs
     WHERE town_id = ${TOWN_ID} AND source_key = 'traffic' AND status = 'ok' AND finished_at IS NOT NULL
     ORDER BY started_at DESC LIMIT 1
  `;
  return (rows[0] as TrafficReadRun | undefined) ?? null;
}

/** /traffic/: the incidents the read that started at `readStart` reported (last_seen_at stamped during that run), not yet cleared.
 *  The page is static and the feed is read on a schedule, so the 3-hour window of getActiveTrafficIncidents() -- counted at build time
 *  -- emptied the list on any build more than 3 h after a read (2026-11-11). Whether the read is too old to call "current" is the
 *  page's decision (lib/traffic-read.ts), on the same readStart. */
export async function getTrafficIncidentsListedAt(readStart: string): Promise<TrafficIncident[]> {
  return (await sql`
    SELECT incident_type, title, description, road, severity, lat, lon, ends_at, last_seen_at
      FROM traffic_incidents
     WHERE town_id = ${TOWN_ID} AND incident_type <> 'transit_alert' -- road incidents only (transit: getTransitAlertsListedAt)
       AND last_seen_at >= ${readStart}
       AND (ends_at IS NULL OR ends_at >= COALESCE(${pinnedNowIso()}::timestamptz, now()))
     ORDER BY
       CASE severity WHEN 'closure' THEN 0 WHEN 'injury' THEN 1 WHEN 'incident' THEN 2 WHEN 'planned' THEN 3 ELSE 4 END,
       last_seen_at DESC
  `) as TrafficIncident[];
}

/** /traffic/ "Earlier this week" (lib/traffic-earlier.ts): every incident that started (the source's start time, else when a read first
 *  saw it) within the last `days` days, active or not; the page drops the ones still listed and the ones outside town. */
export async function getTrafficIncidentsStartedSince(days: number): Promise<TrafficIncident[]> {
  return (await sql`
    SELECT incident_type, title, description, road, severity, lat, lon, starts_at, ends_at, last_seen_at, created_at
      FROM traffic_incidents
     WHERE town_id = ${TOWN_ID} AND incident_type <> 'transit_alert' -- road incidents only (transit: getTransitAlertsListedAt)
       AND COALESCE(starts_at, created_at) >= COALESCE(${pinnedNowIso()}::timestamptz, now()) - (${days} || ' days')::interval
  `) as TrafficIncident[];
}

/** Month in Review: every incident whose `created_at` -- the real "first
 *  seen" timestamp, see TrafficIncident's own comment -- falls in
 *  [start, end). Counts each incident exactly once, in the month it was
 *  first scraped, never re-counted for a later month it happened to still
 *  be last_seen_at-bumped in. Unfiltered by zone -- callers re-classify
 *  with classifyTrafficIncident(), same as traffic.astro, to apply the
 *  identical boundary/corridor rules. */
export async function getTrafficIncidentsFirstSeenInMonth(start: Date, end: Date): Promise<TrafficIncident[]> {
  return (await sql`
    SELECT incident_type, title, description, road, severity, lat, lon, ends_at, last_seen_at, created_at
      FROM traffic_incidents
     WHERE town_id = ${TOWN_ID} AND incident_type <> 'transit_alert' -- road incidents only (transit: getTransitAlertsListedAt)
       AND created_at >= ${start.toISOString()} AND created_at < ${end.toISOString()}
  `) as TrafficIncident[];
}

/** Earliest `created_at` ever recorded for this town -- the global floor
 *  Month in Review uses to decide whether a given month has FULL coverage
 *  (the scraper was already running for the whole month) or only PARTIAL
 *  (this is the very month the scraper started) or NONE (before that). */
export async function getTrafficIncidentsFirstEverSeen(): Promise<string | null> {
  const rows = await sql`
    SELECT MIN(created_at) AS first_seen FROM traffic_incidents WHERE town_id = ${TOWN_ID} AND incident_type <> 'transit_alert'
  `;
  return (rows[0] as { first_seen: string | null })?.first_seen ?? null;
}

/** FAS 2: rå CHP/Caltrans-text ("C74-R12 WB 91 FROM ADAMS TO VB 3/4 LNS
 *  CLOSED") är genuint svårläst för en vanlig läsare. Ordlistan expanderar
 *  bara TERMER VI ÄR SÄKRA PÅ (riktningsförkortningar, "LNS"->"lanes" osv)
 *  -- allt annat (vägnummer, tvetydiga förkortningar som "VB", gatunamn)
 *  lämnas orört i stället för att gissa vad de betyder (husregel: attribuera,
 *  påstå aldrig). Källtexten finns alltid kvar oförändrad bredvid (se
 *  traffic.astro:s "view source" expander) så ingen information göms. */
const _TRAFFIC_GLOSSARY: Record<string, string> = {
  WB: 'Westbound', EB: 'Eastbound', NB: 'Northbound', SB: 'Southbound',
  LNS: 'lanes', LN: 'lane', RAMP: 'ramp', XING: 'crossing', SHLDR: 'shoulder',
  TC: 'traffic collision', INJ: 'with injuries reported', VEH: 'vehicle',
  CONST: 'construction', MAINT: 'maintenance', DEBRIS: 'debris in roadway',
  OVERTURNED: 'overturned vehicle', SIGALERT: 'Sig-alert (major delay expected)',
};

export function plainLanguageTraffic(text: string | null): string | null {
  if (!text) return text;
  return text
    .split(/(\s+)/)
    .map((token) => {
      const bare = token.replace(/[.,;:]+$/, '');
      const upper = bare.toUpperCase();
      if (_TRAFFIC_GLOSSARY[upper]) {
        return token.replace(bare, _TRAFFIC_GLOSSARY[upper]);
      }
      return token;
    })
    .join('');
}

/** Samma som formatTime men med explicit tidszonsförkortning ("3:45 PM PDT")
 *  -- traffic.astro-specifikt (se husreglerna: "raw scanner jargon" gäller
 *  även en tyst, oetiketterad tidszon). Inte i formatTime självt: skulle
 *  ändra utseendet på bylines/datumstämplar sitewide utan att det bads om. */
export function formatTimeWithZone(value: string | null): string {
  if (!value) return '';
  if (siteConfig.country === 'gb') return formatClockCompact(new Date(value), TZ);
  return new Date(value).toLocaleTimeString('en-US', {
    hour: 'numeric', minute: '2-digit', timeZone: TZ, timeZoneName: 'short',
  });
}

// The jobs queries (Adzuna rows) were removed with /jobs/ (owner 4 dec (1), point 3); the jobs table itself is untouched.

/** En rad ur sdsu_events -- se db/migrations/013_sdsu_events.sql,
 *  db/migrations/015_sdsu_events_bucket.sql och
 *  scrapers/parsers/sdsu_events_v1.py. teaser är källans EGEN korta
 *  sammanfattning, aldrig en fullständig eventbeskrivning -- se parserns
 *  moduldocstring för upphovsrättsresonemanget.
 *
 *  bucket avgör vilken sida en rad hör hemma på ("university" -> /university,
 *  "arts_culture" -> /events, se sdsu_events_v1.py:s BUCKET_MAP) --
 *  is_filtered/filter_reason flaggar internt/icke-publikt brus (invite-only,
 *  pensionsmottagningar) som INTE ska visas någonstans men som ändå finns
 *  kvar i tabellen, se parserns moduldocstring "BORTFILTRERING". Alla
 *  frågor nedan filtrerar därför uttryckligen på bucket och
 *  `NOT is_filtered` -- ingen fråga mot den här tabellen ska glömma det. */
export interface SdsuEvent {
  external_event_id: string;
  title: string;
  teaser: string | null;
  location: string | null;
  starts_at: string | null;
  ends_at: string | null;
  categories: string[];
  primary_category: string | null;
  event_url: string;
}

/** Kommande SDSU-evenemang för /university (bucket="university": Athletics +
 *  Camps/Conferences -- se sdsu_events_v1.py:s BUCKET_MAP för
 *  arts_culture-uppdelningen). En liten "redan börjat men inte slut"-
 *  marginal (3 h) i stället för strikt now() -- annars försvinner ett
 *  pågående evenemang ur listan mitt under tiden det äger rum. */
export async function getUpcomingSdsuEvents(limit = 60): Promise<SdsuEvent[]> {
  return (await sql`
    SELECT external_event_id, title, teaser, location, starts_at, ends_at,
           categories, primary_category, event_url
      FROM sdsu_events
     WHERE town_id = ${TOWN_ID}
       AND bucket = 'university'
       AND NOT is_filtered
       AND starts_at >= COALESCE(${pinnedNowIso()}::timestamptz, now()) - interval '3 hours'
     ORDER BY starts_at ASC
     LIMIT ${limit}
  `) as SdsuEvent[];
}

/** Kommande "Arts & Culture"-evenemang för /events (bucket="arts_culture":
 *  Music + Special Events + Theatre/Dance, plus museum-/trädgårdsvenue-
 *  överstyrning -- se sdsu_events_v1.py). Renderas där via samma
 *  StoryCard-komponent som stadens övriga events, med en href/kicker-
 *  override eftersom de inte har en egen /s/[slug]-sida (se StoryCard.astro). */
export async function getUpcomingArtsEvents(limit = 40): Promise<SdsuEvent[]> {
  return (await sql`
    SELECT external_event_id, title, teaser, location, starts_at, ends_at,
           categories, primary_category, event_url
      FROM sdsu_events
     WHERE town_id = ${TOWN_ID}
       AND bucket = 'arts_culture'
       AND NOT is_filtered
       AND starts_at >= COALESCE(${pinnedNowIso()}::timestamptz, now()) - interval '3 hours'
     ORDER BY starts_at ASC
     LIMIT ${limit}
  `) as SdsuEvent[];
}

/** Every arts_culture SDSU event, no date floor -- unlike
 *  getUpcomingArtsEvents() above (upcoming-only, for /events), this is for
 *  /this-week/[week].astro's archive weeks, which need past SDSU events too.
 *  town-scoped as always -- naturally empty for towns with no SDSU feed
 *  (e.g. Moreno Valley), same pattern as getRegionalSports() being
 *  naturally empty for Brookings. Limit is generous headroom, not a real
 *  cap: confirmed live at 122 rows for Brookings' whole ~5-month feed. */
/** SDSU calendar events (athletics, campus and arts buckets) starting in [start, end): the deterministic list under a
 *  university digest's short introduction (/s/university-digest-*, grouped by lib/week-groups.ts). */
export async function getSdsuEventsBetween(start: Date, end: Date): Promise<(SdsuEvent & { bucket: string })[]> {
  return (await sql`
    SELECT external_event_id, title, teaser, location, starts_at, ends_at,
           categories, primary_category, event_url, bucket
      FROM sdsu_events
     WHERE town_id = ${TOWN_ID}
       AND bucket IN ('university', 'arts_culture')
       AND NOT is_filtered
       AND starts_at >= ${start.toISOString()}
       AND starts_at < ${end.toISOString()}
     ORDER BY starts_at ASC
  `) as (SdsuEvent & { bucket: string })[];
}

export async function getAllArtsEvents(limit = 1000): Promise<SdsuEvent[]> {
  return (await sql`
    SELECT external_event_id, title, teaser, location, starts_at, ends_at,
           categories, primary_category, event_url
      FROM sdsu_events
     WHERE town_id = ${TOWN_ID}
       AND bucket = 'arts_culture'
       AND NOT is_filtered
     ORDER BY starts_at ASC
     LIMIT ${limit}
  `) as SdsuEvent[];
}

/** En rad ur academic_calendar_dates -- se db/migrations/014_academic_calendar.sql
 *  och data/academic_calendar/<town_id>.json (handkuraterat, se
 *  scripts/seed_academic_calendar.py). */
export interface AcademicDate {
  label: string;
  term: string | null;
  category: string | null;
  starts_on: string;
  ends_on: string | null;
}

/** De närmaste akademiska nyckeldatumen -- bara "next up"-ribbon, inte en
 *  full terminskalender (se /university.astro). Ett datumintervall som
 *  redan börjat men inte slutat (t.ex. pågående lovvecka) räknas som
 *  fortfarande relevant, inte förbi. */
export async function getUpcomingAcademicDates(limit = 2): Promise<AcademicDate[]> {
  return (await sql`
    SELECT label, term, category, starts_on, ends_on
      FROM academic_calendar_dates
     WHERE town_id = ${TOWN_ID}
       AND COALESCE(ends_on, starts_on) >= COALESCE(${pinnedNowIso()}::timestamptz::date, CURRENT_DATE)
     ORDER BY starts_on ASC
     LIMIT ${limit}
  `) as AcademicDate[];
}

/** Academic dates overlapping [startDay, endDay] (YYYY-MM-DD, inclusive), for the university digest (lib/university-digest.ts
 *  narrows them to the week + its lookahead). */
export async function getAcademicDatesBetween(startDay: string, endDay: string): Promise<AcademicDate[]> {
  return (await sql`
    SELECT label, term, category, starts_on::text AS starts_on, ends_on::text AS ends_on
      FROM academic_calendar_dates
     WHERE town_id = ${TOWN_ID}
       AND starts_on <= ${endDay}::date
       AND COALESCE(ends_on, starts_on) >= ${startDay}::date
     ORDER BY starts_on ASC
  `) as AcademicDate[];
}

/** Nästa "marquee"-evenemang -- ATHLETICS-ONLY (Music flyttades till
 *  arts_culture/-events i editorial-omorganiseringen, se
 *  sdsu_events_v1.py:s moduldocstring "EDITORIAL-OMORGANISERING") -- till
 *  förstasidans rail, samma roll som getNextRegionalGame() fyller för
 *  regional sport. Konkurrerar om SAMMA rail-slot som Jackrabbits nästa
 *  match för Brookings (se index.astro) -- ett eget, smalt query i stället
 *  för att hämta alla getUpcomingSdsuEvents() bara för förstasidans enda rad. */
export async function getNextSdsuMarqueeEvent(): Promise<SdsuEvent | null> {
  const rows = (await sql`
    SELECT external_event_id, title, teaser, location, starts_at, ends_at,
           categories, primary_category, event_url
      FROM sdsu_events
     WHERE town_id = ${TOWN_ID}
       AND bucket = 'university'
       AND NOT is_filtered
       AND primary_category = 'Athletics'
       AND starts_at >= COALESCE(${pinnedNowIso()}::timestamptz, now()) - interval '3 hours'
     ORDER BY starts_at ASC
     LIMIT 1
  `) as SdsuEvent[];
  return rows[0] ?? null;
}

/** Nästa ospelade/pågående match bland primary-lagen -- till förstasidans
 *  högerfält (samma roll som getUpcomingGames(1) fyller för Jackrabbits,
 *  se index.astro). Ett separat, smalt query i stället för att hämta hela
 *  getRegionalSports() och filtrera i Astro-lagret -- förstasidan behöver
 *  bara en rad, inte hela ortens säsong. */
export async function getNextRegionalGame(): Promise<RegionalGame | null> {
  const rows = (await sql`
    SELECT league, team_name, team_abbr, opponent_name, home_away, game_date,
           game_time_utc, status, team_score, opponent_score, venue, relevance_tier
      FROM regional_sports_games
     WHERE town_id = ${TOWN_ID}
       AND relevance_tier = 'primary'
       AND status IN ('scheduled', 'live')
     ORDER BY game_date ASC
     LIMIT 1
  `) as RegionalGame[];
  return rows[0] ?? null;
}

export async function getWeather(): Promise<WeatherPeriod[]> {
  const rows = (await sql`
    SELECT payload
      FROM weather_snapshots
     WHERE town_id = ${TOWN_ID}
     ORDER BY observed_for DESC
     LIMIT 1
  `) as { payload: { periods?: WeatherPeriod[] } }[];
  return rows[0]?.payload?.periods ?? [];
}

/** FAS 2: timprognos (~24h framåt) -- se scrapers/parsers/noaa.py. Samma rad/
 *  snapshot som getWeather(), bara ett annat fält i samma payload -- ingen
 *  extra fråga mot en egen tabell. */
export async function getHourlyWeather(): Promise<HourlyWeatherPeriod[]> {
  const rows = (await sql`
    SELECT payload
      FROM weather_snapshots
     WHERE town_id = ${TOWN_ID}
     ORDER BY observed_for DESC
     LIMIT 1
  `) as { payload: { hourly?: HourlyWeatherPeriod[] } }[];
  return rows[0]?.payload?.hourly ?? [];
}

/** The latest stored forecast with what the weather page needs beyond periods/hourly: fetched_at (optional in older payloads) and the
 *  daytime/night periods of the two snapshots before it, for "Warmer than yesterday". One query. */
export interface WeatherSnapshot {
  periods: WeatherPeriod[];
  hourly: HourlyWeatherPeriod[];
  fetchedAt: string | null;
  earlierPeriods: WeatherPeriod[][];
}
export async function getWeatherSnapshot(): Promise<WeatherSnapshot> {
  const rows = (await sql`
    SELECT payload
      FROM weather_snapshots
     WHERE town_id = ${TOWN_ID}
     ORDER BY observed_for DESC
     LIMIT 3
  `) as { payload: { periods?: WeatherPeriod[]; hourly?: HourlyWeatherPeriod[]; fetched_at?: string } | null }[];
  const latest = rows[0]?.payload;
  return {
    periods: latest?.periods ?? [],
    hourly: latest?.hourly ?? [],
    fetchedAt: typeof latest?.fetched_at === 'string' ? latest.fetched_at : null,
    earlierPeriods: rows.slice(1).map((r) => r.payload?.periods ?? []),
  };
}

export async function getAgPrices(): Promise<AgPrice[]> {
  return (await sql`
    SELECT DISTINCT ON (commodity) commodity, price, unit, as_of
      FROM ag_prices
     WHERE town_id = ${TOWN_ID}
     ORDER BY commodity, as_of DESC
  `) as AgPrice[];
}

/** Month-difference between two "YYYY-MM-01"-shaped as_of values -- used
 *  only to find the real stored row 12 calendar months back, never to
 *  fabricate one. */
function monthsBetween(a: string, b: string): number {
  const da = new Date(a), db_ = new Date(b);
  return (db_.getUTCFullYear() - da.getUTCFullYear()) * 12 + (db_.getUTCMonth() - da.getUTCMonth());
}

/** Every stored monthly row per commodity, with direction/trend derived
 *  from real adjacent rows (never assumed) -- see AgPriceSeries and
 *  NEEDS-HUMAN-REVIEW.md "Brookings — Farm Report Depth". Previous fix
 *  (getAgPrices above) also corrected: that query picked the most
 *  recently-INSERTED row (created_at DESC), not the most recent REPORTING
 *  PERIOD (as_of DESC) -- harmless when only one row per commodity ever
 *  existed, a real bug once usda.py started storing full history in one
 *  batch, where insert order isn't guaranteed to match chronological order. */
export async function getAgPriceSeries(): Promise<AgPriceSeries[]> {
  const rows = (await sql`
    SELECT commodity, price, unit, as_of
      FROM ag_prices
     WHERE town_id = ${TOWN_ID} AND price IS NOT NULL AND as_of IS NOT NULL
     ORDER BY commodity, as_of ASC
  `) as { commodity: string; price: number; unit: string | null; as_of: string }[];

  const byCommodity = new Map<string, typeof rows>();
  for (const row of rows) {
    if (!byCommodity.has(row.commodity)) byCommodity.set(row.commodity, []);
    byCommodity.get(row.commodity)!.push(row);
  }

  const series: AgPriceSeries[] = [];
  for (const [commodity, history] of byCommodity) {
    if (history.length === 0) continue;
    const latest = history[history.length - 1];
    const previous = history.length >= 2 ? history[history.length - 2] : null;
    const yearAgo = history.slice(0, -1).find((r) => monthsBetween(r.as_of, latest.as_of) === 12) ?? null;
    const prices = history.map((r) => Number(r.price));
    series.push({
      commodity,
      unit: latest.unit,
      latest: { price: Number(latest.price), as_of: latest.as_of },
      previous: previous ? { price: Number(previous.price), as_of: previous.as_of } : null,
      yearAgo: yearAgo ? { price: Number(yearAgo.price), as_of: yearAgo.as_of } : null,
      history: history.map((r) => ({ price: Number(r.price), as_of: r.as_of })),
      rangeMin: Math.min(...prices),
      rangeMax: Math.max(...prices),
    });
  }

  // Matchar usda.py:s DISPLAY_ORDER (SD-relevans, inte alfabetiskt) --
  // duplicerad här medvetet snarare än importerad, samma "liten delad
  // algoritm hellre än en cross-language modul"-avvägning som
  // venue_registry.py/db.ts redan gör på andra ställen i den här kodbasen.
  // Ett commodity som inte finns i listan (borde inte hända, men inte värt
  // att krascha på) hamnar sist snarare än att försvinna.
  const DISPLAY_ORDER = ["corn", "soybeans", "wheat", "sunflowers", "oats", "cattle", "hogs"];
  series.sort((a, b) => {
    const ia = DISPLAY_ORDER.indexOf(a.commodity);
    const ib = DISPLAY_ORDER.indexOf(b.commodity);
    return (ia === -1 ? DISPLAY_ORDER.length : ia) - (ib === -1 ? DISPLAY_ORDER.length : ib);
  });
  return series;
}

/** property_sales is read only by Month in Review (Moreno Valley). The /home-sales/ pages are gone (owner 3 dec (10), A2).
 *  sale_date is a plain calendar date: format with formatCalendarDate(), not formatDate(). */
/** Month in Review: every recorded sale whose sale_date falls in
 *  [start, end). Mirrors ai_pipeline/home_sales_digest.py's own
 *  collect_month() query shape exactly (same bounds, same columns) so this
 *  page's sales numbers can never disagree with the real monthly digest's
 *  -- see lib/home-sales.ts's isOutlierSale() for the outlier exclusion
 *  callers apply before computing a median. */
export async function getPropertySalesInMonth(start: Date, end: Date): Promise<PropertySale[]> {
  return (await sql`
    SELECT address, sale_price, sale_date
      FROM property_sales
     WHERE town_id = ${TOWN_ID}
       AND sale_date >= ${start.toISOString().slice(0, 10)}
       AND sale_date < ${end.toISOString().slice(0, 10)}
  `) as PropertySale[];
}

/** Most recent recorded sale date for this town. Month in Review uses it to tell "this
 *  month's data hasn't arrived yet" apart from "this month really had
 *  zero sales". */
export async function getMostRecentPropertySaleDate(): Promise<string | null> {
  const rows = await sql`
    SELECT MAX(sale_date) AS most_recent FROM property_sales WHERE town_id = ${TOWN_ID}
  `;
  return (rows[0] as { most_recent: string | null })?.most_recent ?? null;
}

/**
 * Lokala anläggningar (bibliotek, parker, city hall, ...) -- HANDKURERAD FAKTA,
 * inte skrapad. Se db/migrations/007_facilities.sql och scripts/seed_facilities.py
 * för varifrån datat kommer.
 *
 * Till skillnad från property_sales ovan FÅR varje anläggning en egen sida
 * (site/src/pages/facilities/[slug].astro). Det är medvetet, inte en
 * inkonsekvens med "en story per rad är scaled content"-principen: en
 * husförsäljning är en av tusentals identiska rader utan egen identitet,
 * men "Moreno Valley Main Library" är en specifik, namngiven plats som
 * folk faktiskt söker efter vid namn (bekräftat i Search Console: sökningar
 * som "moreno valley main library", "lasselle sports park", "mv library"
 * stod för nästan alla exponeringar sajten fick, men gav noll klick eftersom
 * ingen sida besvarade frågan). Fem-åtta sådana sidor med genuin, unik text
 * per anläggning är en normal katalogsida, inte skalat innehåll.
 *
 * Broomfield place-layer handoff, Step 2: the underlying table is now
 * `places` (renamed from `facilities`, db/migrations/045_facilities_to_places.sql)
 * -- this interface, getFacilities()/getFacilityBySlug() and every existing
 * /facilities/ route deliberately KEEP their current names. Brookings and
 * Moreno Valley's existing routes/columns are completely unaffected by the
 * rename; only Broomfield's new /place/[slug] template (see that handoff)
 * reads the place-layer-specific columns/tables this interface doesn't
 * carry (place_hours, place_hours_exceptions, is_free, ...).
 */
export interface Facility {
  slug: string;
  name: string;
  category: string;
  address: string | null;
  phone: string | null;
  website: string | null;
  hours_text: string | null;
  /** Set for a place in lib/hours-link-only.ts: its own hours are dropped and the page links to this instead. */
  hours_link?: HoursLink | null;
  description: string | null;
  source_url: string | null;
  verified_date: string | null;
  // Added by db/migrations/020_event_venue_resolution.sql for Event
  // JSON-LD venue resolution (see ai_pipeline/venue_registry.py) -- aliases
  // are every raw scraped venue string seen for this facility; street_address
  // + postal_code must BOTH be present for a resolved facility to count as
  // rich-result-eligible, see hasResolvedAddress().
  aliases: string[];
  street_address: string | null;
  postal_code: string | null;
  lat: number | null;
  lon: number | null;
  // Added by db/migrations/026_facility_images.sql for Venue & Category
  // Image Identity (see lib/images.ts) -- a DIFFERENT alias list than
  // `aliases` above: `aliases` matches a full scraped LOCATION string,
  // name_aliases matches a story title's colon-delimited venue PREFIX
  // specifically (see lib/images.ts's module docstring for why). Both
  // image_path/image_alt are NULL until a bespoke illustration has
  // actually been generated and seeded for that facility -- most
  // facilities (parks, community centers) never get one and fall through
  // to the category-image tier instead.
  image_path: string | null;
  image_alt: string | null;
  name_aliases: string[];
  // Added by db/migrations/028_facility_image_attribution.sql -- see that
  // migration's own comment. NULL for a facility with no image, same as
  // image_path/image_alt above.
  image_attribution_text: string | null;
  image_attribution_url: string | null;
  // Also added by db/migrations/028_facility_image_attribution.sql (see
  // that migration's own comment): true when a venue could NOT be matched
  // to a real photo of that specific building -- "a punch list for a human
  // to revisit later... not rendered anywhere on the site itself" per the
  // migration's own original scope. Sitewide presentation-layer pass:
  // exposed to the frontend for the first time so /facilities can honor it
  // directly (never render an unverified image, text-only instead) rather
  // than relying solely on image_path staying NULL for that case.
  image_needs_review: boolean;
  // Added by db/migrations/038_facility_hours_structured.sql (Recurring-
  // traffic layer, Phase 2) -- backfilled from hours_text by
  // ai_pipeline/facility_hours.py's deterministic parser (see
  // scripts/migrate_facility_hours.py), never hand-written. NULL whenever
  // hours_text itself is NULL (no data at all) OR the parser couldn't
  // confidently read it (see hours_needs_review) -- callers must fall back
  // to rendering hours_text as plain text in both those cases, see
  // lib/facility-hours.ts's computeOpenStatus() for the "is it open right
  // now" computation this field actually powers.
  // A plain week, or the season form (lib/hours-spec.ts StoredHours, order D 2026-11-25).
  hours_structured: StoredHours | null;
  // True only when hours_text is set but the parser flagged it (an
  // open-ended time, an unparsed caveat, ...) -- see facility_hours.py's
  // own docstring. False (the column's default) covers BOTH "no hours_text
  // at all" and "parsed successfully"; this field only distinguishes the
  // one state that actually wants a human's attention.
  hours_needs_review: boolean;
  // Facilities Traffic Pass, 2026-10-03: merged in from the former
  // Broomfield-only PlaceDetail interface (deleted) -- Search Console
  // showed no canonical conflict between /facilities/ and /place/ for
  // Broomfield, so /facilities/[slug] became the one template for all
  // three towns instead of the reverse. `id` was PlaceDetail-only
  // (place_hours/place_hours_exceptions are keyed on it); every /facilities/
  // route needs it now too, for the same reason /place/[slug] did.
  id: number;
  is_free: boolean | null;
  fee_note: string | null;
  accessibility_note: string | null;
  services: string[] | null;
  verification_method: string | null;
  hours_confidence: string | null;
  /** Where to park / what to know before going, from the place's own official source (migration 062). */
  parking_note?: string | null;
  visit_notes?: string | null;
}

/** One facility's whole week, 24h local "HH:MM" strings -- mirrors
 *  ai_pipeline/facility_hours.py's ParsedHours.structured shape exactly
 *  (JSON round-trips a Python tuple as a 2-element array). A day with no
 *  entry (null) means closed that day, not "unknown" -- see that module's
 *  own comment on why an unmentioned day defaults to closed. */
export interface StructuredHours {
  monday: [string, string] | null;
  tuesday: [string, string] | null;
  wednesday: [string, string] | null;
  thursday: [string, string] | null;
  friday: [string, string] | null;
  saturday: [string, string] | null;
  sunday: [string, string] | null;
}

/** Alla anläggningar för den aktuella orten, grupperat på category av
 *  anroparen (t.ex. /facilities/index.astro). Sorterat på category sen namn
 *  så renderingen blir stabil utan att varje sida behöver egen ORDER BY.
 *
 *  Facilities Traffic Pass, 2026-10-03: now selects the full place-layer
 *  column set too (id, is_free, services, ...) -- getAllPlaces()/
 *  getPlaceBySlug() and the PlaceDetail interface are deleted, this is the
 *  one query for all three towns now. See db/migrations/045's own comment
 *  for why those were ever separate (a Broomfield-only /place/ template
 *  the rest of this pass just retired, see redirects in place/[slug].astro
 *  and places/index.astro). */
export async function getFacilities(): Promise<Facility[]> {
  return ((await sql`
    SELECT id, slug, name, category, address, phone, website,
           hours_text, description, source_url, verified_date,
           aliases, street_address, postal_code, lat, lon,
           image_path, image_alt, name_aliases,
           image_attribution_text, image_attribution_url, image_needs_review,
           hours_structured, hours_needs_review,
           is_free, fee_note, accessibility_note, services, verification_method, hours_confidence,
           parking_note, visit_notes
      FROM places
     WHERE town_id = ${TOWN_ID}
       AND NOT (category = ANY(${[...HELP_CATEGORIES]}::text[]))
       AND NOT (coalesce(verification_method, '') = ANY(${[...AREA_ONLY_PLACE_METHODS]}::text[]))
     ORDER BY category, name
  `) as Facility[]).map((f) => applyHoursLinkOnly(TOWN_ID, f));
}

/** The weekly OpenStreetMap snapshot for this town (scripts/refresh_osm_places.py), or null when there is none or the table is not there
 *  yet. Builds read this and never call Overpass; lib/osm-open-late.ts applies the 14-day freshness rule. */
export async function getOsmSnapshot(): Promise<{ fetchedAt: string; elements: unknown[] } | null> {
  if (siteConfig.cityOpenLate) return null; // a big city's snapshot is for /open-late/ only (getCityOsmSnapshot), not for /today/ or the rail
  try {
    const rows = (await sql`SELECT fetched_at, elements FROM osm_places WHERE town_id = ${TOWN_ID}`) as Array<{ fetched_at: string | Date; elements: unknown }>;
    if (rows.length === 0 || !Array.isArray(rows[0].elements)) return null;
    return { fetchedAt: new Date(rows[0].fetched_at).toISOString(), elements: rows[0].elements };
  } catch (e) {
    console.warn(`[evening] open late left out, osm_places unreadable (${e instanceof Error ? e.message : String(e)})`);
    return null;
  }
}

/** The two lists behind a big city's /open-late/ (siteConfig.cityOpenLate; lib/city-open-late.ts), null before the first read. A read that fails
 *  stops the build, as for the warming centers. *_FILE: the readers' dry-run files, for a local build before anything is stored; set in no workflow. */
export const getCityOsmSnapshot = perBuild(async (): Promise<{ fetchedAt: string; elements: unknown[] } | null> => {
  if (!siteConfig.cityOpenLate) return null;
  const file = process.env.OSM_PLACES_FILE;
  const row = file
    ? JSON.parse((await import('node:fs')).readFileSync(file, 'utf8'))
    : ((await sql`SELECT fetched_at, elements FROM osm_places WHERE town_id = ${TOWN_ID}`) as { fetched_at: string | Date; elements: unknown[] }[])[0];
  return row ? { fetchedAt: new Date(row.fetched_at).toISOString(), elements: row.elements } : null;
});
export const getLateLicenses = perBuild(async (): Promise<LateLicenseSnapshot | null> => {
  if (!siteConfig.cityOpenLate) return null;
  const file = process.env.LATE_LICENSES_FILE;
  const row = file
    ? JSON.parse((await import('node:fs')).readFileSync(file, 'utf8'))
    : ((await sql`SELECT fetched_at, rows FROM late_hour_licenses WHERE town_id = ${TOWN_ID}`) as { fetched_at: string | Date; rows: LateLicense[] }[])[0];
  return row ? { fetchedAt: new Date(row.fetched_at).toISOString(), rows: row.rows } : null;
});

/** The city's warming center list as last read well (scrapers/chicago_warming_centers.py), or null before the first read. A read that fails stops
 *  the build (retried by build_retry.sh): a page must not vanish because the database was away. WARMING_CENTERS_FILE: the reader's dry-run
 *  file, for a local build before anything is stored; set in no workflow. */
export const getWarmingCenters = perBuild(async (): Promise<WarmingSnapshot | null> => {
  if (!siteConfig.warmingCenters) return null;
  const file = process.env.WARMING_CENTERS_FILE;
  const row = file
    ? JSON.parse((await import('node:fs')).readFileSync(file, 'utf8'))
    : ((await sql`SELECT source_updated_at, fetched_at, rows FROM warming_centers WHERE town_id = ${TOWN_ID}`) as { source_updated_at: string | Date; fetched_at: string | Date; rows: WarmingRow[] }[])[0];
  return row ? { sourceUpdatedAt: new Date(row.source_updated_at).toISOString(), fetchedAt: new Date(row.fetched_at).toISOString(), rows: row.rows } : null;
});

const getParkRegister = perBuild(async (): Promise<RegisterPark[]> =>
  (await sql`SELECT raw_data->>'park' AS park, street_address AS street, postal_code AS zip, lat::float8 AS lat, lon::float8 AS lon
    FROM places WHERE town_id = ${TOWN_ID} AND verification_method = 'cpd_portal'`) as RegisterPark[]);
async function atRegister(rows: ParkActivity[]): Promise<ParkActivity[]> {
  const register = await getParkRegister();
  const zips = zipPointsFor(TOWN_ID) ?? {}, polygons = siteConfig.areas?.polygons;
  return withRegister(rows, register, (lat, lon) => (polygons ? areaAt(lat, lon, polygons) : null), zips, siteConfig.parkSports?.zips);
}

/** The Park District's activities behind /sports/<sport>/ as last read well (scrapers/chicago_park_sports.py), or null before the first read or
 *  before migration 088. Any other failure stops the build, as for the warming centers. PARK_SPORTS_FILE: the reader's dry-run file, for a local
 *  build before anything is stored; set in no workflow. Places and ZIP codes are checked against the parks' register (lib/park-register.ts). */
export const getParkSports = perBuild(async (): Promise<ParkSportsSnapshot | null> => {
  if (!siteConfig.parkSports) return null;
  const file = process.env.PARK_SPORTS_FILE;
  try {
    const row = file
      ? JSON.parse((await import('node:fs')).readFileSync(file, 'utf8'))
      : ((await sql`SELECT source_updated_at, fetched_at, rows FROM park_sports WHERE town_id = ${TOWN_ID}`) as { source_updated_at: string | Date; fetched_at: string | Date; rows: ParkActivity[] }[])[0];
    return row ? { sourceUpdatedAt: new Date(row.source_updated_at).toISOString(), fetchedAt: new Date(row.fetched_at).toISOString(), rows: await atRegister(row.rows) } : null;
  } catch (e) {
    if ((e as { code?: string }).code === '42P01') return null; // no such table yet
    throw e;
  }
});

/** Bowling, roller derby and curling as last read well, a row per source (scrapers/chicago_small_sports.py), or null before the first read or before
 *  migration 089. Any other failure stops the build. SMALL_SPORTS_FILE: the reader's dry-run file, for a local build; set in no workflow. */
export const getSmallSports = perBuild(async (): Promise<SmallSportsSource[] | null> => {
  if (!siteConfig.smallSports) return null;
  const file = process.env.SMALL_SPORTS_FILE;
  try {
    const rows = (file ? JSON.parse((await import('node:fs')).readFileSync(file, 'utf8'))
      : await sql`SELECT source_id, source_url, confirmed_at, rows FROM small_sports WHERE town_id = ${TOWN_ID} ORDER BY source_id`) as (Omit<SmallSportsSource, 'confirmed_at'> & { confirmed_at: string | Date })[];
    return rows.length ? rows.map((r) => ({ ...r, confirmed_at: new Date(r.confirmed_at).toISOString() })) : null;
  } catch (e) {
    if ((e as { code?: string }).code === '42P01') return null; // no such table yet
    throw e;
  }
});

/** The leisure centres' sessions (scrapers/openactive_sessions.py; in small_sports, a row per feed), or null before the first read.
 *  OPEN_SESSIONS_FILE: the reader's dry-run file, for a local build; set in no workflow. */
export const getOpenSessions = perBuild(async (): Promise<SessionSource[] | null> => {
  if (!siteConfig.openSessions) return null;
  const file = process.env.OPEN_SESSIONS_FILE;
  const rows = (file ? JSON.parse((await import('node:fs')).readFileSync(file, 'utf8'))
    : await sql`SELECT source_id, confirmed_at, rows FROM small_sports WHERE town_id = ${TOWN_ID} ORDER BY source_id`) as (Omit<SessionSource, 'confirmed_at'> & { confirmed_at: string | Date })[];
  return rows.length ? rows.map((r) => ({ ...r, confirmed_at: new Date(r.confirmed_at).toISOString() })) : null;
});

/** Register venues that are actually read: last check passed robots and the identity check (status 'ok', the same rule as
 *  getEveningRegister). /about credits only these (owner 2026-12-02). Empty when the table is unreadable: nothing is linked. */
export async function getEveningRegisterOkVenueIds(): Promise<Set<string>> {
  try {
    const rows = (await sql`SELECT venue_id FROM evening_register_venues WHERE town_id = ${TOWN_ID} AND status = 'ok'`) as Array<{ venue_id: string }>;
    return new Set(rows.map((r) => String(r.venue_id)));
  } catch (e) {
    console.warn(`[about] evening venue credits left out, evening_register_venues unreadable (${e instanceof Error ? e.message : String(e)})`);
    return new Set();
  }
}

/** The clubs' own calendars (scripts/refresh_club_calendars.py): dated evenings of the venue's latest good reading only, so a show the club has taken
 *  down is gone, and nothing once that reading is over a week old. Empty when unreadable: the pages then show Ticketmaster's shows alone. */
export async function getClubRows(): Promise<import('./club-shows').ClubRow[]> {
  try {
    const rows = (await sql`
      SELECT e.id, e.venue_id, e.title, e.on_date::text AS on_date, e.times, e.default_group, e.source_url, e.sold_out
        FROM evening_register_entries e
        JOIN evening_register_venues v ON v.town_id = e.town_id AND v.venue_id = e.venue_id
       WHERE e.town_id = ${TOWN_ID} AND v.status = 'ok' AND e.active AND e.kind = 'dated'
         AND e.last_confirmed_at >= v.last_ok_at AND v.last_ok_at > COALESCE(${pinnedNowIso()}::timestamptz, now()) - interval '7 days'
       ORDER BY e.on_date, e.times, e.id
    `) as Array<Record<string, unknown>>;
    if (rows.length === 0) console.warn('::warning::[clubs] no club evening from the last week: the pages show Ticketmaster alone');
    return rows.map((r) => ({
      id: Number(r.id), venueId: String(r.venue_id), title: String(r.title), day: String(r.on_date), times: (r.times as string[]) ?? [],
      group: String(r.default_group), url: String(r.source_url), soldOut: r.sold_out === true,
    }));
  } catch (e) {
    console.warn(`::warning::[clubs] calendars left out, unreadable (${e instanceof Error ? e.message : String(e)})`);
    return [];
  }
}

/** The curated venue register for /tonight: validated rules from venues whose last check passed robots and the identity check
 *  (status 'ok'; flagged or skipped venues contribute nothing and are never linked). Empty when the tables do not exist yet. */
export async function getEveningRegister(): Promise<RegisterRow[]> {
  try {
    const rows = (await sql`
      SELECT v.name AS venue_name, e.venue_id, e.kind, e.title, e.weekdays, e.on_date::text AS on_date, e.times, e.price, e.age,
             e.default_group, e.source_url, e.last_confirmed_at, e.weeks_of_month, e.valid_until::text AS valid_until, e.evidence
        FROM evening_register_entries e
        JOIN evening_register_venues v ON v.town_id = e.town_id AND v.venue_id = e.venue_id
       WHERE e.town_id = ${TOWN_ID} AND v.status = 'ok' AND e.active
    `) as Array<Record<string, unknown>>;
    // Weekly rules whose evidence is another show's time line are left out (registerRuleSupported, owner 23 Dec 2026).
    const shown = rows.filter((r) => registerRuleSupported({ kind: r.kind as RegisterRow['kind'], title: String(r.title), evidence: String(r.evidence ?? '') }));
    if (shown.length < rows.length) console.log(`[evening] ${rows.length - shown.length} register rule(s) left out: the evidence is not the title's own line`);
    return shown.map((r) => ({
      venueName: String(r.venue_name), kind: r.kind as RegisterRow['kind'], title: String(r.title),
      weekdays: ((r.weekdays as number[] | null) ?? []).map(Number), onDate: (r.on_date as string | null) ?? null,
      times: (r.times as string[]) ?? [], price: (r.price as string | null) ?? null, age: (r.age as string | null) ?? null,
      defaultGroup: String(r.default_group), sourceUrl: String(r.source_url), lastConfirmedAt: new Date(r.last_confirmed_at as string).toISOString(),
      weeksOfMonth: ((r.weeks_of_month as number[] | null) ?? []).map(Number), validUntil: (r.valid_until as string | null) ?? null, evidence: String(r.evidence ?? ''),
      ...(registerDatesConfirmHolidays(TOWN_ID, String(r.venue_id)) ? {} : { datesConfirmHolidays: false }),
    }));
  } catch (e) {
    console.warn(`[evening] venue register left out, unreadable (${e instanceof Error ? e.message : String(e)})`);
    return [];
  }
}

/** Whether this town has AT LEAST ONE story with a real, non-empty
 *  venue_raw -- the actual input signal resolveVenueSlugForImage() matches
 *  facilities.name_aliases against (see lib/images.ts). Backs
 *  build-checks.ts's venue-matching-reachable assertion: a town can have
 *  perfectly good, real aliases seeded (see scripts/
 *  seed_facility_name_aliases.py) and the venue tier can STILL be
 *  structurally dead if no story ever carries the raw signal to match them
 *  against -- exactly Broomfield's situation, found 2026-08-28 (AgendaLink
 *  meetings carry a real room/address in their raw scrape data, but
 *  ai_pipeline/publish.py doesn't yet surface it into stories.venue_raw).
 *  An aliases-only check would have missed this and gone green. */
export async function hasAnyStoryWithVenueRaw(): Promise<boolean> {
  const rows = (await sql`
    SELECT 1 FROM stories
     WHERE town_id = ${TOWN_ID} AND venue_raw IS NOT NULL AND venue_raw != ''
     LIMIT 1
  `) as unknown[];
  return rows.length > 0;
}

/** Just enough fields to check image coverage for every content-track row
 *  this town has published -- see build-checks.ts's
 *  assertContentTrackImagesComplete() and lib/images.ts's
 *  findContentTrackRowsMissingImage() (the pure part of this check). */
export interface ContentTrackImageRow {
  slug: string;
  source_type: SourceType;
  image_path: string | null;
}

/** CONTENT_TRACK_TYPES minus media_recension: the TMDB/pool handoff made
 *  reviews the one content-track type that deliberately never gets an
 *  image_path (see lib/images.ts's CATEGORY_BY_SOURCE_TYPE comment on
 *  'media_recension') -- it resolves through the movie_review category
 *  pool instead, same as any category-tier source_type, so it must NOT be
 *  flagged by assertContentTrackImagesComplete() as a missing-image row. */
const CONTENT_TRACK_TYPES_REQUIRING_IMAGE: SourceType[] =
  CONTENT_TRACK_TYPES.filter((t) => t !== 'media_recension');

export async function getContentTrackImageStatus(): Promise<ContentTrackImageRow[]> {
  return (await sql`
    SELECT slug, source_type, image_path
      FROM stories
     WHERE town_id = ${TOWN_ID} AND source_type = ANY(${CONTENT_TRACK_TYPES_REQUIRING_IMAGE})
  `) as ContentTrackImageRow[];
}

/** En anläggning via dess slug, för /facilities/[slug].astro. Slug är bara
 *  unikt inom en ort (UNIQUE(town_id, slug)), samma mönster som Story-slugs. */
export async function getFacilityBySlug(slug: string): Promise<Facility | null> {
  const row = (await facilitiesBySlug()).get(slug);
  return row ? applyHoursLinkOnly(TOWN_ID, structuredClone(row)) : null;
}

/** One read per build (A6 1b): every place a facility page can show, by slug (UNIQUE(town_id, slug)). */
const facilitiesBySlug = perBuild(async () => {
  const rows = (await sql`
    SELECT id, slug, name, category, address, phone, website,
           hours_text, description, source_url, verified_date,
           aliases, street_address, postal_code, lat, lon,
           image_path, image_alt, name_aliases,
           image_attribution_text, image_attribution_url, image_needs_review,
           hours_structured, hours_needs_review,
           is_free, fee_note, accessibility_note, services, verification_method, hours_confidence,
           parking_note, visit_notes
      FROM places
     WHERE town_id = ${TOWN_ID}
       AND NOT (category = ANY(${[...HELP_CATEGORIES]}::text[]))
       AND NOT (coalesce(verification_method, '') = ANY(${[...AREA_ONLY_PLACE_METHODS]}::text[]))
  `) as Facility[];
  return new Map(rows.map((r) => [r.slug, r]));
});

export interface PlaceHoursRow {
  // 0=Sunday..6=Saturday -- see scripts/seed_broomfield_places_batch1.py's
  // own comment for why (JS Date.getDay() convention, no prior precedent
  // in this codebase's day-numbering to follow instead).
  day_of_week: number;
  // Both null together is a real, sourced "closed that day" fact (migration
  // 045's own comment) -- distinct from no row at all for that weekday,
  // which means unknown/never asked. Widened from non-null `string` to
  // match (facilities/[slug].astro's hours_structured backfill, 2026-10-03,
  // is the first real data to ever populate this case -- place-hours.ts's
  // windowsForDate()/buildPlaceOpeningHoursSpecification() needed the same
  // null-guard place_hours_exceptions already had, see those functions'
  // own updated comments).
  opens: string | null;
  closes: string | null;
  valid_from: string | null;
  valid_to: string | null;
}

/** Every place_hours row for EVERY place in this town, in one query -- for
 *  /places/index.astro (handoff 5.3), which needs "today's status" for
 *  every place at once. Grouping by place_id is the caller's job (a plain
 *  Map build, not worth a second DB round trip); avoids an N+1 query
 *  pattern across what could be 40-60 places once seeding finishes. */
export async function getAllPlaceHoursForTown(): Promise<(PlaceHoursRow & { place_id: number })[]> {
  // Rows no source confirms are never read (config/hours-scope.ts UNCONFIRMED_HOURS): no weekly line, no pill.
  return (await sql`
    SELECT ph.place_id, ph.day_of_week, ph.opens, ph.closes, ph.valid_from::text, ph.valid_to::text
      FROM place_hours ph
      JOIN places p ON p.id = ph.place_id
     WHERE p.town_id = ${TOWN_ID}
       AND NOT (p.slug = ANY(${[...unconfirmedHoursSlugs(TOWN_ID), ...hoursLinkOnlySlugs(TOWN_ID)]}::text[]))
       AND NOT (p.category = ANY(${[...HELP_CATEGORIES]}::text[]))
       AND NOT (coalesce(p.verification_method, '') = ANY(${[...AREA_ONLY_PLACE_METHODS]}::text[]))
       AND NOT ph.time_unknown
  `) as (PlaceHoursRow & { place_id: number })[];
}

export async function getPlaceHours(placeId: number): Promise<PlaceHoursRow[]> {
  return structuredClone((await hoursByPlace()).get(Number(placeId)) ?? []);
}

/** One read per build (A6 1b): every place's weekly hours, by day; two windows on one day in id order. */
const hoursByPlace = perBuild(async () => {
  const rows = (await sql`
    SELECT ph.place_id, ph.day_of_week, ph.opens, ph.closes, ph.valid_from::text, ph.valid_to::text
      FROM place_hours ph
      JOIN places p ON p.id = ph.place_id
     WHERE NOT (p.slug = ANY(${[...unconfirmedHoursSlugs(TOWN_ID), ...hoursLinkOnlySlugs(TOWN_ID)]}::text[]))
       AND NOT ph.time_unknown
     ORDER BY ph.place_id, ph.day_of_week, ph.id
  `) as (PlaceHoursRow & { place_id: number })[];
  const byPlace = groupBy(rows, (r) => Number(r.place_id));
  return new Map([...byPlace].map(([k, list]) => [k, list.map(({ place_id: _p, ...h }) => h as PlaceHoursRow)]));
});

export interface PlaceHoursException {
  date: string;
  opens: string | null;
  closes: string | null;
  reason: string | null;
  source_url: string | null;
  last_verified_at: string | null;
}

/** Only exceptions in the next 60 days -- see the place page's own
 *  "Upcoming exceptions" section (handoff 5.1). A past exception has no
 *  reader value on a reference page (it's not a news archive), and Section
 *  8's own guardrail treats a past exception STILL being rendered as a
 *  build failure -- this query is what keeps that from ever happening,
 *  not a separate check bolted on after the fact. */
export async function getUpcomingPlaceHoursExceptions(placeId: number): Promise<PlaceHoursException[]> {
  return structuredClone((await exceptionsByPlace()).get(Number(placeId)) ?? []);
}

/** One read per build (A6 1b): every place's exceptions in the next 60 days, by date (one row per place and date).
 *  `date::text` (and valid_from/valid_to::text above): the driver hands a DATE over as a Date at the BUILD machine's local midnight, and
 *  the facility page's badge payload JSON-serializes it to UTC, so a build east of UTC moved every exception one day earlier in the
 *  browser (found 13 Dec 2026: Paul Derda's Dec 26 row read as Dec 25, "Open now" on Christmas). A plain "YYYY-MM-DD" cannot shift. */
const exceptionsByPlace = perBuild(async () => {
  const rows = (await sql`
    SELECT place_id, date::text, opens, closes, reason, source_url, last_verified_at
      FROM place_hours_exceptions
     WHERE date >= COALESCE(${pinnedNowIso()}::timestamptz::date, CURRENT_DATE) AND date <= COALESCE(${pinnedNowIso()}::timestamptz::date, CURRENT_DATE) + INTERVAL '60 days'
     ORDER BY place_id, date
  `) as (PlaceHoursException & { place_id: number })[];
  const byPlace = groupBy(rows, (r) => Number(r.place_id));
  return new Map([...byPlace].map(([k, list]) => [k, list.map(({ place_id: _p, ...e }) => e as PlaceHoursException)]));
});

/** Every place's exceptions from today to `until` (YYYY-MM-DD), when 60 days are not enough (/warming-centers/, owner 26 Dec 2026). */
export async function getPlaceHoursExceptionsUntil(until: string): Promise<Map<number, PlaceHoursException[]>> {
  const rows = (await sql`
    SELECT e.place_id, e.date::text, e.opens, e.closes, e.reason, e.source_url, e.last_verified_at
      FROM place_hours_exceptions e JOIN places p ON p.id = e.place_id
     WHERE p.town_id = ${TOWN_ID} AND e.date >= COALESCE(${pinnedNowIso()}::timestamptz::date, CURRENT_DATE) AND e.date <= ${until}::date
     ORDER BY e.place_id, e.date
  `) as (PlaceHoursException & { place_id: number })[];
  return groupBy(rows, (r) => Number(r.place_id));
}

/** Stored closure days of the CPL branches from Dec 24 of last year on (/new-year/ keeps its table, owner 1 Jan 2027), one row per date and reason (lib/stored-closures.ts decides which
 *  mean every location). [] in a town without cpl_portal places. */
export const getSystemClosureRows = perBuild(async (): Promise<{ date: string; reason: string | null; branches: number; checked: string }[]> => (await sql`
    SELECT e.date::text AS date, e.reason, count(DISTINCT e.place_id)::int AS branches, max(e.last_verified_at)::date::text AS checked
      FROM place_hours_exceptions e JOIN places p ON p.id = e.place_id
     WHERE p.town_id = ${TOWN_ID} AND p.verification_method = 'cpl_portal' AND e.opens IS NULL AND e.closes IS NULL
       AND e.date >= date_trunc('year', COALESCE(${pinnedNowIso()}::timestamptz::date, CURRENT_DATE))::date - 8
     GROUP BY e.date, e.reason
     ORDER BY e.date
  `) as { date: string; reason: string | null; branches: number; checked: string }[]);

/** The day a school calendar was last re-read and found unchanged (scripts/school_calendar_watch.py, monthly; the town's own calendar
 *  day), or null before the first re-read. */
export const getSchoolCalendarCheckedOn = perBuild(async (): Promise<string | null> => ((await sql`
    SELECT (checked_at AT TIME ZONE ${siteConfig.timezone})::date::text AS day FROM help_source_checks
     WHERE town_id = ${TOWN_ID} AND source_id LIKE '%-school-calendar' AND http_status = 200 ORDER BY checked_at DESC LIMIT 1
  `) as { day: string }[])[0]?.day ?? null);

export interface PlaceGuardrailRow {
  slug: string;
  source_url: string | null;
  /** DATE: the Neon driver hands it over as a Date, see isPastStalenessThreshold. */
  verified_date: string | Date | null;
  hours_confidence: string | null;
  place_hours_count: number;
}

/** Backs build-checks.ts's Section-8 place-layer guardrails (handoff
 *  "Guardrails / build-fails-loud"). One row per place for this town, with
 *  the place_hours row COUNT already joined in -- so "structured but zero
 *  hours rows" is a single, cheap comparison in the caller, not an N+1
 *  query per place. */
export async function getPlaceGuardrailData(): Promise<PlaceGuardrailRow[]> {
  return (await sql`
    SELECT p.slug, p.source_url, p.verified_date, p.hours_confidence,
           COUNT(ph.id)::int AS place_hours_count
      FROM places p
      LEFT JOIN place_hours ph ON ph.place_id = p.id AND NOT ph.time_unknown
     WHERE p.town_id = ${TOWN_ID}
       AND NOT (p.category = ANY(${[...HELP_CATEGORIES]}::text[]))
       AND NOT (coalesce(p.verification_method, '') = ANY(${[...AREA_ONLY_PLACE_METHODS]}::text[]))
     GROUP BY p.slug, p.source_url, p.verified_date, p.hours_confidence
  `) as PlaceGuardrailRow[];
}

/** Läsbar rubrik per category-värde, för gruppering på /facilities. */
// Expanded 2026-08-22 (scripts/ingest_moval_facilities.py) from the
// original 5 to cover the City of Moreno Valley's real civic footprint --
// see db/migrations/007_facilities.sql and NEEDS-HUMAN-REVIEW.md, "3.1
// Facilities sourcing".
export const FACILITY_CATEGORY_LABELS: Record<string, string> = {
  library: 'Libraries',
  park: 'Parks',
  city_hall: 'City hall',
  community_center: 'Community centers',
  police: 'Public safety',
  // A separate label from police's "Public safety" -- both feeding the
  // SAME label string would render as two identical, duplicate section
  // headings on facilities/index.astro (grouped by raw category, not by
  // label), which reads as a bug, not a merged section.
  fire_station: 'Fire stations',
  animal_shelter: 'Animal shelter',
  post_office: 'Post offices',
  recycling: 'Recycling',
  medical: 'Medical',
  school_district: 'School district offices',
  // Broomfield place-layer handoff, Step 3: the first real place seeded
  // under this category (US 36 & Broomfield Station Park-n-Ride).
  transit: 'Transit',
  // Step 5: the Depot Museum and Veterans Museum -- genuinely distinct
  // from every other category (not a park, not a generic civic office),
  // and real enough (two seeded rows, both real destinations people
  // search hours for) to earn their own label rather than falling into
  // "Other" alongside unrelated landmarks.
  museum: 'Museums',
  // Glasgow Club gyms, pools and pitches fit neither community centre nor museum.
  leisure: 'Sport and leisure',
  // Owner 2026-12-03: certified farmers' markets (Moreno Valley, CDFA list), hand-entered with dated or weekly hours.
  farmers_market: "Farmers' markets",
  // Venue categories (owner 2026-11-13): see VENUE_CATEGORIES below.
  bar_brewery: 'Breweries and bars',
  music_venue: 'Music venues',
  shopping: 'Shopping',
  other: 'Other',
};

/** Private businesses kept as place rows so events resolve to a real venue ("100 Nickel" -> Chipper's Lanes) and a regular night
 *  can link to its place -- NOT public facilities (owner 2026-11-13). They never reach the /facilities/ hub, Today's "Hours today",
 *  llms.txt or the sitemap; their own page builds but is always noindex. astro.config.mjs mirrors this list (venue-category.test.ts). */
export const VENUE_CATEGORIES: ReadonlySet<string> = new Set(['bar_brewery', 'music_venue', 'shopping']);

/** /help/ categories (owner 2026-11-27, decision 4): read only by the /help/ page, never by getFacilities(), so they have no
 *  /facilities/<slug>/ page, are not in the hub, Today, llms.txt, event venue matching or the sitemap. Mirrors
 *  db/help_places.py HELP_CATEGORIES and astro.config.mjs (tests/test_help_places.py fails if they disagree). */
export const HELP_CATEGORIES: ReadonlySet<string> = new Set(['food_pantry', 'meal_program', 'warm_space', 'assistance_program', 'free_clinic']);

/** Places listed ONLY on the area pages: no /facilities/<slug>/ page, not in /facilities/, the sitemap, event venue matching or the
 *  hours readers. Chicago Park District parks (scrapers/chicago_parks.py, owner 19 Dec 2026: "listed on area pages only, no
 *  /facilities/ pages"). Mirrored in astro.config.mjs (src/lib/area-parks.test.ts fails if they disagree). */
export const AREA_ONLY_PLACE_METHODS: ReadonlySet<string> = new Set(['cpd_portal']);

/** One park as the area page lists it: the name, the amenity line's parts (places.services), its point, and the areas it is listed in
 *  (raw_data.areas_by_share, scrapers/chicago_parks.py: every area holding >= 10 % of the park, largest first; owner 19 Dec 2026).
 *  areas null = a row written before that list existed: lib/areas.ts areaListedIn falls back to the point. */
export interface AreaListedPlace { slug: string; name: string; category: string; services: string[] | null; lat: number | null; lon: number | null; acres: number | null; areas: string[] | null }

/** Every area-only place of this town (AREA_ONLY_PLACE_METHODS), largest first (the dataset's acres), then by name. */
export async function getAreaListedPlaces(): Promise<AreaListedPlace[]> {
  const rows = (await sql`
    SELECT slug, name, category, services, lat, lon, nullif(raw_data->>'acres', '')::float8 AS acres,
           CASE WHEN jsonb_typeof(raw_data::jsonb->'areas_by_share') = 'array' THEN raw_data::jsonb->'areas_by_share' END AS areas
      FROM places
     WHERE town_id = ${TOWN_ID}
       AND verification_method = ANY(${[...AREA_ONLY_PLACE_METHODS]}::text[])
     ORDER BY nullif(raw_data->>'acres', '')::float8 DESC NULLS LAST, name
  `) as AreaListedPlace[];
  return rows.map((r) => ({ ...r, lat: r.lat == null ? null : Number(r.lat), lon: r.lon == null ? null : Number(r.lon) }));
}

/** One /help/ entry as stored: a help place, or a role (warm_space) on a place we already have (then `role` is set, the address
 *  and name are the host place's, and the times are the role's own schedule_text verbatim). Visibility is decided by
 *  lib/help-visibility.ts helpVisible on these same fields; this reader filters nothing but the town. */
export interface HelpEntryRow {
  key: string;
  slug: string;
  name: string;
  category: string;
  role: string | null;
  services: string[] | null;
  source_kind: string | null;
  verification_status: string | null;
  verified_date: string | null;
  valid_from: string | null;
  valid_to: string | null;
  address: string | null;
  location_note: string | null;
  postal_code: string | null;
  area_name: string | null;
  lat: number | null;
  lon: number | null;
  phone: string | null;
  website: string | null;
  source_url: string;
  requirements_note: string | null;
  schedule_text: string | null;
  audience_tags: string[] | null;
}

export interface HelpHoursRow { place_id: number; day_of_week: number; opens: string | null; closes: string | null; valid_from: string | null; valid_to: string | null; time_unknown: boolean }
export interface HelpClosedRow { place_id: number; date: string }

/** Every /help/ entry of the town (help places + roles), with hours and closed days of the help places. Help places' hours are read
 *  here only (getAllPlaceHoursForTown leaves them out); a time_unknown row is an open day with no time given (migration 079). */
type HelpRows = { entries: (HelpEntryRow & { place_id: number })[]; hours: HelpHoursRow[]; closed: HelpClosedRow[] };
/** Once per build: the page, the front page and every area page read the same rows. HELP_ROWS_FILE: the readers' dry-run file
 *  (python -m scrapers.help_sources --site-json), for a local build before anything is stored; set in no workflow. */
export const getHelpEntries = perBuild(async (): Promise<HelpRows> => {
  const file = process.env.HELP_ROWS_FILE;
  const saved = file ? (JSON.parse((await import('node:fs')).readFileSync(file, 'utf8')) as HelpRows & { town_id: string }) : null;
  if (saved?.town_id === TOWN_ID) return saved; // the other towns read the database
  const cats = [...HELP_CATEGORIES];
  const entries = (await sql`
    SELECT 'place:' || p.slug AS key, p.id AS place_id, p.slug, p.name, p.category, NULL::text AS role, p.services, p.source_kind,
           p.verification_status, p.verified_date::text, p.valid_from::text, p.valid_to::text, p.street_address AS address,
           p.location_note, p.postal_code, p.area_name, p.lat, p.lon, p.phone, p.website, p.source_url, p.requirements_note,
           NULL::text AS schedule_text, p.audience_tags
      FROM places p
     WHERE p.town_id = ${TOWN_ID} AND p.category = ANY(${cats}::text[])
    UNION ALL
    SELECT 'role:' || pr.place_id || ':' || pr.role, p.id, p.slug, p.name, p.category, pr.role, p.services, pr.source_kind,
           pr.verification_status, pr.verified_date::text, pr.valid_from::text, pr.valid_to::text, coalesce(p.street_address, p.address),
           p.location_note, p.postal_code, p.area_name, p.lat, p.lon, p.phone, p.website, pr.source_url, pr.requirements_note,
           pr.schedule_text, p.audience_tags
      FROM place_roles pr JOIN places p ON p.id = pr.place_id
     WHERE p.town_id = ${TOWN_ID}
  `) as (HelpEntryRow & { place_id: number })[];
  const hours = (await sql`
    SELECT ph.place_id, ph.day_of_week, ph.opens::text, ph.closes::text, ph.valid_from::text, ph.valid_to::text, ph.time_unknown
      FROM place_hours ph JOIN places p ON p.id = ph.place_id
     WHERE p.town_id = ${TOWN_ID} AND p.category = ANY(${cats}::text[])
     ORDER BY ph.place_id, ph.valid_from NULLS FIRST, ph.day_of_week, ph.opens
  `) as HelpHoursRow[];
  const closed = (await sql`
    SELECT e.place_id, e.date::text
      FROM place_hours_exceptions e JOIN places p ON p.id = e.place_id
     WHERE p.town_id = ${TOWN_ID} AND p.category = ANY(${cats}::text[]) AND e.opens IS NULL AND e.date >= COALESCE(${pinnedNowIso()}::timestamptz::date, CURRENT_DATE)
     ORDER BY e.date
  `) as HelpClosedRow[];
  return { entries, hours, closed };
});

/** The related card for /help/ (lib/nav-sections.ts calls the page "Food & help"). */
export const HELP_RELATED_ITEM: RelatedItem = { href: '/help/', title: 'Food & help', kicker: 'Help', description: 'Free food and free meals near you, with days, times and what to bring.' };

let helpBuiltMemo: Promise<boolean> | null = null;
/** Whether /help/ is built in this town: the gate help.astro redirects on (siteConfig.help.enabled AND at least HELP_MIN_ENTRIES visible
 *  entries, lib/help-visibility.ts), so a link from another page never leads to the redirect stub. Once per build. */
export function helpPageIsBuilt(): Promise<boolean> {
  helpBuiltMemo ??= (async () => {
    if (!siteConfig.help?.enabled) return false;
    const { entries } = await getHelpEntries();
    return helpPageHasEnough(countVisible(entries, todayIn(siteConfig.timezone)));
  })();
  return helpBuiltMemo;
}

export function isPublicPlace(f: { category: string }): boolean {
  return !VENUE_CATEGORIES.has(f.category);
}

// schema.org @type per facility category, for JSON-LD on the facility's own
// page (site/src/pages/facilities/[slug].astro). Deliberately conservative
// -- CivicStructure is schema.org's real fallback for a civic building
// whose more specific type isn't a clean fit, not a guess.
export const FACILITY_SCHEMA_TYPE: Record<string, string> = {
  library: 'Library',
  park: 'Park',
  city_hall: 'CityHall',
  community_center: 'CivicStructure',
  police: 'PoliceStation',
  fire_station: 'FireStation',
  animal_shelter: 'CivicStructure',
  post_office: 'PostOffice',
  // schema.org has no dedicated recycling-center type -- CivicStructure is
  // this file's own established conservative fallback for exactly that
  // case (see "medical"/"other" using it too), not a guess.
  recycling: 'CivicStructure',
  medical: 'Hospital',
  school_district: 'GovernmentOffice',
  // Broomfield place-layer handoff, Step 3: BusStation is a real,
  // dedicated schema.org type (not a CivicStructure fallback) -- the one
  // seeded transit place today (US 36 & Broomfield Station) is a bus
  // park-n-ride, not rail.
  transit: 'BusStation',
  // Step 5: also a real, dedicated schema.org type, not a fallback.
  museum: 'Museum',
  leisure: 'SportsActivityLocation',
  // schema.org has no farmers'-market type; Place is the honest general type (not a civic building).
  farmers_market: 'Place',
  bar_brewery: 'BarOrPub',
  music_venue: 'MusicVenue',
  shopping: 'ShoppingCenter',
  other: 'CivicStructure',
};

/**
 * Worker Pulse / Workplace Watch (site/src/pages/workplace-watch) -- Moreno
 * Valley-specifikt, se db/migrations/016_workplace_watch.sql. `employers` är
 * HANDKURERAD FAKTA (som facilities ovan, se scripts/seed_employers.py);
 * `employer_ratings` skrivs månadsvis av ai_pipeline/workplace_watch_digest.py
 * via sök-och-sammanfatta (Glassdoor/Indeed skrapas aldrig direkt).
 *
 * overall_rating är `number | null` -- null betyder "ingen siffra hittades i
 * sökträffarna den månaden", renderas som "rating pending", ALDRIG en
 * uppskattning. Samma "hellre ingen uppgift än en påhittad"-princip som
 * facilities.verified_date.
 */
export interface Employer {
  slug: string;
  name: string;
  facility_type: string;
  glassdoor_url: string | null;
  indeed_url: string | null;
  accent_color: string | null;
}

export interface EmployerRating extends Employer {
  /** "YYYY-MM", eller null om arbetsgivaren ännu inte fått en digest. Hämtas
   *  som text direkt från Postgres (to_char) -- se getLatestEmployerRatings
   *  för varför, ALDRIG via new Date(period) i frontend-koden. */
  period_ym: string | null;
  /** Läsbar "August 2026"-etikett, samma anledning som period_ym. */
  period_label: string | null;
  overall_rating: number | null;
  rating_source_note: string | null;
  theme_summary: string | null;
  rating_delta_vs_last_month: number | null;
  /** Slug för digestens /s/<digest_slug>-permalink (workplace_watch_digest.py:s
   *  slug-format), eller null om arbetsgivaren ännu inte fått en digest. */
  digest_slug: string | null;
}

export async function getEmployers(): Promise<Employer[]> {
  return (await sql`
    SELECT slug, name, facility_type, glassdoor_url, indeed_url, accent_color
      FROM employers
     WHERE town_id = ${TOWN_ID}
     ORDER BY name
  `) as Employer[];
}

/** Varje spårad arbetsgivare + dess SENASTE månads betyg/tema (LEFT JOIN
 *  LATERAL, så en nytillagd arbetsgivare utan digest än fortfarande syns,
 *  med overall_rating=null, i stället för att falla bort helt). Driver både
 *  /workplace-watch:s jämförelsetabell och startsido-widgeten.
 *
 *  period formateras till text MED to_char() I SQL, inte i JS: period är en
 *  ren kalenderdag (DATE, ingen klockslagsbetydelse), men neons drivrutin
 *  ger tillbaka DATE-kolumner som JS Date-objekt ankrade i den körande
 *  processens LOKALA tidszon -- new Date(period)/.toISOString() i frontend
 *  skiftar då kalendermånaden fel så fort byggmaskinens lokala tidszon inte
 *  är UTC (upptäckt live 2026-08: "2026-08-01" blev "July 2026" på en
 *  icke-UTC dev-maskin). to_char() i Postgres kringgår hela problemet --
 *  samma klass av bugg som _fmt()-kommentaren i sdsu_weekly_digest.py. */
export async function getLatestEmployerRatings(): Promise<EmployerRating[]> {
  const rows = (await sql`
    SELECT e.slug, e.name, e.facility_type, e.glassdoor_url, e.indeed_url, e.accent_color,
           to_char(r.period, 'YYYY-MM') AS period_ym,
           to_char(r.period, 'FMMonth YYYY') AS period_label,
           r.overall_rating, r.rating_source_note, r.theme_summary,
           r.rating_delta_vs_last_month
      FROM employers e
      LEFT JOIN LATERAL (
        SELECT * FROM employer_ratings er
         WHERE er.employer_id = e.id AND er.town_id = e.town_id
         ORDER BY er.period DESC
         LIMIT 1
      ) r ON true
     WHERE e.town_id = ${TOWN_ID}
     ORDER BY r.overall_rating DESC NULLS LAST, e.name
  `) as Record<string, any>[];

  return rows.map((row) => ({
    slug: row.slug,
    name: row.name,
    facility_type: row.facility_type,
    glassdoor_url: row.glassdoor_url,
    indeed_url: row.indeed_url,
    accent_color: row.accent_color,
    period_ym: row.period_ym,
    period_label: row.period_label,
    overall_rating: row.overall_rating === null ? null : Number(row.overall_rating),
    rating_source_note: row.rating_source_note,
    theme_summary: row.theme_summary,
    rating_delta_vs_last_month:
      row.rating_delta_vs_last_month === null ? null : Number(row.rating_delta_vs_last_month),
    digest_slug: row.period_ym
      ? `workplace-watch-${row.slug}-${row.period_ym}`
      : null,
  }));
}

/**
 * Skiftundersökning ("hur var skiftet idag?") -- fast fråga, fyra fasta
 * alternativ, ingen fritext (se db/migrations/017_shift_poll.sql och
 * site/functions/api/shift-poll-vote.ts, som är den enda platsen som
 * SKRIVER röster -- denna funktion läser bara dagens läge vid build-tid,
 * samma som allt annat på sajten). Röstningswidgeten uppdaterar sig sedan
 * LIVE i klienten från Function-anropets svar utan att sidan byggs om.
 */
export const SHIFT_POLL_OPTIONS = ['Calm', 'Okay', 'Tough', 'Really tough'] as const;

export interface ShiftPollResult {
  option: string;
  count: number;
}

export async function getShiftPollResults(): Promise<ShiftPollResult[]> {
  const rows = (await sql`
    SELECT option, count(*)::int AS count
      FROM shift_poll_votes
     WHERE town_id = ${TOWN_ID}
       AND poll_date = (COALESCE(${pinnedNowIso()}::timestamptz, now()) AT TIME ZONE 'America/Los_Angeles')::date
     GROUP BY option
  `) as ShiftPollResult[];

  return SHIFT_POLL_OPTIONS.map((option) => ({
    option,
    count: rows.find((r) => r.option === option)?.count ?? 0,
  }));
}

/**
 * AI-modererade kommentarer på Worker Pulse-sidor (se db/migrations/
 * 018_worker_pulse_comments.sql och site/functions/api/comment.ts, som
 * modererar och SKRIVER -- denna funktion läser bara redan publicerade
 * rader vid build-tid). page_slug är antingen 'workplace-watch' (jämförelse-
 * sidan) eller en enskild digest-storys egen slug.
 */
export interface WorkerPulseComment {
  id: number;
  body: string;
  created_at: string;
}

export async function getWorkerPulseComments(pageSlug: string): Promise<WorkerPulseComment[]> {
  return (await sql`
    SELECT id, body, created_at
      FROM worker_pulse_comments
     WHERE town_id = ${TOWN_ID} AND page_slug = ${pageSlug} AND status = 'published'
     ORDER BY created_at ASC
  `) as WorkerPulseComment[];
}

/* ------------------------------------------------------------ skyltremsan -- */

export interface SignData {
  temp: number | null;
  unit: string;
  /** 2026-10-02, item E2: whether `temp` is a forecast HIGH (daytime
   *  period) or LOW (nighttime period) -- getWeather() is NWS forecast
   *  period data, never a live current reading, see getWeather()'s own
   *  callers for the full "no live-conditions feed exists" context. The
   *  sign strip renders this distinction rather than showing a bare number
   *  that reads as a current temperature it isn't. */
  isDaytime: boolean;
  conditions: string | null;
  alert: string | null;
  /** ISO end of `alert` (lib/alerts.ts) -- the browser hides the strip item once passed. */
  alertEndsAt: string | null;
  /** Story slug of `alert` ('alert-<events.id>'): lets the browser hide the strip item when the alert is cancelled early (lib/live-alerts.ts). */
  alertSlug?: string | null;
  nextGame: Game | null;
  /** Instants (not a count) -- "N events today" is computed in the browser from the
   *  real clock, see BaseLayout's sign script and lib/local-day.ts. */
  todayEvents: { start: string; end: string | null }[];
}

/** Datan till skyltremsan högst upp. En fråga per fält, körs vid build.
 *
 *  Events correctness Phase 1 (2026-10-08): `occurs_at::date` used to cast
 *  the timestamptz to a date in whatever timezone the DB session defaults
 *  to (never the town's own -- same bug class as index.astro's old
 *  `new Date().setHours(0,0,0,0)`), while the right-hand side correctly
 *  converted through siteConfig.timezone first. An evening event could
 *  then be silently excluded from (or, depending on the session default,
 *  wrongly included in) "N events today." Both sides now go through
 *  AT TIME ZONE explicitly, and superseded_by_slug is excluded the same
 *  way every other event-listing query now does (see Story's own doc
 *  comment on that column) so a merged-away duplicate doesn't inflate
 *  the count. */
export async function getSignData(): Promise<SignData> {
  const hidden = await listHidden();
  const [periods, alerts, games, todayRows] = await Promise.all([
    getWeather(),
    getActiveAlerts(),
    getUpcomingGames(12),
    sql`
      SELECT occurs_at, ends_at
        FROM stories
       WHERE town_id = ${TOWN_ID}
         AND source_type = 'event'
         AND superseded_by_slug IS NULL
         AND slug != ALL(${hidden}::text[]) -- FROZEN_FILTER
         AND NOT COALESCE(is_recurring_series, false)
         AND occurs_at >= COALESCE(${pinnedNowIso()}::timestamptz, now()) - interval '1 day'
         AND occurs_at < COALESCE(${pinnedNowIso()}::timestamptz, now()) + interval '3 days'
    ` as unknown as Promise<{ occurs_at: string; ends_at: string | null }[]>,
  ]);

  const current = periods.find((p) => p.is_daytime) ?? periods[0] ?? null;

  return {
    temp: current?.temp ?? null,
    unit: current?.unit ?? 'F',
    isDaytime: current?.is_daytime ?? true,
    conditions: current?.short ?? null,
    alert: alerts[0]?.title ?? null,
    alertEndsAt: alerts[0]?.ends_at ?? null,
    alertSlug: alerts[0]?.slug ?? null,
    nextGame: pickSignGame(games, buildNow(), siteConfig.timezone),
    todayEvents: todayRows.map((r) => ({
      start: new Date(r.occurs_at).toISOString(),
      end: r.ends_at ? new Date(r.ends_at).toISOString() : null,
    })),
  };
}

/* ------------------------------------------------------------- formatering - */

// FAS 2-FIX (augusti 2026): var hårdkodat till 'America/Chicago' för BÅDA
// orterna -- varje tidsstämpel på Moreno Valley-sajten (events, traffic,
// möten) visades i fel tidszon, ~2 timmar fel jämfört med korrekt
// America/Los_Angeles. siteConfig.timezone är redan korrekt per ort
// (site-config.ts), bara aldrig använt här. formatCalendarDate() nedan är
// MEDVETET annorlunda (ingen tidszon alls) -- rör den inte, se dess egen
// kommentar för varför.
const TZ = siteConfig.timezone;

export function formatDate(value: string | null): string {
  if (!value) return '';
  return new Date(value).toLocaleDateString(DATE_LOCALE, {
    weekday: 'short', month: 'long', day: 'numeric', timeZone: TZ,
  });
}

/** "Oct 16" -- QA finding #5 (2026-10): a short, title-tag-sized date
 *  suffix for disambiguating two real instances (event, alert) that
 *  share the exact same story.title (the scraped event name / alert
 *  type, which is correctly the same string across instances -- the
 *  REAL date lives in occurs_at, same reasoning formatOccursAt()'s own
 *  comment gives for meeting vs. event dates). Deliberately no weekday
 *  or year (unlike formatDate() above) -- this is appended to an
 *  already-long `<title>`/og:title string, not read as its own sentence. */
export function formatShortMonthDay(value: string | null): string {
  if (!value) return '';
  return new Date(value).toLocaleDateString(DATE_LOCALE, {
    month: 'short', day: 'numeric', timeZone: TZ,
  });
}

/** QA finding #5 (2026-10): the <title>/og:title text for a single story
 *  permalink -- s/[slug].astro's only caller. Appends formatShortMonthDay()
 *  for event/alert rows with a real occurs_at (see that function's own
 *  doc comment for why only these two: their story.title is correctly
 *  the same string across real different-day instances, and a <title>
 *  tag has no neighboring date context the way the page's own H1 does).
 *  Every other source_type's title is returned unchanged -- a meeting's
 *  own title already includes its date (build_title() in ai_pipeline/
 *  publish.py), so appending a second one here would just look doubled. */
export function titleTagForStory(story: Pick<Story, 'title' | 'source_type' | 'occurs_at'>): string {
  const wantsDateSuffix = (story.source_type === 'event' || story.source_type === 'alert') && story.occurs_at;
  if (!wantsDateSuffix) return story.title;
  return `${story.title} — ${formatShortMonthDay(story.occurs_at)}`;
}

export function formatTime(value: string | null): string {
  if (!value) return '';
  if (siteConfig.country === 'gb') return formatClockCompact(new Date(value), TZ);
  return new Date(value).toLocaleTimeString('en-US', {
    hour: 'numeric', minute: '2-digit', timeZone: TZ,
  });
}

/** What a midnight start with no end is called. Glasgow Life gives a date and no time for some listings (after its detail
 *  pages have been read), and on the UK site the list then shows the day only, never "TBC" or "All day" (owner 2026-10-27;
 *  the event page says "Time not listed"). The US sources' midnight starts are real all-day items. */
export function allDayWord(): string {
  return siteConfig.country === 'gb' ? '' : 'All day';
}

/** "6pm" for a series occurrence with a real clock time, '' for a date-only one (midnight with no end). */
export function seriesClockText(occursAt: string): string {
  return isAllDay({ start: new Date(occursAt).toISOString(), end: null }, TZ) ? '' : formatTime(occursAt);
}

export function formatDateTime(value: string | null, endsAt?: string | null): string {
  if (!value) return '';
  if (isAllDay({ start: new Date(value).toISOString(), end: endsAt ? new Date(endsAt).toISOString() : null }, TZ)) {
    return allDayWord() ? `${formatDate(value)} · ${allDayWord()}` : formatDate(value);
  }
  return `${formatDate(value)} at ${formatTime(value)}`;
}

/** "· 7:30 PM" suffix for a list row, or "· All day" for a midnight start with no
 *  real end (same rule as local-day.ts); '' when there is no start. */
export function formatTimeOrAllDay(start: string | null, end?: string | null): string {
  if (!start) return '';
  return isAllDay({ start: new Date(start).toISOString(), end: end ? new Date(end).toISOString() : null }, TZ)
    ? allDayWord() : formatTime(start);
}

/** Husförsäljningspris -- "$350,000", inga decimaler (öre är aldrig relevant här). */
export function formatPrice(value: number | null): string {
  if (value == null) return '—';
  return new Intl.NumberFormat('en-US', {
    style: 'currency', currency: 'USD', maximumFractionDigits: 0,
  }).format(value);
}

/**
 * meeting_date lagras som ett rent kalenderdatum (midnatt UTC) -- Legistar och
 * CivicEngage ger bara ETT datum, ingen tillförlitlig klockslag (Legistars
 * EventTime hämtas inte än). Körs ett sådant värde genom formatDate/formatTime
 * (som applicerar America/Chicago, UTC-5) skiftas det bakåt en dag: midnatt UTC
 * blir 19:00 föregående dag lokalt. Möten formateras därför direkt ur UTC-
 * komponenterna, ingen tidszon, inget klockslag som inte finns.
 *
 * Events och alerts har riktiga tidsstämplar och ska ALDRIG gå genom denna --
 * de använder formatDate/formatTime/formatDateTime som vanligt.
 */
export function formatCalendarDate(value: string | Date | null): string {
  if (!value) return '';
  // Drivern ger ibland en riktig sträng ("2026-08-03"), ibland redan ett
  // Date-objekt konstruerat med new Date(y, m, d) -- LOKAL tidszon, inte UTC.
  // new Date(value) + timeZone:'UTC' antar att value REPRESENTERAR UTC-midnatt,
  // vilket bara stämmer för strängfallet. Ett redan-konstruerat lokalt Date
  // tolkat om som UTC skiftar bakåt en dag så fort byggmaskinens lokala
  // tidszon ligger före UTC (upptäckt när verified_date visade "Sun, August 2"
  // för ett sparat 2026-08-03 på en UTC+2-maskin -- GitHub Actions kör i UTC
  // så det syns aldrig i produktion, men är samma latenta bugg som
  // meeting_date/sale_date riskerade). Läs därför ut år/månad/dag EXPLICIT ur
  // vad vi fick (sträng-split eller lokala Date-komponenter), och bygg om till
  // UTC-midnatt själva -- oberoende av byggmaskinens egen tidszon.
  const { y, m, d } = calendarDateParts(value)!;
  return new Intl.DateTimeFormat(DATE_LOCALE, {
    weekday: 'short', month: 'long', day: 'numeric', timeZone: 'UTC',
  }).format(new Date(Date.UTC(y, m, d)));
}

/** "Sunday, September 13, 2026" -- the place-layer handoff's own explicit
 *  "explicit dates written out" rule (5.1), for the /place/[slug] answer-
 *  first paragraph and exceptions list specifically. A real, full weekday
 *  name and year, unlike formatCalendarDate()'s abbreviated "Sun, September
 *  13" (which every EXISTING caller -- facility verified_date, etc. --
 *  already depends on unchanged). Same UTC-midnight-safe date-parts
 *  extraction as formatCalendarDate(), not a separate, second-guessed
 *  implementation of that same fix. */
export function formatFullCalendarDate(value: string | Date | null): string {
  if (!value) return '';
  const { y, m, d } = calendarDateParts(value)!;
  return new Intl.DateTimeFormat(DATE_LOCALE, {
    weekday: 'long', month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC',
  }).format(new Date(Date.UTC(y, m, d)));
}

/** "July 2026" -- for a value that represents a whole MONTH (e.g. ag_prices'
 *  as_of, always stored as the 1st of the reporting month), not a specific
 *  day. Same calendarDateParts()-based UTC-safe extraction as
 *  formatCalendarDate() above, just a different display format -- see that
 *  function's comment for why the day/month/year must be read out
 *  explicitly rather than trusted from a re-parsed Date. */
export function formatMonthYear(value: string | Date | null): string {
  if (!value) return '';
  const { y, m, d } = calendarDateParts(value)!;
  return new Intl.DateTimeFormat(DATE_LOCALE, {
    month: 'long', year: 'numeric', timeZone: 'UTC',
  }).format(new Date(Date.UTC(y, m, d)));
}

// calendarDateParts() moved to lib/calendar-date.ts (2026-10-15, imported
// above) so it's a dependency-free module place-hours.ts can safely import
// for client-side bundling -- re-exported here so every existing call site
// that imports it from THIS module keeps working unchanged. See that
// file's own comment.
export { calendarDateParts };

/** Meeting-date display, aware of siteConfig.meetingsHaveTime (see that
 *  flag's own comment on site-config.ts): Brookings/Legistar's meeting_date
 *  is a genuinely bare calendar date, so formatCalendarDate()'s no-tz-
 *  conversion UTC-read is correct and must stay unchanged there. Broomfield
 *  (AgendaLink) and Moreno Valley (eSCRIBE) meeting_date IS a real,
 *  tz-aware instant (as of their own 2026-09-30 scraper fixes) -- reading
 *  its raw UTC calendar date with NO conversion, the same way
 *  formatCalendarDate() does, lands on the WRONG local day for any evening
 *  meeting that crosses the UTC date boundary (confirmed live: id 11337's
 *  real Tue Oct 13 6pm Denver meeting stores as 2026-10-14T00:00:00Z, whose
 *  raw UTC date is Oct 14 -- a Wednesday). A real tz-aware day-read is
 *  needed for those two towns instead. Shared by formatOccursAt() below
 *  and every direct meeting-date display call site (StoryCard.astro,
 *  city-hall.astro). */
export function formatMeetingDate(value: string | Date | null): string {
  if (!siteConfig.meetingsHaveTime) return formatCalendarDate(value);
  if (!value) return '';
  return new Date(value).toLocaleDateString(DATE_LOCALE, {
    weekday: 'short', month: 'long', day: 'numeric', timeZone: TZ,
  });
}

/** A meeting card's date line: the day, plus the clock time where one was read (owner 2026-10-28: the card said "Tue 3 November" while
 *  the page said "Tue 3 November at 1pm"). Midnight with no end is a date with no time and stays day-only. The page itself builds
 *  "<day> at <time>" from formatMeetingDate() + formatTime(), so only cards use this. */
export function formatMeetingKicker(value: string | Date | null): string {
  const day = formatMeetingDate(value);
  if (!value || !siteConfig.meetingsHaveTime) return day;
  const iso = new Date(value).toISOString();
  return isAllDay({ start: iso, end: null }, TZ) ? day : `${day} · ${formatTime(iso)}`;
}

/** Rätt formatering av story.occurs_at givet KÄLLTYP -- enda stället den
 *  distinktionen behöver göras, så inget anropsställe kan glömma den. */
/** Whether a story's date line is the series kicker ("Regular · Sat 10:30am") rather than one date. */
export function showsSeriesKicker(story: Pick<Story, 'source_type'> & { is_recurring_series?: boolean }): boolean {
  return siteConfig.country === 'gb' && story.source_type === 'event' && Boolean(story.is_recurring_series);
}

export function formatOccursAt(story: Pick<Story, 'source_type' | 'occurs_at'> & { ends_at?: string | null; is_recurring_series?: boolean; meta?: { recurrence?: string } | null }): string {
  if (!story.occurs_at) return '';
  if (showsSeriesKicker(story)) {
    return seriesKicker(story.meta?.recurrence, story.occurs_at, TZ, seriesClockText(story.occurs_at));
  }
  if (story.source_type === 'meeting' || story.source_type === 'meeting_followup') return formatMeetingDate(story.occurs_at);
  return formatDateTime(story.occurs_at, story.ends_at);
}

/** "in 6 days" / "tomorrow" / "today" -- för skyltremsan.
 *
 *  Item B3 (fix): the original version divided raw elapsed milliseconds
 *  (`new Date(value).getTime() - Date.now()`) by 86,400,000 and
 *  Math.ceil()'d the result -- the exact same bug class formatMeetingDate()'s
 *  own comment above describes and this session has already fixed
 *  elsewhere (this-week.ts's module docstring has the full rundown): a
 *  raw-elapsed-time bucket is not the same question as "how many TOWN-LOCAL
 *  calendar days away is this." Concretely wrong case: at 00:30 local on
 *  game day itself, a 7pm local start is ~18.5 real hours away --
 *  Math.ceil(18.5 / 24) = 1, so the old code said "tomorrow" for a game
 *  happening LATER THAT SAME local day. Fixed by reusing time.ts's
 *  calendarDayDiff() -- the same town-timezone-aware whole-day arithmetic
 *  relativeTime() already relies on -- instead of a second, raw-elapsed-time
 *  implementation of "how many days away." `now`/`timeZone` are explicit
 *  parameters (not read from Date.now()/siteConfig internally) for the same
 *  testability reason relativeTime() takes them explicitly. */
export function countdown(value: string | null, now: Date, timeZone: string): string {
  if (!value) return '';
  const days = calendarDayDiff(new Date(value), now, timeZone);
  if (days <= 0) return 'today';
  if (days === 1) return 'tomorrow';
  return `in ${days} days`;
}

/* ---------------------------------------------------- event venue / JSON-LD */

// Venue resolution for Event JSON-LD reuses getFacilities()/Facility above
// (see db/migrations/020_event_venue_resolution.sql for the aliases/
// street_address/postal_code columns added for this) -- resolution happens
// fresh on every build against the live `facilities` table, so adding an
// alias re-resolves every previously-unmatched event on the next rebuild
// with no pipeline re-run. See ai_pipeline/venue_registry.py's module
// docstring for the full design.

/** Same algorithm as ai_pipeline.venue_registry.normalize_venue() -- kept as
 *  a small duplicated function rather than a cross-language shared module,
 *  same tradeoff this codebase already makes for OUTLIER_PRICE_FLOOR (see
 *  ai_pipeline/home_sales_digest.py + home-sales.astro). Scraped LOCATION
 *  strings are "Name,Street, City, ST ZIP, USA" -- only the name part
 *  (before the first comma) is ever what a curated alias would list.
 *
 *  Owner 5 dec p4: case, punctuation, "&" vs "and" and a leading "The" do not
 *  tell two venue names apart -- sdsu_events writes "The Oscar Larson
 *  Performing Arts Center" (place: "Oscar Larson Performing Arts Center") and
 *  "McCrory Gardens Education and Visitor Center" (alias: "... Education &
 *  Visitor Center"). Both sides of every match go through this function.
 *  Owner 5 dec: a hyphen separates words ("Valleys-The Inland Empire" ->
 *  "valleys the inland empire"), so it becomes a space, not nothing. */
export function normalizeVenue(raw: string | null | undefined): string | null {
  if (!raw || !raw.trim()) return null;
  const namePart = raw.split(',')[0].replace(/^[A-Z0-9 .'-]+:\s*/, '');
  const normalized = namePart
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/-/g, ' ')
    .replace(/[^\p{L}\p{N}\s]/gu, '')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^the /, '');
  return normalized || null;
}

/** Build once per page render (or once per events-listing render) and reuse
 *  across many resolveVenue() calls -- avoids rebuilding the alias map per
 *  event. */
export function buildVenueIndex(facilities: Facility[]): Map<string, Facility> {
  const index = new Map<string, Facility>();
  for (const facility of facilities) {
    for (const candidate of [facility.name, ...(facility.aliases ?? [])]) {
      const norm = normalizeVenue(candidate);
      if (norm) index.set(norm, facility);
    }
  }
  return index;
}

export function resolveVenue(index: Map<string, Facility>, rawVenue: string | null | undefined): Facility | null {
  const norm = normalizeVenue(rawVenue);
  if (norm === null) return null;
  return index.get(norm) ?? null;
}

/** BOTH street_address and postal_code must be present for a resolved
 *  facility to count as rich-result-eligible -- a facility seeded without a
 *  verified structured address (see data/facilities/*.json) still resolves
 *  for display purposes elsewhere, but must never emit a Place claiming an
 *  address it doesn't actually have. */
export function hasResolvedAddress(facility: Facility | null): boolean {
  return Boolean(facility && facility.street_address && facility.postal_code);
}

/** Venue name -> the facility's verified street + ZIP, or null (no exact name/alias hit, or no verified structured address).
 *  For holiday-page.ts withFacilityAddresses (owner 2026-12-04 p3). */
export function facilityAddressResolver(facilities: Facility[]): (venueName: string) => { street_address: string; postal_code: string } | null {
  const index = buildVenueIndex(facilities);
  return (venueName) => {
    const f = resolveVenue(index, venueName);
    return f && hasResolvedAddress(f) ? { street_address: f.street_address!, postal_code: f.postal_code! } : null;
  };
}

const VIRTUAL_VENUE_KEYWORDS = [
  'virtual', 'online event', 'zoom', 'webinar', 'livestream', 'webex',
  'google meet', 'microsoft teams', 'teams meeting', 'via video',
];
/** Whole-text matches only; mirrors ai_pipeline/venue_registry.py _VIRTUAL_WHOLE. */
const VIRTUAL_VENUE_WHOLE: ReadonlySet<string> = new Set(['online']);

/** Same keyword set as ai_pipeline.venue_registry.is_virtual() -- see that
 *  module for why this stays deliberately conservative (a false negative
 *  just falls through to normal venue resolution, never a wrong address). */
export function isVirtualVenue(...texts: (string | null | undefined)[]): boolean {
  // A text that is exactly "Online" (BERC's LOCATION for a web event, owner 2026-12-03) is virtual; "online" inside a longer text is not.
  if (texts.some((t) => t != null && VIRTUAL_VENUE_WHOLE.has(t.replace(/\s+/g, ' ').trim().toLowerCase()))) return true;
  const joined = texts.filter(Boolean).join(' ').toLowerCase();
  return VIRTUAL_VENUE_KEYWORDS.some((kw) => joined.includes(kw));
}

/**
 * Format a UTC ISO timestamp with an explicit local offset (e.g.
 * "2026-09-08T23:00:00-07:00") instead of "Z" -- Google's Event structured-
 * data guidance calls for an explicit offset on startDate/endDate. Postgres
 * TIMESTAMPTZ columns come back from Neon as UTC; both represent the same
 * instant, but an offset is what's actually asked for. Dependency-free
 * (no date library in this project) via Intl.DateTimeFormat, which has
 * IANA-zone support in both Node (build) and the Cloudflare Pages runtime.
 */
export function toZonedISOString(utcIso: string, timeZone: string): string {
  const date = new Date(utcIso);
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone, hourCycle: 'h23',
    year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit',
    timeZoneName: 'shortOffset',
  }).formatToParts(date);

  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? '';
  const offsetMatch = get('timeZoneName').match(/GMT([+-])(\d{1,2})(?::?(\d{2}))?/);
  const offset = offsetMatch
    ? `${offsetMatch[1]}${offsetMatch[2].padStart(2, '0')}:${(offsetMatch[3] ?? '00').padStart(2, '0')}`
    : '+00:00';

  return `${get('year')}-${get('month')}-${get('day')}T${get('hour')}:${get('minute')}:${get('second')}${offset}`;
}

/* ----------------------------------------------------- city hall projects */
// See db/migrations/023_city_hall_projects.sql and NEEDS-HUMAN-REVIEW.md,
// "Week 3 -- City Hall Project Pages". Projects are a hand-curated
// registry (data/projects/<town_id>.json, see scripts/seed_projects.py),
// threaded with real meeting outcomes by ai_pipeline/project_updates.py --
// this file only reads what that pipeline already verified, it never
// derives a status or outcome itself.

export interface Project {
  slug: string;
  title: string;
  description: string;
  status: string;
  location_text: string | null;
  lat: number | null;
  lon: number | null;
  home_sales_zip: string | null;
  updated_at: string;
  // Story Threads extension (db/migrations/032_project_threads.sql) -- see
  // projectActivityState() below for how these two combine into a display
  // state. (projects.rolling_summary is model-written text and is never read here.)
  resolved_at: string | null;
  // Story Threads Phase 2 cross-linking (db/migrations/040_project_
  // workplace_watch_link.sql) -- hand-curated, same pattern as
  // home_sales_zip above (never auto-matched by title text). slug is the
  // raw employers.slug value; name is resolved via a JOIN at read time
  // (see getProjects()/getProjectBySlug()) so the page can show a real
  // label ("Ball Corporation"), not a bare slug. Both null together means
  // "not curated / doesn't apply" -- same honest-empty convention as
  // home_sales_zip.
  workplace_watch_employer_slug: string | null;
  workplace_watch_employer_name: string | null;
}

export interface ProjectUpdate {
  source_type: string;
  entry_date: string;
  body: string | null;
  meeting_date: string | null;
  agenda_counter: string | null;
  agenda_title: string | null;
  agenda_url: string | null;
  outcome: string;
  vote_yes: number | null;
  vote_no: number | null;
  vote_abstain: number | null;
  vote_absent: number | null;
  source_url: string | null;
  // A human-verified REAL outcome the automated pipeline has no path to
  // (no Action Summary/Legistar history record exists for this row) --
  // see db/migrations/052_project_update_outcome_override.sql's own
  // docstring. Always paired with outcome_override_source_url (DB CHECK
  // constraint enforces both-or-neither); takes display priority over
  // `outcome`/vote_* wherever a page renders this row -- the pipeline
  // itself never writes either column, so a set value is durable across
  // every future rerun.
  outcome_override: string | null;
  outcome_override_source_url: string | null;
}

// Mirrors ai_pipeline/project_threads.py's STALLED_AFTER_DAYS /
// thread_activity_state() exactly -- same duplicate-across-layers tradeoff
// this codebase already makes for OUTLIER_PRICE_FLOOR / normalize_venue().

export function projectActivityState(project: Pick<Project, 'updated_at' | 'resolved_at'>): 'active' | 'stalled' | 'resolved' {
  if (project.resolved_at) return 'resolved';
  const daysSinceUpdate = (buildNowMs() - new Date(project.updated_at).getTime()) / (1000 * 60 * 60 * 24);
  return daysSinceUpdate >= STALLED_AFTER_DAYS ? 'stalled' : 'active';
}

/** 'pending' isn't a real project status (it's an update-level outcome) --
 *  every project row itself is always one of these five, recomputed by
 *  ai_pipeline/project_updates.py from its most recent update's outcome. */
export const PROJECT_STATUS_LABELS: Record<string, string> = {
  under_review: 'In planning review',
  approved: 'Approved',
  permitted: 'Permitted',
  under_construction: 'Under construction',
  complete: 'Complete',
  denied: 'Denied',
};

/** The ONE wording for "no outcome recorded yet" on a project_updates row,
 *  used everywhere a reader sees one (the project page's own timeline, the
 *  homepage's recent-updates teaser) -- deliberately a single shared
 *  constant, not a per-page string, after two call sites independently
 *  drifted to different wording for the exact same fact. */
export const PROJECT_PENDING_OUTCOME_LABEL = 'Outcome not yet published.';

export async function getProjects(): Promise<Project[]> {
  return (await sql`
    SELECT p.slug, p.title, p.description, p.status, p.location_text, p.lat, p.lon,
           p.home_sales_zip, p.updated_at, p.resolved_at,
           p.workplace_watch_employer_slug, e.name AS workplace_watch_employer_name
      FROM projects p
      LEFT JOIN employers e
        ON e.town_id = p.town_id AND e.slug = p.workplace_watch_employer_slug
     WHERE p.town_id = ${TOWN_ID} AND (to_jsonb(p) ->> 'source_type') IS DISTINCT FROM 'cip_page'
     ORDER BY p.updated_at DESC
  `) as Project[];
}

export async function getProjectBySlug(slug: string): Promise<Project | null> {
  const rows = (await sql`
    SELECT p.slug, p.title, p.description, p.status, p.location_text, p.lat, p.lon,
           p.home_sales_zip, p.updated_at, p.resolved_at,
           p.workplace_watch_employer_slug, e.name AS workplace_watch_employer_name
      FROM projects p
      LEFT JOIN employers e
        ON e.town_id = p.town_id AND e.slug = p.workplace_watch_employer_slug
     WHERE p.town_id = ${TOWN_ID} AND p.slug = ${slug} AND (to_jsonb(p) ->> 'source_type') IS DISTINCT FROM 'cip_page'
     LIMIT 1
  `) as Project[];
  return rows[0] ?? null;
}

/** A project's full sourced timeline, oldest first -- the accumulating
 *  history a project page renders. Ordered by entry_date, not meeting_date
 *  -- a traffic-sourced row (Story Threads extension) has no meeting_date
 *  at all, see db/migrations/032_project_threads.sql. */
export async function getProjectUpdates(slug: string): Promise<ProjectUpdate[]> {
  return (await sql`
    SELECT u.source_type, u.entry_date, u.body, u.meeting_date, u.agenda_counter,
           u.agenda_title, u.agenda_url, u.outcome, u.vote_yes, u.vote_no,
           u.vote_abstain, u.vote_absent, u.source_url,
           u.outcome_override, u.outcome_override_source_url
      FROM project_updates u
      JOIN projects p ON p.id = u.project_id
     WHERE p.town_id = ${TOWN_ID} AND p.slug = ${slug} AND (to_jsonb(p) ->> 'source_type') IS DISTINCT FROM 'cip_page'
     ORDER BY u.entry_date ASC
  `) as ProjectUpdate[];
}

/** Recent milestones across every project, newest first -- for the
 *  homepage teaser (see index.astro). A "milestone" here is just any
 *  update within the window, pending or confirmed alike; the homepage
 *  itself decides how to word each state, this just supplies real rows. */
export async function getRecentProjectUpdates(limit = 3): Promise<(ProjectUpdate & { project_slug: string; project_title: string })[]> {
  return (await sql`
    SELECT u.source_type, u.entry_date, u.body, u.meeting_date, u.agenda_counter, u.agenda_title,
           u.agenda_url, u.outcome, u.vote_yes, u.vote_no, u.vote_abstain,
           u.vote_absent, u.source_url,
           u.outcome_override, u.outcome_override_source_url,
           p.slug AS project_slug, p.title AS project_title
      FROM project_updates u
      JOIN projects p ON p.id = u.project_id
     WHERE p.town_id = ${TOWN_ID} AND (to_jsonb(p) ->> 'source_type') IS DISTINCT FROM 'cip_page'
       AND u.meeting_date >= COALESCE(${pinnedNowIso()}::timestamptz, now()) - interval '14 days'
     ORDER BY u.meeting_date DESC
     LIMIT ${limit}
  `) as (ProjectUpdate & { project_slug: string; project_title: string })[];
}

/** Every project update, oldest first, no date window -- unlike
 *  getRecentProjectUpdates() above (14 days, DESC, capped), this is for
 *  /this-week/[week].astro's day-by-day view, which needs to reach
 *  arbitrarily far back into the archive (see lib/this-week.ts). Same
 *  "fetch broad once, filter in TS" pattern as getSeasonGames/
 *  getRegionalSports -- the table is small enough (one row per real,
 *  hand-curated project's real meeting outcomes) that a second per-week
 *  query per project would be pure overhead for no accuracy gain. */
export async function getAllProjectUpdatesForWeekly(): Promise<(ProjectUpdate & { project_slug: string; project_title: string })[]> {
  return (await sql`
    SELECT u.source_type, u.entry_date, u.body, u.meeting_date, u.agenda_counter, u.agenda_title,
           u.agenda_url, u.outcome, u.vote_yes, u.vote_no, u.vote_abstain,
           u.vote_absent, u.source_url, p.slug AS project_slug, p.title AS project_title
      FROM project_updates u
      JOIN projects p ON p.id = u.project_id
     WHERE p.town_id = ${TOWN_ID} AND (to_jsonb(p) ->> 'source_type') IS DISTINCT FROM 'cip_page'
       AND u.meeting_date IS NOT NULL
     ORDER BY u.meeting_date ASC
  `) as (ProjectUpdate & { project_slug: string; project_title: string })[];
}

/** Month in Review: every project update entered in [start, end), bucketed
 *  by entry_date (not meeting_date, which is NULL for a traffic-sourced
 *  update -- see migration 032's own comment on why entry_date is the
 *  source_type-agnostic column every row actually has). */
export async function getProjectUpdatesInMonth(start: Date, end: Date): Promise<(ProjectUpdate & { project_slug: string })[]> {
  return (await sql`
    SELECT u.source_type, u.entry_date, u.body, u.meeting_date, u.outcome,
           p.slug AS project_slug
      FROM project_updates u
      JOIN projects p ON p.id = u.project_id
     WHERE p.town_id = ${TOWN_ID} AND (to_jsonb(p) ->> 'source_type') IS DISTINCT FROM 'cip_page'
       AND u.entry_date >= ${start.toISOString()} AND u.entry_date < ${end.toISOString()}
  `) as (ProjectUpdate & { project_slug: string })[];
}

/** Earliest entry_date ever recorded for this town's projects -- same
 *  global-floor role as the traffic/jobs "first ever seen" queries above. */
export async function getProjectUpdatesFirstEntryDate(): Promise<string | null> {
  const rows = await sql`
    SELECT MIN(u.entry_date) AS first_entry
      FROM project_updates u JOIN projects p ON p.id = u.project_id
     WHERE p.town_id = ${TOWN_ID} AND (to_jsonb(p) ->> 'source_type') IS DISTINCT FROM 'cip_page'
  `;
  return (rows[0] as { first_entry: string | null })?.first_entry ?? null;
}

/* ------------------------------------------- capital improvement projects (Fas 5 source 2) */
// The City's own CIP list (lib/capital-projects.ts, db/migrations/074_capital_projects.sql): projects rows with source_type
// 'cip_page'. Every query above leaves them out (the to_jsonb() filter also works before 074 adds the column), so the meeting-
// tracked /city-hall/projects/ and Story Threads are unchanged (owner decision D, 2026-11-20). Before 074 is applied the columns
// do not exist: these readers then return nothing and /projects/ shows its empty state, never a failed build.

function isMissingColumn(err: unknown): boolean {
  const code = (err as { code?: string })?.code;
  return code === '42703' || /column .* does not exist/i.test(String((err as Error)?.message ?? ''));
}

function normCip(r: Record<string, unknown>): CipProject {
  return {
    slug: String(r.slug), title: String(r.title), description: String(r.description ?? ''), source_url: String(r.source_url),
    timeline: Array.isArray(r.timeline) ? (r.timeline as CipProject['timeline']) : null,
    cost_text: (r.cost_text as string | null) ?? null,
    last_checked_at: r.last_checked_at ? new Date(r.last_checked_at as string).toISOString() : null,
    delisted_at: r.delisted_at ? new Date(r.delisted_at as string).toISOString() : null,
  };
}

export async function getCapitalProjects(): Promise<CipProject[]> {
  if (!siteConfig.capitalProjects) return [];
  try {
    const rows = await sql`
      SELECT slug, title, description, source_url, timeline, cost_text, last_checked_at, delisted_at
        FROM projects
       WHERE town_id = ${TOWN_ID} AND source_type = 'cip_page'
       ORDER BY title`;
    return (rows as Record<string, unknown>[]).map(normCip);
  } catch (err) {
    if (isMissingColumn(err)) return [];
    throw err;
  }
}

/** A CIP project's dated changes, oldest first (the page's own timeline over time). */
export async function getCapitalProjectUpdates(slug: string): Promise<CipUpdate[]> {
  try {
    const rows = await sql`
      SELECT u.entry_date, u.change_kind, u.body, u.source_url
        FROM project_updates u JOIN projects p ON p.id = u.project_id
       WHERE p.town_id = ${TOWN_ID} AND p.slug = ${slug} AND p.source_type = 'cip_page' AND u.source_type = 'cip_page'
       ORDER BY u.entry_date ASC, u.id ASC`;
    return (rows as Record<string, unknown>[]).map((r) => ({
      entry_date: new Date(r.entry_date as string).toISOString(), change_kind: String(r.change_kind ?? ''),
      body: String(r.body ?? ''), source_url: (r.source_url as string | null) ?? null,
    }));
  } catch (err) {
    if (isMissingColumn(err)) return [];
    throw err;
  }
}

/** CityStatus's `next_meeting` module (lib/cityStatus.ts) -- the soonest
 *  upcoming meeting of any body, town-wide. `body` is the meeting type
 *  ("City Council", "Planning Commission", ...).
 *
 *  Bug fixed 2026-09-30: this used to format a clock time in SQL via
 *  AT TIME ZONE + to_char, on the stated assumption that meeting_date
 *  always carries a genuine time-of-day. True for Moreno Valley (eSCRIBE)
 *  and Broomfield (AgendaLink) as of this fix, but NEVER true for
 *  Brookings: Legistar's EventDate has no time component (EventTime not
 *  fetched, see legistar_v1.py), so meeting_date there is a bare calendar
 *  date stored at UTC midnight. AT TIME ZONE 'America/Chicago' on a bare
 *  date shifts it to ~7 PM the PREVIOUS evening (confirmed live: a
 *  Thursday meeting rendered as "Wed 7:00 PM") -- exactly the "UTC
 *  midnight != local calendar day" bug formatCalendarDate() already
 *  guards against everywhere else on the site. `siteConfig.meetingsHaveTime`
 *  (site-config.ts) records which towns' source genuinely has a time, so
 *  this can show a real time where one exists instead of either
 *  fabricating one (the old bug) or hiding a real one everywhere (an
 *  earlier, too-broad fix attempt).
 *
 *  The 5-row window + in-JS filtering (rather than a single SQL WHERE
 *  clause) exists because "is this meeting still upcoming" needs a
 *  DIFFERENT comparison per town: a real instant (meetingsHaveTime) vs. a
 *  local calendar date read straight from meeting_date's own UTC
 *  components, never tz-converted (bare date) -- the same two rules
 *  formatMeetingWhen() below applies for display, kept in sync by sharing
 *  the same flag instead of duplicating the distinction in raw SQL.
 *
 *  Returns null when this town has no meeting scheduled in the future at
 *  all -- a real, honest state (see check_no_prediction-adjacent
 *  principle: no meeting found is not the same as "on recess", so the
 *  caller shows an omitted row, not a guessed one). */
export interface NextMeeting {
  body: string;
  meeting_date: string;
  agenda_url: string | null;
}

// A Legistar "Notice of Quorum" posting (SDCL 1-25-1.1) announces that
// enough members of a body MIGHT attend some unrelated public event (a
// ribbon-cutting, a parade, a BBQ) to technically constitute a quorum --
// explicitly "no official city business will be acted upon." Confirmed
// live 2026-10-01: 24 of Brookings' published meeting stories were
// actually one of these, not a real meeting -- e.g. the "Next meeting"
// hero showed "City Council, Thu, October 1" for what was really a solar
// farm ribbon-cutting. Mirrors ai_pipeline/publish.py's
// is_quorum_notice_only() exactly (same two-phrase requirement -- a real
// meeting's own agenda routinely includes a "determination of a quorum"
// step without being a notice-only posting, confirmed live that phrasing
// never co-occurs with "no official city business").
function isQuorumNoticeOnly(rawData: Record<string, unknown> | null): boolean {
  const agendaText = (rawData?.agenda_text as string) ?? '';
  return /notice of quorum/i.test(agendaText) && /no official city business/i.test(agendaText);
}

export async function getNextMeeting(): Promise<NextMeeting | null> {
  // `- interval '1 day'` buffer: a bare-date meeting_date is anchored to
  // UTC midnight, which is already several hours in the PAST in UTC while
  // its real local calendar date hasn't started yet in a negative-UTC-
  // offset town -- without this buffer a same-day Brookings meeting could
  // be excluded from this window hours before it actually happens locally.
  // LIMIT 10 (not 5): a notice-of-quorum row can occupy an early slot in
  // this window and gets filtered out below, so a slightly wider candidate
  // pool avoids running out of rows on a quorum-notice-heavy stretch.
  const rows = (await sql`
    SELECT body, meeting_date, agenda_url, raw_data
      FROM meetings
     WHERE town_id = ${TOWN_ID}
       AND body IS NOT NULL
       AND meeting_date >= COALESCE(${pinnedNowIso()}::timestamptz, now()) - interval '1 day'
     ORDER BY meeting_date ASC
     LIMIT 10
  `) as (NextMeeting & { raw_data: Record<string, unknown> | null })[];

  const realMeetings = rows.filter((r) => !isQuorumNoticeOnly(r.raw_data));

  if (siteConfig.meetingsHaveTime) {
    const now = buildNowMs();
    return realMeetings.find((r) => new Date(r.meeting_date).getTime() >= now) ?? null;
  }
  const todayLocalYmd = new Intl.DateTimeFormat('en-CA', {
    timeZone: siteConfig.timezone, year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(buildNow());
  return realMeetings.find((r) => {
    // neon returns a timestamptz as a string in some code paths and an
    // already-parsed Date in others (see calendarDateParts()'s own comment
    // above) -- reuse that same helper rather than assuming .slice() works.
    const { y, m, d } = calendarDateParts(r.meeting_date)!;
    const ymd = `${y}-${String(m + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    return ymd >= todayLocalYmd;
  }) ?? null;
}

/** Display string for a NextMeeting -- "Tue, Oct 14, 6:00 PM" when the
 *  town's source has a real time (siteConfig.meetingsHaveTime), else just
 *  the bare calendar date ("Wed, Oct 1") via formatCalendarDate. See
 *  getNextMeeting()'s own comment for why this can't be one formatter for
 *  every town. */
export function formatMeetingWhen(meeting: NextMeeting): string {
  if (!siteConfig.meetingsHaveTime) return formatCalendarDate(meeting.meeting_date);
  const date = new Date(meeting.meeting_date);
  const weekday = date.toLocaleDateString('en-US', { weekday: 'short', timeZone: TZ });
  const time = siteConfig.country === 'gb'
    ? formatClockCompact(date, TZ)
    : date.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: TZ });
  return `${weekday}, ${time}`;
}

// isSandboxUrl lives in ./sandbox-url (pure, so lib/meetings-view.ts can use it without the database client); same name, same behaviour.
export { isSandboxUrl } from './sandbox-url';

/** Build-time safety net for isSandboxUrl() -- every render site that emits
 *  story.source_url (s/[slug].astro, article-jsonld.ts, city-hall/projects/
 *  [slug].astro) already gates on isSandboxUrl(), but this queries the raw
 *  DB directly so a FUTURE render site that forgets that gate still gets
 *  caught here instead of silently leaking a sandbox URL into published
 *  output. See build-checks.ts's runBuildTimeChecks(). */
export async function getSandboxSourceUrlSlugs(): Promise<string[]> {
  const rows = (await sql`
    SELECT slug FROM stories
     WHERE town_id = ${TOWN_ID} AND source_url LIKE 'https://sandbox.%'
  `) as { slug: string }[];
  return rows.map((r) => r.slug);
}

/** "Part of an ongoing story" banner support (Story Threads) -- a meeting
 *  STORY (s/[slug].astro) doesn't carry meetings.id as its own column, but
 *  the id is already the stable suffix of every meeting slug ("meeting-123"
 *  or the dated "meeting-2026-08-27-123") -- same established pattern this
 *  codebase already uses for alert stories (see getUpcomingAlerts()'s own
 *  `s.slug = 'alert-' || e.id` join). Returns [] (not an error) whenever
 *  this meeting was never threaded onto a project -- the common case.
 *  Every linked project (owner 13 Dec 2026), each once, in the order it was first linked to the meeting (its lowest
 *  project_updates id); lib/thread-projects.ts shows at most three. */
export async function getProjectsForMeetingId(meetingId: number): Promise<{ slug: string; title: string }[]> {
  return structuredClone((await projectsByMeeting()).get(Number(meetingId)) ?? []);
}

/** One read per build (A6 1b): meeting id -> its projects, first-linked first. Moreno meetings 2192 and 13784 are on three each
 *  (13 Dec 2026). */
const projectsByMeeting = perBuild(async () => {
  const rows = (await sql`
    SELECT u.meeting_id, p.slug, p.title, MIN(u.id) AS first_link
      FROM project_updates u
      JOIN projects p ON p.id = u.project_id
     WHERE p.town_id = ${TOWN_ID} AND u.meeting_id IS NOT NULL
     GROUP BY u.meeting_id, p.id, p.slug, p.title
     ORDER BY u.meeting_id, first_link
  `) as { meeting_id: number; slug: string; title: string }[];
  const byMeeting = groupBy(rows, (r) => Number(r.meeting_id));
  return new Map([...byMeeting].map(([k, list]) => [k, list.map((r) => ({ slug: r.slug, title: r.title }))]));
});

/** Phase 7 ("Decisions"): one row per substantive agenda item that carries
 *  a real Matter/case -- see ai_pipeline/meeting_decisions_legistar.py's
 *  module docstring for how outcome/votes/consent fields are derived and
 *  verified. Ordered by event_item_id, which is monotonically assigned by
 *  Legistar in agenda order within a meeting (confirmed live against
 *  cityofbrookings: item ids within one event increase with agenda
 *  position), so no separate agenda_number sort is needed for Legistar
 *  rows. event_item_id is NULL for any non-Legistar row (see
 *  db/migrations/055_meeting_decisions_source_system.sql) -- every row for
 *  one meeting_id is always from the SAME source system (a meeting is
 *  scraped by exactly one town pipeline), so NULLS LAST never mixes
 *  Legistar and non-Legistar rows together; it only matters for a future
 *  non-Legistar meeting's own rows sorting among themselves, where `id ASC`
 *  (insertion order) is the tiebreak. */
export async function getMeetingDecisions(meetingId: number): Promise<MeetingDecision[]> {
  return structuredClone((await decisionsByMeeting()).get(Number(meetingId)) ?? []);
}

/** One read per build (A6 1b): every meeting's decisions, in the order above (309 rows in all four towns, 12 Dec 2026). */
const decisionsByMeeting = perBuild(async () => {
  const rows = (await sql`
    SELECT meeting_id, id, event_item_id, agenda_number, title, matter_id, matter_file, matter_type,
           action_text, outcome, is_consent_item, consent_block_event_item_id, votes, source_url
      FROM meeting_decisions
     ORDER BY meeting_id, event_item_id ASC NULLS LAST, id ASC
  `) as (MeetingDecision & { meeting_id: number })[];
  const byMeeting = groupBy(rows, (r) => Number(r.meeting_id));
  return new Map([...byMeeting].map(([k, list]) => [k, list.map(({ meeting_id: _m, ...d }) => d as MeetingDecision)]));
});

/** Month in Review: every decision whose MEETING falls in [start, end) --
 *  meeting_decisions has no date column of its own, only meeting_id, so
 *  this joins meetings for meeting_date exactly like
 *  getProjectsForMeetingId() does. NOTE: meeting_decisions is populated
 *  only by the Legistar pipeline (ai_pipeline/meeting_decisions_legistar.py)
 *  -- for a town whose city council runs on a different system (Moreno
 *  Valley's eSCRIBE), this naturally returns rows only for any Legistar-
 *  sourced body that town also has (e.g. Riverside County), not city
 *  council votes. City council outcomes for such a town live in
 *  project_updates.outcome instead -- see getProjectUpdatesInMonth(). */
export async function getMeetingDecisionsInMonth(start: Date, end: Date): Promise<(Pick<MeetingDecision, 'outcome'> & { meeting_date: string })[]> {
  return (await sql`
    SELECT md.outcome, m.meeting_date
      FROM meeting_decisions md
      JOIN meetings m ON m.id = md.meeting_id
     WHERE m.town_id = ${TOWN_ID}
       AND m.meeting_date >= ${start.toISOString()} AND m.meeting_date < ${end.toISOString()}
  `) as (Pick<MeetingDecision, 'outcome'> & { meeting_date: string })[];
}

/** Earliest meeting_date with at least one decision recorded for this
 *  town -- same global-floor role as the other modules' "first ever" queries. */
export async function getMeetingDecisionsFirstEverDate(): Promise<string | null> {
  const rows = await sql`
    SELECT MIN(m.meeting_date) AS first_decision
      FROM meeting_decisions md JOIN meetings m ON m.id = md.meeting_id
     WHERE m.town_id = ${TOWN_ID}
  `;
  return (rows[0] as { first_decision: string | null })?.first_decision ?? null;
}

/** Phase 7, "Link decisions to projects": strict MatterId match only --
 *  same discipline as case_numbers matching elsewhere in this codebase
 *  (ai_pipeline/project_registry.py), never a fuzzy title/keyword guess. */
export async function getProjectForMatterId(matterId: number): Promise<{ slug: string; title: string } | null> {
  const hit = (await projectByMatter()).get(Number(matterId));
  return hit ? { ...hit } : null;
}

/** One read per build (A6 1b): matter id -> its project; a matter on two projects (none, 12 Dec 2026) gets the lower project id. */
const projectByMatter = perBuild(async () => {
  const rows = (await sql`
    SELECT DISTINCT ON (m.matter_id) m.matter_id, p.slug, p.title
      FROM projects p, unnest(p.legistar_matter_ids) AS m(matter_id)
     WHERE p.town_id = ${TOWN_ID}
     ORDER BY m.matter_id, p.id
  `) as { matter_id: number; slug: string; title: string }[];
  return new Map(rows.map((r) => [Number(r.matter_id), { slug: r.slug, title: r.title }]));
});

/** /election-results at build time: the same public payload /api/election-results serves (latest VALID snapshot,
 *  contestsInScope, percentages from votes), so the numbers are in the static HTML (owner B4, 2026-11-11). Null for a
 *  town without a results feed (Moreno Valley is link-only) -- the page then shows the official link only. */
export async function getElectionResults(now: Date = buildNow()): Promise<PublicResults | null> {
  const town = ELECTION_TOWNS[TOWN_ID];
  if (!town || town.source.kind === 'link_only') return null;
  const snapshot = await readLastValid((text, params) => sql(text, params) as unknown as Promise<Array<Record<string, unknown>>>, TOWN_ID, town.cadence.electionDate);
  return toPublic(town, snapshot, now);
}

// ---- "<Town> in numbers" (Fas 4, lib/town-numbers.ts) ----

/** Successful reads of one scraper source: the first ever and every start since `since` (the weeks the source covered, D1). */
export async function getOkReadStarts(sourceKey: string, since: Date): Promise<{ first: string | null; starts: string[] }> {
  const [first, rows] = await Promise.all([
    sql`SELECT MIN(started_at) AS first FROM scrape_runs WHERE town_id = ${TOWN_ID} AND source_key = ${sourceKey} AND status = 'ok'`,
    sql`SELECT started_at FROM scrape_runs
         WHERE town_id = ${TOWN_ID} AND source_key = ${sourceKey} AND status = 'ok' AND started_at >= ${since.toISOString()}`,
  ]);
  return {
    first: (first[0] as { first: string | null } | undefined)?.first ?? null,
    starts: (rows as { started_at: string }[]).map((r) => r.started_at),
  };
}

/** occurs_at of every event occurrence in [start, end): the same WHERE and filter as getEventStoriesOccurringBetween(), only the date. */
export async function getEventOccurrencesBetween(start: Date, end: Date): Promise<string[]> {
  const hidden = await listHidden();
  const rows = (await sql`
    SELECT slug, superseded_by_slug, occurs_at FROM stories
     WHERE town_id = ${TOWN_ID}
       AND source_type = 'event'
       AND published_at IS NOT NULL
       AND occurs_at >= ${start.toISOString()} AND occurs_at < ${end.toISOString()}
       AND slug != ALL(${hidden}::text[]) -- FROZEN_FILTER
  `) as { slug: string; superseded_by_slug: string | null; occurs_at: string }[];
  return rows.filter(isCountedOccurrence).map((r) => r.occurs_at);
}

/** Every incident of a type that can be a closure (lib/traffic.ts trafficKind decides) last seen at or after `since`, unfiltered by
 *  zone: the caller classifies with classifyTrafficIncident() like /traffic/. */
export async function getTrafficClosureCandidatesSeenSince(since: Date): Promise<TrafficIncident[]> {
  return (await sql`
    SELECT incident_type, title, description, road, severity, lat, lon, starts_at, ends_at, last_seen_at, created_at
      FROM traffic_incidents
     WHERE town_id = ${TOWN_ID}
       AND incident_type IN ('lane_closure', 'chp_incident')
       AND last_seen_at >= ${since.toISOString()}
     ORDER BY created_at
  `) as TrafficIncident[];
}

/** meeting_date and raw_data (lib/meetings-view.ts isCancelled) of every meeting in [start, end) (lib/month-gate.mjs
 *  monthQueryWindow; the caller keeps the local month). */
export async function getMeetingDatesBetween(start: Date, end: Date): Promise<{ meeting_date: string; raw_data: Record<string, any> | null }[]> {
  return (await sql`
    SELECT meeting_date, raw_data FROM meetings
     WHERE town_id = ${TOWN_ID}
       AND meeting_date >= ${start.toISOString()} AND meeting_date < ${end.toISOString()}
  `) as { meeting_date: string; raw_data: Record<string, any> | null }[];
}

/** Each events source that has published event stories (stories.slug = 'event-' || events.id) and its first row: when it started
 *  feeding the events count (lib/town-numbers.ts sourcesConstant). Only dated stories, the ones the weekly count can include: the five
 *  undated alert stories in Brookings (county_alert, nws_alert, e.g. event-1 "Brookings: Heat Advisory") never count. */
export async function getEventSourceStarts(): Promise<{ source: string; first: string }[]> {
  return (await sql`
    SELECT e.source, MIN(e.created_at) AS first
      FROM events e
      JOIN stories s ON s.town_id = e.town_id AND s.slug = 'event-' || e.id
     WHERE e.town_id = ${TOWN_ID}
       AND s.source_type = 'event'
       AND s.published_at IS NOT NULL
       AND s.occurs_at IS NOT NULL
     GROUP BY e.source
  `) as { source: string; first: string }[];
}

/** tm_events T2 (source "db", lib/ticketmaster-store.ts): every run and every stored Ticketmaster event for this town's query_key.
 *  Read only: the ingest (scrapers/tm_ingest.py) is the only writer. The events come TM_PAGE at a time, by tm_id: Neon's HTTP answer
 *  is at most 64 MB, and Chicago's 7,449 rows were 75 MB on 31 Dec 2026 (3,619 of them the Balloon Museum's entry times). */
const TM_PAGE = 2000;
export async function getTicketmasterStore(queryKey: string): Promise<{ runs: TmRunRow[]; events: TmEventRow[] }> {
  const runs = (await sql`
    SELECT id, started_at, covered_until, outcome, capped_windows FROM tm_fetch_runs
     WHERE town_id = ${TOWN_ID} AND query_key = ${queryKey}
     ORDER BY started_at DESC
  `) as TmRunRow[];
  const events = await readAllPages(TM_PAGE, async (after) => (await sql`
    SELECT tm_id, start_at, raw, last_seen_run_id FROM tm_events
     WHERE town_id = ${TOWN_ID} AND query_key = ${queryKey} AND tm_id COLLATE "C" > ${after}
     ORDER BY tm_id COLLATE "C" LIMIT ${TM_PAGE}
  `) as TmEventRow[]);
  return { runs, events };
}


/* ------------------------------------------------- City Data Portal listings */

let portalCache: Promise<Story[]> | null = null;

/** The town's City Data Portal event records (Park District, CPL) as list items, one per occurrence from 12 h ago to
 *  PORTAL_HORIZON_DAYS ahead (lib/portal-events.ts; owner 19 Dec 2026). Never stories, never an /s/ page. [] in a town without a
 *  running portal source. Fetched once per build. */
export function getPortalEventStories(): Promise<Story[]> {
  portalCache ??= loadPortalEventStories();
  return portalCache;
}

async function loadPortalEventStories(): Promise<Story[]> {
  const sources = runningPortalSourceNames(TOWN_ID);
  if (sources.length === 0) return [];
  const names = sources.map((s) => s.name);
  const cpl = sources.find((s) => s.kind === 'cpl_portal_events')?.name ?? null;
  const now = buildNow();
  const from = new Date(now.getTime() - 12 * 3_600_000);
  const until = new Date(now.getTime() + PORTAL_HORIZON_DAYS * 86_400_000);
  const cpd = sources.find((s) => s.kind === 'cpd_portal_events')?.name ?? null;
  const read = (await sql`
    SELECT id, source, title, starts_at, ends_at, venue, url, raw_data
      FROM events
     WHERE town_id = ${TOWN_ID} AND source = ANY(${names})
       AND starts_at < ${until.toISOString()}::timestamptz
       AND COALESCE((raw_data->'date_range'->>'last')::date + 1, ends_at, starts_at) >= ${from.toISOString()}::timestamptz
  `) as PortalEventRecord[];
  const records = cpd ? eventsAtRegister(read, await getParkRegister(), cpd) : read;
  // Every CPL branch (a branch with no closure day has an empty set): the match also names the branch on its feed items, so the
  // branch's own page can list them (owner 19 Dec 2026, batch 2 prep). Closure drops are unchanged (an empty set drops nothing).
  const closures = cpl ? (await sql`
    SELECT p.name, p.lat, p.lon,
           coalesce(array_agg(to_char(e.date, 'YYYY-MM-DD')) FILTER (WHERE e.date IS NOT NULL), '{}') AS dates
      FROM places p LEFT JOIN place_hours_exceptions e
        ON e.place_id = p.id AND e.opens IS NULL AND e.date >= ${from.toISOString()}::date
     WHERE p.town_id = ${TOWN_ID} AND p.verification_method = 'cpl_portal'
     GROUP BY p.name, p.lat, p.lon
  `) as { name: string; lat: number | null; lon: number | null; dates: string[] }[] : [];
  const branches: BranchClosures[] = closures.map((b) => ({
    name: b.name, lat: b.lat == null ? null : Number(b.lat), lon: b.lon == null ? null : Number(b.lon), dates: new Set(b.dates),
  }));
  const { stories, closedDropped, closedRecords } = portalStories(records, branches, { tz: siteConfig.timezone, from, cplSource: cpl, earlyClose: LIBRARY_EARLY_CLOSE[TOWN_ID] });
  const listed = stories.filter((s) => Date.parse(s.occurs_at!) < until.getTime());
  console.log(`[portal] ${TOWN_ID}: ${records.length} records -> ${listed.length} listings (${PORTAL_HORIZON_DAYS} d); `
    + `${closedDropped} CPL occurrences of ${closedRecords} records dropped on branch closure days or after an early closing`);
  return listed;
}
