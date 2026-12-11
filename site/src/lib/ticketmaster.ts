/** What's On -- Ticketmaster Discovery API adapter. Built Phase 3 as fetch +
 *  normalization only, deliberately NOT wired into buildEventFeed() or any
 *  page (see TicketmasterFeedItem's own comment for why that stayed true
 *  through Phase 4 too). Phase 5 (site/src/pages/whats-on/) is the first
 *  real caller -- gated behind SiteConfig.hasWhatsOn and
 *  siteConfig.ticketmaster.enabled, both true for all three towns as of
 *  Phase 7 and its venue-curation follow-up.
 */
import { appendFileSync } from 'node:fs';
import { formatPriceRange } from './text-hygiene';
import { displayTitle } from './evening-names';

const DISCOVERY_API_BASE = 'https://app.ticketmaster.com/discovery/v2/events.json';

/** Discovery API's default quota for a Public API key is 2 requests/sec and 5000 calls/day (developer.ticketmaster.com/support/faq/, checked
 *  2026-11-08; an older version of this comment named a higher per-second figure that no longer applies). A single town fetch realistically needs 1-2 pages (size=200 per
 *  page), but every request goes through discoveryFetch() below: one shared limiter spaces ALL requests of the process at most
 *  MAX_REQUESTS_PER_SECOND apart (also when two towns' fetches run concurrently), the page count is hard-capped, and a daily counter stops
 *  fetching at DAILY_CALL_LIMIT so a runaway build can't use up the key for every other build that day. */
const PAGE_SIZE = 200;
const MAX_PAGES = 5;
export const MAX_REQUESTS_PER_SECOND = 1.8; // owner 2026-11-08, under the 2/sec quota
export const DAILY_CALL_LIMIT = 4500; // owner 2026-11-08, under the 5000/day quota
const PACING_DELAY_MS = Math.ceil(1000 / MAX_REQUESTS_PER_SECOND); // 556 ms
/** The Discovery API's deep-paging limit (size x page < 1000), which PAGE_SIZE x MAX_PAGES reaches exactly. A query that returns this many
 *  raw events was cut off: with sort=date,asc the missing events are the furthest ahead (multi-authority A0, 2026-12-11: Broomfield 20/25 mi
 *  and Glasgow 15 mi at 1000). */
export const DEEP_PAGING_CAP = PAGE_SIZE * MAX_PAGES;

/** One query's reach (multi-authority A1): raw events received, the API's own total for the query (page.totalElements of the first page;
 *  null when no page arrived), the last start date among the raw events, and whether the query hit the cap. */
export interface TicketmasterHorizon { query: string; raw: number; total: number | null; lastStart: string | null; capped: boolean }

export function ticketmasterHorizon(query: string, raw: RawTicketmasterEvent[], total: number | null): TicketmasterHorizon {
  let lastStart: string | null = null;
  for (const e of raw) {
    const d = e.dates?.start?.localDate ?? e.dates?.start?.dateTime?.slice(0, 10) ?? null;
    if (d && (!lastStart || d > lastStart)) lastStart = d;
  }
  return { query, raw: raw.length, total, lastStart, capped: raw.length >= DEEP_PAGING_CAP };
}

/** The build log line, and (when TM_HORIZON_FILE is set: scripts/build_verify.sh sets it) one JSON line in that file for
 *  scripts/verify_ticketmaster_horizon.mjs. The file is outside dist/, never deployed. */
function reportHorizon(h: TicketmasterHorizon): void {
  console.log(`[ticketmaster] horizon for ${h.query}: ${h.raw} raw of ${h.total ?? 'unknown'} at the API, last start ${h.lastStart ?? 'none'}, capped=${h.capped ? 'yes' : 'no'}`);
  const file = process.env.TM_HORIZON_FILE;
  if (!file) return;
  try {
    appendFileSync(file, JSON.stringify(h) + '\n');
  } catch (err) {
    console.warn(`::warning::[ticketmaster] could not write the horizon line to TM_HORIZON_FILE: ${err instanceof Error ? err.message : String(err)}`);
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Thrown by discoveryFetch() instead of making a request once the daily limit is reached. */
class TicketmasterQuotaStop extends Error {}

// Limiter and counter state, module-level like _eventsCache: one `astro build` is one process. The API's own `Rate-Limit` /
// `Rate-Limit-Available` response headers (verified live 2026-11-08: 5000 / 4687) count every call made with the key today, by every build and
// town, so that is the number the daily limit is judged against; processCalls is the backstop when the headers are missing.
let paceMs = PACING_DELAY_MS;
let nextSlotAt = 0;
let processCalls = 0;
let accountCallsToday: number | null = null;

function quotaBlock(): string | null {
  if (processCalls >= DAILY_CALL_LIMIT) return `${processCalls} calls made by this build`;
  if (accountCallsToday !== null && accountCallsToday >= DAILY_CALL_LIMIT) return `${accountCallsToday} calls used today according to the API's Rate-Limit headers`;
  return null;
}

function noteQuota(res: Response): void {
  const header = (name: string) => {
    const raw = res.headers?.get?.(name);
    return raw == null || raw === '' ? NaN : Number(raw);
  };
  const limit = header('rate-limit');
  const available = header('rate-limit-available');
  if (Number.isFinite(limit) && Number.isFinite(available)) accountCallsToday = limit - available;
}

/** The only place this module calls the Discovery API: refuses past the daily limit, otherwise waits for its slot (slots are reserved
 *  synchronously, so concurrent callers queue instead of bursting) and counts the call. */
async function discoveryFetch(url: string): Promise<Response> {
  const blocked = quotaBlock();
  if (blocked) throw new TicketmasterQuotaStop(blocked);
  const now = Date.now();
  const slot = Math.max(now, nextSlotAt);
  nextSlotAt = slot + paceMs;
  if (slot > now) await sleep(slot - now);
  processCalls++;
  const res = await fetch(url);
  noteQuota(res);
  return res;
}

/** Test-only -- resets the limiter and the counters; `paceMs` 0 keeps the tests fast. */
export function _resetTicketmasterLimiterForTests(o: { paceMs?: number; processCalls?: number; accountCallsToday?: number | null } = {}): void {
  paceMs = o.paceMs ?? PACING_DELAY_MS;
  nextSlotAt = 0;
  processCalls = o.processCalls ?? 0;
  accountCallsToday = o.accountCallsToday ?? null;
}

/** Minimal shape of what this adapter reads from a Discovery API event --
 *  not the full response schema, just the fields normalizeTicketmasterEvent()
 *  uses. Fields are optional/nullable throughout because Discovery API omits
 *  rather than nulls a missing field (e.g. an event with no known venue, or
 *  no image, simply has no `_embedded.venues` / `images` key at all). */
export interface RawTicketmasterEvent {
  id: string;
  name: string;
  url?: string;
  images?: { url: string; width: number; height: number; ratio?: string; fallback?: boolean }[];
  dates?: { start?: { dateTime?: string; localDate?: string; localTime?: string } };
  priceRanges?: { min?: number; max?: number; currency?: string }[];
  /** When the public sale opens (`sales.public.startDateTime`, UTC ISO): the Offer's validFrom (owner 2026-11-26). */
  sales?: { public?: { startDateTime?: string; startTBD?: boolean } };
  /** The promoter Discovery names for the event: the Event's organizer when present (owner 2026-11-26). */
  promoter?: { id?: string; name?: string };
  _embedded?: {
    venues?: {
      /** Discovery API's own stable venue identifier -- preferred over
       *  `name` for tier matching (see lib/venue-tiers.ts's venueTierFor())
       *  since a display name can drift (sponsorship renames are common for
       *  arenas) while this id doesn't. */
      id?: string;
      name?: string;
      address?: { line1?: string };
      city?: { name?: string };
      state?: { stateCode?: string };
      country?: { countryCode?: string };
      postalCode?: string;
      location?: { latitude?: string; longitude?: string };
      /** Discovery API computes this itself, in whatever `unit` the search
       *  request asked for (this adapter always requests `unit=miles`, see
       *  fetchTicketmasterEvents()) -- confirmed live: 3.57 for Dana J.
       *  Dykhouse Stadium (Brookings) and 50.06 for Washington Pavilion of
       *  Arts & Science (Sioux Falls) against a 75-mile Brookings-centered
       *  search. Using the API's own number instead of computing haversine
       *  distance here avoids a whole separate distance-math implementation
       *  (and its own bug surface) for a value the API already hands over. */
      distance?: number;
    }[];
    /** The production/tour this event belongs to (e.g. "Disney On Ice
     *  presents Find Your Hero") -- Discovery API's own stable grouping key
     *  for "same real production, different date," used by
     *  lib/whats-on.ts's collapseMarqueeRuns() to fold multiple tour stops
     *  into one Marquee card. An event can list more than one attraction
     *  (a specific production plus a broader franchise entry) -- only the
     *  first/primary one is used, matching how classifications[0] is
     *  already treated as authoritative elsewhere in this file. */
    attractions?: { id?: string; name?: string }[];
  };
  classifications?: {
    primary?: boolean;
    segment?: { name?: string };
    genre?: { name?: string };
    /** Discovery API's own signal for a non-event listing (a parking pass,
     *  a seating upsell, ...) riding along in the events endpoint --
     *  confirmed live: every one of 3 real "Premium Perch Add-On" listings
     *  (upsell add-ons for Denny Sanford PREMIER Center shows) carried
     *  `type.name === 'Upsell'`, while every one of the other 37 real
     *  events in the same feed had this either absent or 'Undefined'. See
     *  isNonEventListing() below. */
    type?: { name?: string };
  }[];
}

interface DiscoveryApiResponse {
  _embedded?: { events?: RawTicketmasterEvent[] };
  page?: { totalPages?: number; number?: number; totalElements?: number };
}

/** What's On Phase 3's own FeedItem-shaped envelope for a normalized
 *  Ticketmaster event -- deliberately NOT unioned into events.ts's exported
 *  `FeedItem` type this phase (see this file's module comment for why:
 *  doing so would force every one of Phase 1's six real consumer files to
 *  grow a third type-narrowing branch purely to satisfy the compiler, for a
 *  source that never actually flows through them while `enabled: false`).
 *  Structurally matches FeedItem's `{ sourceKind, occurs_at, <payload> }`
 *  shape on purpose, so wiring it into the real union later (Phase 7) is a
 *  mechanical, low-risk change, not a redesign. */
export interface TicketmasterFeedItem {
  sourceKind: 'ticketmaster';
  occurs_at: string | null;
  ticketmasterEvent: TicketmasterEvent;
}

/** Fields that don't fit story/arts' existing shape stay here rather than
 *  being forced into one of those -- ticketUrl and price are genuinely
 *  Ticketmaster-specific (an SDSU arts_culture event has neither a
 *  paid-ticket link nor a price range in this codebase's data model).
 *  imageUrl/imageWidth/imageHeight are wired into lib/images.ts's
 *  resolveImage() as of Phase 4, as a new top tier above article/venue/
 *  category -- width/height are captured (not just the URL) so that tier
 *  can return an accurate ImageRef the same way every other tier does,
 *  rather than guessing a fixed size for images whose real aspect ratio
 *  varies per event (confirmed live: real captured widths range from 640
 *  to 2048px depending on which renditions Discovery API has for a given
 *  event).
 *
 *  venueLatitude/venueLongitude/venueAddress/venueCity/venueStateCode/
 *  venuePostalCode (What's On Phase 5): real venue geo/address data,
 *  captured for two things Phase 5 needs that Phase 3/4 didn't --
 *  lib/geo.ts's distance-from-Brookings label (the anti-doorway-pattern
 *  transparency requirement) and a real schema.org PostalAddress/
 *  GeoCoordinates on the detail page, matching the same quality bar
 *  lib/event-jsonld.ts already holds local venues to. Null when Discovery
 *  API's own `_embedded.venues` is absent for an event (confirmed this
 *  does happen live) -- never guessed.
 *
 *  priceMin/priceMax/priceCurrency (raw numbers, What's On Phase 5): kept
 *  alongside priceRangeText (the pre-formatted display string) rather than
 *  parsed back out of it, so Event JSON-LD's `offers` can use real numeric
 *  values instead of re-parsing display text.
 *
 *  attractionId (What's On Phase 5 follow-up, "Tour-Run Collapsing"): the
 *  production/tour this event belongs to, used by lib/whats-on.ts's
 *  collapseMarqueeRuns() to fold multiple real tour stops (confirmed live:
 *  6 separate Disney On Ice dates, all sharing one attraction id) into one
 *  Marquee card rather than letting them crowd out other distinct acts. */
export interface TicketmasterEvent {
  id: string;
  title: string;
  attractionId: string | null;
  venueId: string | null;
  venueName: string | null;
  venueLatitude: number | null;
  venueLongitude: number | null;
  venueAddress: string | null;
  venueCity: string | null;
  venueStateCode: string | null;
  /** ISO country of the venue ("US", "GB"); optional so the JSON-LD builder
   *  falls back to "US" for any caller that predates it. */
  venueCountryCode?: string | null;
  venuePostalCode: string | null;
  /** Miles from the search origin (this town's own coordinates) -- see the
   *  raw venue type's own comment on `distance` above. Null when Discovery
   *  API's own venue data is absent, same as every other venue field. */
  venueDistanceMiles: number | null;
  ticketUrl: string;
  imageUrl: string | null;
  imageWidth: number | null;
  imageHeight: number | null;
  priceRangeText: string | null;
  priceMin: number | null;
  priceMax: number | null;
  priceCurrency: string | null;
  /** Discovery API's own primary classification ("Music", "Arts & Theatre", ...), for the evening layer's groups. Optional: older fixtures lack it. */
  segment?: string | null;
  genre?: string | null;
  /** Every attraction Discovery lists for the event, in its order (`_embedded.attractions[].name`). The Event JSON-LD's performer
   *  for music and comedy (lib/ticketmaster-jsonld.ts); optional so older fixtures without it read as none. */
  attractionNames?: string[];
  /** The venue's own calendar date and clock (`dates.start.localDate` "2026-11-20" / `localTime` "20:00:00"), exactly as Ticketmaster
   *  lists them: the day and time a row shows (lib/event-row.ts), never re-derived from the UTC dateTime (owner 2026-11-20: an evening
   *  show must never move to the next date). null when the listing has none (time TBA). Optional: older fixtures lack them. */
  localDate?: string | null;
  localTime?: string | null;
  /** Discovery's public on-sale start (UTC ISO); null when the listing has none or says TBD. Optional: older fixtures lack it. */
  onSaleFrom?: string | null;
  /** Discovery's promoter name; null when none. Optional: older fixtures lack it. */
  promoterName?: string | null;
}

function parseCoordinate(value: string | undefined): number | null {
  if (!value) return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

/** Below this, a venue reads as "in town," not a real distance away --
 *  see this function's own doc comment for why a small threshold matters
 *  here specifically. */
export const IN_TOWN_THRESHOLD_MILES = 5;

/**
 * What's On Phase 5's anti-doorway-pattern transparency label -- the
 * original feature intent was "regional radius with drive-time always
 * shown so it isn't a hidden doorway pattern," i.e. never let a reader
 * discover only after clicking that "a local event" is actually 50 miles
 * away. Distance, not drive time (see the Phase 5 handoff's own
 * recommendation: straight-line/API-computed distance is free and honestly
 * labeled as distance; a routing API for real drive-time is a real
 * recurring cost not worth paying before this page's value is proven --
 * a one-line swap later if it ever is).
 *
 * Below IN_TOWN_THRESHOLD_MILES, returns "In <cityName>" rather than a
 * number -- "~1 mile away" (or worse, "~0 miles away" for a venue Discovery
 * API places almost exactly at the search origin) reads as a bug, not a
 * courtesy, for a venue that's genuinely in the town itself. `null` venue
 * distance (Discovery API had no venue data at all) returns null -- no
 * label, never a fabricated "nearby."
 */
export function distanceLabel(miles: number | null, cityName: string): string | null {
  if (miles == null) return null;
  if (miles < IN_TOWN_THRESHOLD_MILES) return `In ${cityName}`;
  return `~${Math.round(miles)} miles away`;
}

/** Highest-resolution image Discovery API offers -- widest `width`, not
 *  just the first entry (the array's own order isn't documented as
 *  size-sorted). Returns null (not a placeholder) when the event has no
 *  `images` array at all, same "never guess" convention this codebase
 *  already uses for image_alt/image_path elsewhere. Returns the real
 *  width/height alongside the URL, not just the URL -- resolveImage()
 *  needs an accurate size, the same way every other tier already provides
 *  one, rather than a guessed fixed size. */
function bestImage(images: RawTicketmasterEvent['images']): { url: string; width: number; height: number } | null {
  // Ticketmaster marks its generic placeholder pictures `fallback: true` (45 of 200 events near Broomfield carried only those);
  // a placeholder is not a picture of the show, so it is never used (owner 2026-10-29).
  const real = (images ?? []).filter((img) => img.fallback !== true);
  if (real.length === 0) return null;
  return real.reduce((best, img) => (img.width > best.width ? img : best), real[0]);
}

/** Athletics/Sports filter -- What's On is meant to surface entertainment
 *  content, not sports; Brookings' Athletics inventory (SDSU football,
 *  volleyball) is already covered by a completely separate, pre-existing
 *  pipeline (gojacks.com's own schedule scrape, feeding /university and
 *  /jackrabbits). Confirmed live 2026-09-07: EVERY one of 14 real Discovery
 *  API results for Brookings, SD -- all 13 SDSU games AND the one
 *  non-SDSU commercial event ("MaskedMania Wrestling") -- carried
 *  `segment.name === 'Sports'`, so this filter is broad by Ticketmaster's
 *  own taxonomy, not an SDSU-specific keyword match.
 *
 *  Checks the classification marked `primary: true` (Discovery API can list
 *  more than one; only the primary one is authoritative) -- falls back to
 *  the first entry if none is explicitly marked primary, since the API
 *  schema doesn't structurally guarantee one exists even though every
 *  captured real event had exactly one. An event with no classifications at
 *  all is kept (never excluded on missing data, same "uncertain means
 *  don't guess" rule as isFreeEvent() in lib/events.ts -- there just isn't
 *  enough signal to call it Sports). */
export function isSportsEvent(raw: RawTicketmasterEvent): boolean {
  const classification = raw.classifications?.find((c) => c.primary) ?? raw.classifications?.[0];
  return classification?.segment?.name === 'Sports';
}

/** What's On Phase 5 follow-up ("Ticket-Type Filtering") -- excludes a
 *  non-event listing (a seating/parking/upsell add-on Discovery API returns
 *  alongside real events in the same endpoint) before it ever reaches the
 *  ranker. Structural signal, not a name/title match: real data confirmed
 *  Discovery API classifies these with `classifications[0].type.name ===
 *  'Upsell'` -- every one of 3 real "Premium Perch Add-On" listings
 *  (Denny Sanford PREMIER Center) carried this, and none of the other 37
 *  real events in the same live feed did (they were 'Undefined' or had no
 *  `type` at all). No other non-event listing shape (parking passes,
 *  meet-and-greets, shuttle passes) was found in that same live check --
 *  if one appears later with a different signal, it needs its own check,
 *  not a broadened version of this one. Same "primary classification,
 *  fallback to first entry" precedence as isSportsEvent() above -- an
 *  event with no classifications at all is kept, never excluded on missing
 *  data. */
export function isNonEventListing(raw: RawTicketmasterEvent): boolean {
  const classification = raw.classifications?.find((c) => c.primary) ?? raw.classifications?.[0];
  return classification?.type?.name === 'Upsell' || isUpgradeProductTitle(raw.name) || isVenueTourTitle(raw.name)
    || isPlaceholderTitle(raw.name) || Object.hasOwn(EXCLUDED_TICKETMASTER_IDS, raw.id);
}

/** Ticketmaster listings the owner excluded by id, with the reason. Applied here at the fetch layer, so every page that shows
 *  Ticketmaster rows (/whats-on/, /this-weekend/, /new-year/, /christmas/ ...) drops them; no page keeps its own copy (owner
 *  2026-12-11: moved here from the /christmas/ excludes). */
export const EXCLUDED_TICKETMASTER_IDS: Record<string, string> = {
  LvZ18QmN5TaNuM3aFzl_h: "King Tut's New Years Revolution - Golden Ticket: a festival pass, not an event (owner 2026-11-15, everywhere 2026-12-11)",
};

/** A placeholder listing titled exactly "Test" (OVO Hydro, 31 Dec 2026, ticketmaster.co.uk event 360064448B94348A, seen on /whats-on/
 *  and /new-year/ 2026-12-10). Whole title only, case-insensitive after trim: "Test Match" is a real event and stays (owner 2026-12-11). */
export function isPlaceholderTitle(title: string | null | undefined): boolean {
  return !!title && title.trim().toLowerCase() === 'test';
}

/** Guided building tours listed as if they were shows ("KSE Venue Ball Arena Tours" at Ball Arena, seen live 2026-10-29): a venue word
 *  followed by "Tours" (plural) at the end of the title. An artist's "The Eras Tour" has neither the venue word nor the plural. */
const VENUE_TOUR = /\b(?:venue|arena|stadium|theat(?:re|er)|backstage|behind[- ]the[- ]scenes|facility|building)\s+tours\s*$/i;
export function isVenueTourTitle(title: string | null | undefined): boolean {
  return !!title && VENUE_TOUR.test(title.trim());
}

/** Seating/hospitality upgrades Ticketmaster lists as if they were shows: "Club Level Seating: Hilary Duff", "VIP Package: ...",
 *  "Parking: ...". Seen live 2026-10-23 on /whats-on/ (owner: filter them). Deliberately narrow: the product word must START the title
 *  and be followed by a colon or dash, so a real show whose name merely contains one of these words stays. The structural
 *  classification check above stays the primary signal; this catches the products Ticketmaster files as ordinary events. */
const UPGRADE_PRODUCT = /^(venue premium|club level seating|club seats?|premium seating|vip(?:\s+(?:package|experience|ticket|upgrade|lounge))?|suites?|loge boxes?|hospitality(?:\s+package)?|parking(?:\s+pass)?|fast\s*lane|early entry|meet\s*(?:&|and)\s*greet(?:\s+package)?|pre-?show(?:\s+party)?|lounge access)\s*[:\-–—]/i;
/** Suffix form: "N-Dubz Official Vip Ticket Experiences" (OVO Hydro, seen live 2026-10-28) is a hospitality product, not a show. */
const UPGRADE_SUFFIX = /\b(?:official\s+)?vip\s+(?:ticket\s+)?experiences?\s*$/i;
export function isUpgradeProductTitle(title: string | null | undefined): boolean {
  return !!title && (UPGRADE_PRODUCT.test(title.trim()) || UPGRADE_SUFFIX.test(title.trim()));
}

/** Ticketmaster's own data sometimes carries "?" where a character was lost on their side ("Tim Burton???s The Nightmare Before
 *  Christmas", "D??a de Muertos Festival"; seen live 2026-10-29, Q3 on /tonight). Only the one known pattern is repaired (a lost
 *  apostrophe inside a contraction); every other character is left exactly as the source has it (owner 2026-10-29: never remove
 *  characters). Also collapses the CR/LF the feed puts inside titles. */
export function cleanTicketmasterTitle(name: string): string {
  return name.replace(/\s+/g, ' ').trim().replace(/(\w)\?{2,}(s|t|re|ve|ll|d|m)\b/gi, '$1\u2019$2');
}

/** Pure -- unit-tested directly against captured fixture responses (see
 *  ticketmaster.test.ts), no network. `dates.start.dateTime` is Discovery
 *  API's own UTC instant when present; a small number of listings only
 *  carry `localDate`/`localTime` (no timezone conversion available from the
 *  API response itself for those) -- occurs_at is null rather than guessed
 *  in that case, same "never fabricate a time" rule dayIndex()/localHour()
 *  already enforce in lib/events.ts. */
export function normalizeTicketmasterEvent(raw: RawTicketmasterEvent): TicketmasterFeedItem {
  const image = bestImage(raw.images);
  const venue = raw._embedded?.venues?.[0];
  const priceRange = raw.priceRanges?.[0];
  const primary = raw.classifications?.find((c) => c.primary) ?? raw.classifications?.[0];
  const event: TicketmasterEvent = {
    id: raw.id,
    title: displayTitle(cleanTicketmasterTitle(raw.name)),
    attractionId: raw._embedded?.attractions?.[0]?.id ?? null,
    venueId: venue?.id ?? null,
    venueName: venue?.name ?? null,
    venueLatitude: parseCoordinate(venue?.location?.latitude),
    venueLongitude: parseCoordinate(venue?.location?.longitude),
    venueAddress: venue?.address?.line1 ?? null,
    venueCity: venue?.city?.name ?? null,
    venueStateCode: venue?.state?.stateCode ?? null,
    venueCountryCode: venue?.country?.countryCode ?? null,
    venuePostalCode: venue?.postalCode ?? null,
    venueDistanceMiles: venue?.distance ?? null,
    ticketUrl: raw.url ?? '',
    imageUrl: image?.url ?? null,
    imageWidth: image?.width ?? null,
    imageHeight: image?.height ?? null,
    priceRangeText: formatPriceRange(priceRange?.min, priceRange?.max, priceRange?.currency),
    priceMin: priceRange?.min ?? null,
    priceMax: priceRange?.max ?? null,
    priceCurrency: priceRange?.currency ?? null,
    segment: primary?.segment?.name ?? null,
    genre: primary?.genre?.name ?? null,
    attractionNames: (raw._embedded?.attractions ?? []).flatMap((a) => (a.name?.trim() ? [cleanTicketmasterTitle(a.name)] : [])),
    localDate: raw.dates?.start?.localDate ?? null,
    localTime: raw.dates?.start?.localTime ?? null,
    onSaleFrom: raw.sales?.public?.startTBD ? null : raw.sales?.public?.startDateTime ?? null,
    promoterName: raw.promoter?.name?.trim() || null,
  };
  return {
    sourceKind: 'ticketmaster',
    occurs_at: raw.dates?.start?.dateTime ?? null,
    ticketmasterEvent: event,
  };
}

/**
 * Fetches every non-Sports, real-event listing Discovery API lists within
 * `radiusMiles` of (`latitude`, `longitude`), normalized -- see
 * isSportsEvent() and isNonEventListing() above for why both are excluded
 * here, at the fetch layer, rather than left for a caller (or the ranker)
 * to filter.
 *
 * Geographic search (`latlong`/`radius`/`unit`), NOT a `city`/`stateCode`
 * exact-tag match -- a real scoping bug in the original Phase 3 version,
 * caught before Phase 5: a city-tag query structurally excludes everything
 * outside a town's own city boundary, including a real nearby market like
 * Sioux Falls (~53mi from Brookings) regardless of what's actually playing
 * there. The original What's On spec's own intent was a regional radius,
 * not a city-limits match.
 *
 * Never throws -- every failure mode (missing/invalid key, rate limit, 5xx,
 * network error) logs and resolves to `[]`, per this phase's own
 * requirement that a build must succeed identically whether or not the key
 * is valid. Every outcome -- not just failures -- gets exactly one clearly
 * worded, distinct log line (see the end of this function and each
 * `::warning::` below): a 2026-09-08 production incident (What's On empty
 * on every town, cause chased through four wrong theories in one session)
 * happened specifically because only SOME outcomes were visible and the
 * rest looked identical to "no events in the area" -- first a missing key,
 * then (after that was fixed) a plain, non-`::warning::` line for anything
 * that wasn't 401/403, meaning a 429 rate-limit response was AS silent as
 * the original missing-key bug had been. `::warning::` is a GitHub Actions
 * workflow command -- Actions scans every step's stdout/stderr for that
 * literal pattern, not just lines a workflow's own `run:` script echoes, so
 * it surfaces as a real annotation in the Actions UI summary rather than a
 * line buried in a multi-thousand-line build log (same mechanism this
 * repo's own workflow YAML already uses for `::error::`). Every non-success
 * outcome below uses it now, not just auth errors. Not gated on an
 * `enabled` flag itself -- callers (the dump script, tests, and
 * getTicketmasterEventsForTown() below) decide whether to call this at
 * all; this function's own job is just "fetch safely or fail quietly," not
 * policy.
 */
export async function fetchTicketmasterEvents(
  latitude: number,
  longitude: number,
  radiusMiles: number,
  opts: { includeSports?: boolean } = {},
): Promise<TicketmasterFeedItem[]> {
  const geoLabel = `${latitude},${longitude} (${radiusMiles}mi)`;
  const apiKey = import.meta.env.TICKETMASTER_API_KEY;
  if (!apiKey) {
    console.warn(`::warning::[ticketmaster] TICKETMASTER_API_KEY not set for ${geoLabel} -- skipping fetch, returning no events. If this town is supposed to have Ticketmaster data, check this workflow's own Build step env block for this key.`);
    return [];
  }

  const results: RawTicketmasterEvent[] = [];
  let totalAtApi: number | null = null;
  try {
    for (let page = 0; page < MAX_PAGES; page++) {
      const url = new URL(DISCOVERY_API_BASE);
      url.searchParams.set('apikey', apiKey);
      url.searchParams.set('latlong', `${latitude},${longitude}`);
      url.searchParams.set('radius', String(radiusMiles));
      url.searchParams.set('unit', 'miles');
      url.searchParams.set('size', String(PAGE_SIZE));
      url.searchParams.set('page', String(page));
      // Soonest first (owner 2026-10-29): without a sort the API returns "relevance" order and the MAX_PAGES x PAGE_SIZE cap cut off
      // near-term shows (Glasgow: 159 events in the next 14 days at the API, ~85 reached the site, 1483 in all).
      url.searchParams.set('sort', 'date,asc');

      let res = await discoveryFetch(url.toString());

      // One retry, 429 (rate limit) only -- see this function's own module
      // comment on the 2026-09-08 incident: three independent call sites
      // per build (getTicketmasterEventsForTown() below now memoizes
      // against that, but a transient collision with ANOTHER town's
      // overlapping build, or a future new call site, is still possible)
      // can burst past Discovery API's 2 req/sec ceiling. A single retry
      // after a real pause is enough to ride out a momentary collision
      // without turning a genuine outage into a long hang -- never looped
      // or exponential, on purpose.
      if (res.status === 429) {
        console.warn(`::warning::[ticketmaster] Discovery API rate-limited (HTTP 429) for ${geoLabel}, page ${page} -- retrying once after a pause.`);
        await sleep(PACING_DELAY_MS * 4);
        res = await discoveryFetch(url.toString());
      }

      if (!res.ok) {
        // A real try/catch, not `.catch()` chained onto the call -- if
        // `res.text` isn't a function at all (a non-standard Response-like
        // object), calling it throws SYNCHRONOUSLY, before there's a
        // promise for `.catch()` to attach to, and that would otherwise
        // propagate out to the outer try/catch and get misreported as a
        // network error instead of the real HTTP status.
        let bodySnippet = '';
        try {
          bodySnippet = (await res.text()).slice(0, 300);
        } catch {
          // no readable body -- omit it, don't fail the whole outcome
          // report over a body-reading problem.
        }
        if (res.status === 401 || res.status === 403) {
          // 401/403 specifically means the key WAS sent but Discovery API
          // rejected it (wrong, revoked, or rotated) -- a different and,
          // before this, equally silent failure mode from a key that never
          // arrived at all.
          console.warn(`::warning::[ticketmaster] Discovery API auth error (HTTP ${res.status}) for ${geoLabel} -- the key was sent but rejected. Check that TICKETMASTER_API_KEY is set correctly and hasn't been revoked or rotated. ${bodySnippet}`);
        } else if (res.status === 429) {
          console.warn(`::warning::[ticketmaster] Discovery API still rate-limited (HTTP 429) for ${geoLabel} after one retry -- stopping, returning what was fetched so far (${results.length} event(s) from earlier pages). ${bodySnippet}`);
        } else {
          console.warn(`::warning::[ticketmaster] Discovery API returned HTTP ${res.status} for ${geoLabel} -- stopping, returning what was fetched so far (${results.length} event(s) from earlier pages). ${bodySnippet}`);
        }
        break;
      }

      const body = (await res.json()) as DiscoveryApiResponse;
      const events = body._embedded?.events ?? [];
      results.push(...events);
      if (page === 0 && typeof body.page?.totalElements === 'number') totalAtApi = body.page.totalElements;

      const totalPages = body.page?.totalPages ?? 1;
      if (page + 1 >= totalPages) break;
    }
  } catch (err) {
    if (!(err instanceof TicketmasterQuotaStop)) {
      console.warn(`::warning::[ticketmaster] fetch failed (network error) for ${geoLabel}: ${err instanceof Error ? err.message : String(err)} -- returning no events.`);
      reportHorizon(ticketmasterHorizon(geoLabel, [], totalAtApi));
      return [];
    }
    // The daily limit: no request was made. Like an HTTP error mid-way, keep what earlier pages already returned.
    console.warn(`::warning::[ticketmaster] daily call limit (${DAILY_CALL_LIMIT}) reached for ${geoLabel}: ${err.message} -- not calling the Discovery API, returning ${results.length} event(s) from earlier pages.`);
  }

  const normalized = results
    .filter((raw) => (opts.includeSports || !isSportsEvent(raw)) && !isNonEventListing(raw))
    .map(normalizeTicketmasterEvent);

  // The success case, always logged (not just failures) -- a plain
  // console.log, not a ::warning::, since a real quiet radius is a
  // legitimate, unremarkable outcome and shouldn't read as a problem in
  // the Actions UI. Still gives every build an explicit, unambiguous line
  // to point at either way, instead of silence standing in for "0 events
  // in the API response" (a fact worth knowing) being indistinguishable
  // from "the fetch never really happened" (a bug).
  console.log(`[ticketmaster] fetched ${normalized.length} event(s) for ${geoLabel} (${results.length} raw, before Sports/Upsell filtering)`);
  reportHorizon(ticketmasterHorizon(geoLabel, results, totalAtApi));
  return normalized;
}

/** Memoizes fetchTicketmasterEvents() by (lat,lon,radius) for the lifetime
 *  of one build process -- see fetchTicketmasterEvents()'s own module
 *  comment on the 2026-09-08 production incident. Three independent call
 *  sites (pages/whats-on/index.astro, the since-removed (SPEC Fas 13a) detail
 *  page's getStaticPaths(), lib/cityStatus.ts's resolveWhatsOn()) each called
 *  getTicketmasterEventsForTown() fresh, TRIPLING real Discovery API
 *  traffic per build with zero coordination between them -- confirmed as a
 *  real, concrete contributor to the momentary rate-limit collisions that
 *  caused pages to go empty even after the missing-key bug was fixed
 *  (Broomfield/Moreno Valley's metro-scale datasets need up to
 *  MAX_PAGES=5 paginated requests EACH, so a single build could fire up to
 *  15 requests across the three call sites with no shared pacing at all).
 *  `astro build` runs as one Node process per town per build (confirmed:
 *  this is the same reasoning astro.config.mjs's own buildLastmodMap()
 *  cache relies on), so a module-level cache safely persists across all
 *  three call sites for that one build and needs no explicit invalidation
 *  for the real caller -- it's simply discarded when the process exits.
 *  Caches the in-flight PROMISE, not just the resolved value, so two calls
 *  arriving before the first one resolves still share one real fetch
 *  rather than both starting their own. */
const _eventsCache = new Map<string, Promise<TicketmasterFeedItem[]>>();

/** Test-only -- clears the memoization cache so each test starts fresh
 *  instead of seeing a previous test's mocked result for the same
 *  coordinates. Never called from real page/build code. */
export function _resetTicketmasterCacheForTests(): void {
  _eventsCache.clear();
}

/** The actual "is this reachable from a real page" gate: checks
 *  `siteConfig.ticketmaster?.enabled` BEFORE doing anything else -- no
 *  network call, no API key read, just an immediate `[]` when disabled.
 *  This is the function pages/whats-on/index.astro and lib/cityStatus.ts's
 *  resolveWhatsOn() actually call. */
export async function getTicketmasterEventsForTown(
  siteConfig: { ticketmaster?: { enabled: boolean; latitude: number; longitude: number; radiusMiles: number } },
  opts: { includeSports?: boolean } = {},
): Promise<TicketmasterFeedItem[]> {
  // TEMPORARY diagnostic (2026-09-08, "zero Ticketmaster log lines in
  // production" investigation) -- unconditional, before any gate/logic
  // below, specifically to answer one question: is this function reached
  // at all during a real build? fetchTicketmasterEvents() already logs
  // every outcome (63eb79a), so if THIS line is also absent from the next
  // build's annotations, the problem is upstream of this file entirely
  // (a page-level hasWhatsOn gate, or the build not running this code at
  // all) -- not the enabled-check or the fetch. Remove once the real cause
  // is confirmed.
  console.log(`::notice::[ticketmaster] getTicketmasterEventsForTown() entered -- ticketmaster.enabled=${siteConfig.ticketmaster?.enabled ?? 'undefined (no ticketmaster config on this siteConfig)'}`);
  if (!siteConfig.ticketmaster?.enabled) return [];
  const { latitude, longitude, radiusMiles } = siteConfig.ticketmaster;
  const cacheKey = `${latitude},${longitude},${radiusMiles}`;
  let cached = _eventsCache.get(cacheKey);
  if (!cached) {
    // One real fetch per build, sport included; callers that do not want sport (What's On, /today) filter it out of the shared result.
    cached = fetchTicketmasterEvents(latitude, longitude, radiusMiles, { includeSports: true });
    _eventsCache.set(cacheKey, cached);
  }
  const all = await cached;
  return opts.includeSports ? all : all.filter((i) => i.ticketmasterEvent.segment !== 'Sports');
}
