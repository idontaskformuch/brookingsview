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
import { cleanTicketmasterTitle, hasAgeNote, hasLostCharacters, isFixedTitle, isFestivalExtra, isTicketProduct, movedTo, sameOrPrefix, saysFree, seatingShow, splitSoldOut, ticketBase, ticketKind, titleWords, wordSet, withEventName, withoutOwnDate } from './ticketmaster-titles';
export { cleanTicketmasterTitle };
import { cachedPostcode, normalizePostcode, type PostcodeAuthority } from './place-locality';
import { buildNow } from './build-clock.mjs';
import { DEFAULT_EVENT_MS, SOLD_OUT_LABEL, TM_PAGE_SIZE as PAGE_SIZE, TM_MAX_PAGES as MAX_PAGES, TM_MAX_REQUESTS_PER_SECOND as MAX_REQUESTS_PER_SECOND, TM_DAILY_CALL_LIMIT as DAILY_CALL_LIMIT, TM_MIN_WINDOW_MS as MIN_WINDOW_MS, TM_MAX_WINDOWS as MAX_WINDOWS, TM_RETRY_MAX as RETRY_MAX, TM_RETRY_429_BASE_MS as RETRY_429_BASE_MS, TM_RETRY_429_JITTER as RETRY_429_JITTER, TM_RETRY_AFTER_MAX_MS as RETRY_AFTER_MAX_MS, TM_VENUE_POSTCODE_MAX_RADIUS_FACTOR as VENUE_POSTCODE_MAX_RADIUS_FACTOR } from './constants';
import { DAY_MS } from './units';
import { NEW_YEAR_FACTS } from '../config/new-year/facts';
import { siteThresholds } from './thresholds.mjs';
export { MAX_REQUESTS_PER_SECOND, DAILY_CALL_LIMIT, RETRY_MAX, VENUE_POSTCODE_MAX_RADIUS_FACTOR };

const DISCOVERY_API_BASE = 'https://app.ticketmaster.com/discovery/v2/events.json';

const PACING_DELAY_MS = Math.ceil(1000 / MAX_REQUESTS_PER_SECOND); // 556 ms
/** The Discovery API's deep-paging limit (size x page < 1000), which PAGE_SIZE x MAX_PAGES reaches exactly. A query that returns this many
 *  raw events was cut off: with sort=date,asc the missing events are the furthest ahead (multi-authority A0, 2026-12-11: Broomfield 20/25 mi
 *  and Glasgow 15 mi at 1000). */
export const DEEP_PAGING_CAP = PAGE_SIZE * MAX_PAGES;
/** How far ahead a town's Discovery query reaches: site threshold ticketmaster.horizonDays (lib/thresholds.mjs; multi-authority A2 + A5c). */
export const TICKETMASTER_HORIZON_DAYS = siteThresholds().ticketmaster.horizonDays;

/** The wait before 429 retry number `attempt` (1-based): Retry-After (seconds or an HTTP date) when present and parseable, else
 *  base x 2^(attempt-1) with +-30 % jitter. `rand` is Math.random's range [0, 1). */
export function retryDelayMs(attempt: number, retryAfter: string | null | undefined, rand: number, nowMs: number, baseMs = RETRY_429_BASE_MS): number {
  if (retryAfter != null && retryAfter.trim() !== '') {
    const v = retryAfter.trim();
    const ms = /^\d+(\.\d+)?$/.test(v) ? Number(v) * 1000 : Date.parse(v) - nowMs;
    if (Number.isFinite(ms)) return Math.min(Math.max(ms, 0), RETRY_AFTER_MAX_MS);
  }
  const nominal = baseMs * 2 ** (attempt - 1);
  return Math.round(nominal * (1 + RETRY_429_JITTER * (2 * rand - 1)));
}

/** Thrown out of fetchTicketmasterEvents() (and so out of `astro build`) when a request is still rate-limited after RETRY_MAX retries. */
export class TicketmasterRateLimited extends Error {}

/** Thrown out of fetchTicketmasterEvents() (and so out of `astro build`) when a 5xx or network error outlasts RETRY_MAX retries before
 *  the query received a single event (owner 2026-12-12): the query would otherwise end with zero events because of an error. */
export class TicketmasterFetchFailed extends Error {}

/** One query's reach (multi-authority A1; windows, horizon and calls A2): unique raw events received, the API's own total (the sum of
 *  page.totalElements over the leaf windows; null when no page arrived), the last start date among the raw events, and whether the query
 *  is capped: before A2 a query at DEEP_PAGING_CAP raw events, since A2 a leaf window that still reached the cap and could not be split.
 *  `calls` = Discovery requests this query made; `buildCalls` = this build's running total; `keyCallsToday`/`keyLimit` = the key's own
 *  day count from the Rate-Limit headers (null when the API sent none). */
export interface TicketmasterHorizon {
  query: string; raw: number; total: number | null; lastStart: string | null; capped: boolean;
  windows?: number; calls?: number; buildCalls?: number; horizonDays?: number; horizonEnd?: string; complete?: boolean;
  keyCallsToday?: number | null; keyLimit?: number | null; dailyCallLimit?: number;
}

export interface HorizonWindows { windows: number; cappedWindows: number; calls: number; horizonDays: number; horizonEnd: Date; complete: boolean }

export function ticketmasterHorizon(query: string, raw: RawTicketmasterEvent[], total: number | null, w?: HorizonWindows): TicketmasterHorizon {
  let lastStart: string | null = null;
  for (const e of raw) {
    const d = e.dates?.start?.localDate ?? e.dates?.start?.dateTime?.slice(0, 10) ?? null;
    if (d && (!lastStart || d > lastStart)) lastStart = d;
  }
  if (!w) return { query, raw: raw.length, total, lastStart, capped: raw.length >= DEEP_PAGING_CAP };
  return {
    query, raw: raw.length, total, lastStart, capped: w.cappedWindows > 0,
    windows: w.windows, calls: w.calls, buildCalls: processCalls, horizonDays: w.horizonDays, horizonEnd: w.horizonEnd.toISOString().slice(0, 10),
    complete: w.complete, keyCallsToday: accountCallsToday, keyLimit: accountLimit, dailyCallLimit: DAILY_CALL_LIMIT,
  };
}

/** The build log line, and (when TM_HORIZON_FILE is set: scripts/build_verify.sh sets it) one JSON line in that file for
 *  scripts/verify_ticketmaster_horizon.mjs. The file is outside dist/, never deployed. */
function reportHorizon(h: TicketmasterHorizon): void {
  // A2: the call count in the same line (owner 2026-12-11), against the key's day count and our own limit.
  const reach = h.windows == null ? '' : ` in ${h.windows} window(s) through ${h.horizonEnd} (${h.horizonDays} d)${h.complete === false ? ', INCOMPLETE' : ''}`;
  const calls = h.calls == null ? '' : `, calls=${h.calls} (build ${h.buildCalls}; key today ${h.keyCallsToday ?? 'unknown'} of ${h.keyLimit ?? 'unknown'}, our limit ${h.dailyCallLimit}, pace ${MAX_REQUESTS_PER_SECOND}/s)`;
  console.log(`[ticketmaster] horizon for ${h.query}: ${h.raw} raw of ${h.total ?? 'unknown'} at the API${reach}, last start ${h.lastStart ?? 'none'}, capped=${h.capped ? 'yes' : 'no'}${calls}`);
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
let retryBaseMs = RETRY_429_BASE_MS;
let nextSlotAt = 0;
let processCalls = 0;
let accountCallsToday: number | null = null;
let accountLimit: number | null = null;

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
  if (Number.isFinite(limit) && Number.isFinite(available)) { accountCallsToday = limit - available; accountLimit = limit; }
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

/** Test-only -- resets the limiter and the counters; `paceMs` 0 and `retryBaseMs` 0 keep the tests fast. */
export function _resetTicketmasterLimiterForTests(o: { paceMs?: number; retryBaseMs?: number; processCalls?: number; accountCallsToday?: number | null } = {}): void {
  paceMs = o.paceMs ?? PACING_DELAY_MS;
  retryBaseMs = o.retryBaseMs ?? RETRY_429_BASE_MS;
  nextSlotAt = 0;
  processCalls = o.processCalls ?? 0;
  accountCallsToday = o.accountCallsToday ?? null;
  accountLimit = null;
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
  /** Only on a stored row that holds a day's many entry times (scrapers/tm_compact.py; ticketmaster-store.ts unfoldSlots): every time, as its id and
   *  what differs from the first, and the first one's own dates (`dates.end` of the row is the last entry's). */
  slots?: ({ id: string } & { [K in keyof RawTicketmasterEvent]?: RawTicketmasterEvent[K] | null })[];
  firstDates?: RawTicketmasterEvent['dates'];
  /** noSpecificTime/timeTBA/dateTBA: Ticketmaster's own no-time flags (a date-only listing has no dateTime and no localTime). */
  /** end: present on some listings (e.g. Òran Mór panto sessions), absent on most (e.g. the SEC Scrooge run); only end.dateTime is read. */
  dates?: { start?: { dateTime?: string; localDate?: string; localTime?: string; noSpecificTime?: boolean; timeTBA?: boolean; dateTBA?: boolean; dateTBD?: boolean }; end?: { dateTime?: string; localDate?: string; localTime?: string }; status?: { code?: string };
    /** The date before a move, on some rescheduled listings (31 of 66 on 23 Dec 2026; never on ticketmaster.co.uk's). */
    initialStartDate?: { dateTime?: string; localDate?: string } };
  /** The seller's own text about the event; read only for "FREE SHOW!" (lib/ticketmaster-titles.ts saysFree). */
  info?: string;
  pleaseNote?: string;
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
  /** Only in a town of several councils (withCouncils): venueCity is then the council the postcode lies in, and this the postal town the seller gives. */
  venuePostTown?: string | null;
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
  /** The event has moved to the date shown (Discovery 'rescheduled'; owner 23 Dec 2026): every row says NEW_DATE_LABEL and the JSON-LD says
   *  EventRescheduled. `from` = the old start when Discovery gives one, else null. Absent = not moved. */
  moved?: { from: string | null };
  /** Set when the listing was not on sale at the last read (Discovery status 'offsale'). */
  offSale?: true;
  /** The source's title says it is sold out ("*SOLD OUT* Earlybirds Club"): the title is without it and every row says SOLD_OUT_LABEL
   *  (owner 25 Dec 2026). On a grouped listing: every date of it is. Absent = not said. */
  soldOut?: true;
  /** Set only on a listing that stands for several time slots (groupRepeatSlots, A9 C3): this event is the next slot, `slots` the
   *  folded listings, `days` their distinct local dates, `lastOccursAt` / `lastLocalDate` the last slot's. Absent = one listing. */
  /** A club's own calendar (lib/club-shows.ts), not a Ticketmaster listing: the link is the club's page, and no page says it is sold by Ticketmaster. */
  club?: true;
  /** An evening with its own start times ("6 PM, 8:15 PM & 10:30 PM"), local clock; `endsAt`: when the last set is over; `late`: it starts after midnight
   *  and belongs to the evening before (localDate). */
  sets?: { times: string[]; endsAt: string; late?: true };
  run?: { slots: number; days: number; lastOccursAt: string | null; lastLocalDate: string | null; dates?: string[]; dayTimes?: string[];
    /** The last start of the day it is listed under + DEFAULT_EVENT_MS: "2 PM & 7:30 PM" stays on the page until the evening one is over. */ dayEndsAt?: string };
  /** A game between two teams, one row per date: the Bulls meet the Pistons at home twice a season under one title, and that is no run (groupRepeatSlots). */
  game?: true;
}

function parseCoordinate(value: string | undefined): number | null {
  if (!value) return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

/** Below this, a venue reads as "in town," not a real distance away --
 *  see this function's own doc comment for why a small threshold matters
 *  here specifically. */
export const IN_TOWN_THRESHOLD_MILES = siteThresholds().radius.inTownMiles;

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
 *  fallback to first entry" precedence as isSportsEvent() above ('Merchandise', the same signal: "Broadway In Chicago Membership", the only
 *  one of five towns' stored rows, 25 Dec 2026) -- an
 *  event with no classifications at all is kept, never excluded on missing
 *  data. */
export function isNonEventListing(raw: RawTicketmasterEvent): boolean {
  const classification = raw.classifications?.find((c) => c.primary) ?? raw.classifications?.[0];
  return isOffListing(raw) || classification?.type?.name === 'Upsell' || classification?.type?.name === 'Merchandise' || isUpgradeProductTitle(raw.name) || isTicketProduct(raw.name)
    || isVenueTourTitle(raw.name, raw._embedded?.venues?.[0]?.name)
    || isPlaceholderTitle(raw.name) || isClosureNoticeTitle(raw.name) || Object.hasOwn(EXCLUDED_TICKETMASTER_IDS, raw.id);
}

export const NEW_DATE_LABEL = 'New date';
/** "New date" for a moved event, else null: the extra word a row prints. */
export const newDateNote = (e: Pick<TicketmasterEvent, 'moved'>): string | null => (e.moved ? NEW_DATE_LABEL : null);
export { SOLD_OUT_LABEL };
/** When a listing with several starts that day is over; null for one start (the lists then assume a length). */
export const listedUntil = (i: TicketmasterFeedItem): string | null => i.ticketmasterEvent.sets?.endsAt ?? i.ticketmasterEvent.run?.dayEndsAt ?? null;

/** What a row says about the listing's state, in order: "Sold out", "New date". */
export const stateNotes = (e: Pick<TicketmasterEvent, 'moved' | 'soldOut'>): string[] =>
  [...(e.soldOut ? [SOLD_OUT_LABEL] : []), ...(e.moved ? [NEW_DATE_LABEL] : [])];
/** The same on one line, else null. */
export const stateNote = (e: Pick<TicketmasterEvent, 'moved' | 'soldOut'>): string | null => stateNotes(e).join(' · ') || null;

/** The listing's date is a new one: its old date is stated and differs, and the new one is not "to be announced". */
function hasNewDate(raw: RawTicketmasterEvent): boolean {
  const { start, initialStartDate: old } = raw.dates ?? {};
  return !!start?.localDate && !start.dateTBA && !start.dateTBD && !!old?.localDate && old.localDate !== start.localDate;
}

/** Off, by Ticketmaster's own status (`dates.status.code`): never shown, in any town, list, group or JSON-LD (owner 23 Dec 2026).
 *  'cancelled' always (43 stored future rows were listed as if they were on); 'postponed' until there is a new date, which Discovery gives
 *  by turning the status into 'rescheduled' (or by stating the old date beside a different new one). */
export function isOffListing(raw: RawTicketmasterEvent): boolean {
  const code = raw.dates?.status?.code;
  return code === 'cancelled' || (code === 'postponed' && !hasNewDate(raw));
}

function movedOf(raw: RawTicketmasterEvent): { from: string | null } | null {
  const code = raw.dates?.status?.code;
  if (code !== 'rescheduled' && !(code === 'postponed' && hasNewDate(raw))) return null;
  const old = raw.dates?.initialStartDate;
  return { from: hasNewDate(raw) ? old!.dateTime ?? old!.localDate! : null };
}

/** The off and the moved listings of one query, as a JSON line next to the horizon line, for the checks of the finished build:
 *  scripts/verify_no_cancelled_tickets.mjs (no page links an off one) and scripts/verify_new_date_label.mjs (a moved one says so). */
function reportStatuses(raw: RawTicketmasterEvent[]): void {
  for (const t of new Set(raw.map((r) => cleanTicketmasterTitle(r.name)).filter(hasLostCharacters))) {
    console.warn(`::warning::[ticketmaster] title with lost characters, needs its own line in TITLE_FIXES (lib/ticketmaster-titles.ts): ${JSON.stringify(t)}`);
  }
  const line = (r: RawTicketmasterEvent) => ({ name: r.name, date: r.dates?.start?.localDate ?? null, url: r.url ?? '' });
  const cancelled = raw.filter(isOffListing).map(line);
  const rescheduled = raw.filter((r) => !isOffListing(r) && movedOf(r)).map(line);
  if (cancelled.length + rescheduled.length === 0) return;
  console.log(`[ticketmaster] ${cancelled.length} listing(s) cancelled or postponed without a new date: not shown; ${rescheduled.length} moved: "${NEW_DATE_LABEL}"`);
  const file = process.env.TM_HORIZON_FILE;
  if (!file) return;
  try {
    appendFileSync(file, JSON.stringify({ cancelled, rescheduled }) + '\n');
  } catch (err) {
    console.warn(`::warning::[ticketmaster] could not write the status line to TM_HORIZON_FILE: ${err instanceof Error ? err.message : String(err)}`);
  }
}

/** Ticketmaster listings the owner excluded by id, with the reason. Applied here at the fetch layer, so every page that shows
 *  Ticketmaster rows (/whats-on/, /this-weekend/, /new-year/, /christmas/ ...) drops them; no page keeps its own copy (owner
 *  2026-12-11: moved here from the /christmas/ excludes). */
export const EXCLUDED_TICKETMASTER_IDS: Record<string, string> = {
  LvZ18QmN5TaNuM3aFzl_h: "King Tut's New Years Revolution - Golden Ticket: a festival pass, not an event (owner 2026-11-15, everywhere 2026-12-11)",
  // The Second City's own pages (read 24 Dec 2026, .claude/evidence/chicago-new-year-2026-12-24/sc-*.html): the next Mainstage show after the 23rd is
  // Dec 26, 6:30 PM, and New Year's Eve has shows at 7 and 10 PM. Ticketmaster lists its usual weekday times (owner 24 Dec 2026).
  Z7r9jZ1A7reqg: "The Second City's: Pandemonium, Please Hold, 24 Dec 2026 8 PM: no show that day on the theater's own page",
  Z7r9jZ1A7reb8: "The Second City's: Pandemonium, Please Hold, 25 Dec 2026 10 PM: no show that day on the theater's own page",
  Z7r9jZ1A7rep7: "The Second City's: Pandemonium, Please Hold, 31 Dec 2026 8 PM: the theater's own page has 7 PM and 10 PM",
  // jamusa.com (the promoter, read 25 Dec 2026, .claude/evidence/whats-on-2026-12-25/jam.html): "Jam & Kickstand Present Seb Lowe", The Vic, doors
  // 6:30, show 7:30 PM. subt.net/events/ has another night on 22 Jan (subt-events.html).
  // The owner, 25 Dec 2026, from metrochicago.com/event/tally-hall/the-salt-shed/chicago-illinois/ and gigsinscotland.com (Twisted Teens).
  Z7r9jZ1AA7t8o: 'Tally Hall, Metro, 18 Apr 2027: the show is at the Salt Shed, 7 PM (vv178Z_4GkUvAe26)',
  LvZ18Qw8FrUqrqc9c1NDW: "Twisted Teens, Art School Glasgow, 19 Jun 2027: the show is at King Tut's Wah Wah Hut, 7:30 PM (LvZ18QRsjoDB265rg29LV)",
  // decadencenye.com/info/about/ (the organizer, read 25 Dec 2026, .claude/evidence/decadence-2026-12-25/about.html): "Event Runs 6:00pm-2:00am Daily",
  // 30 and 31 Dec. Both evenings have a row of their own; this third row, one minute to eleven, is no show (owner 25 Dec 2026).
  Z7r9jZ1AAZUoa: 'Decadence, Colorado Convention Center, 30 Dec 2026 10:59 AM: the event runs 6 PM to 2 AM both days (Z7r9jZ1AAZUoF, Z7r9jZ1AAZUo6)',
  Z7r9jZ1AAev4x: 'Seb Lowe w/ Kate Couriel, Subterranean, 22 Jan 2027 8 PM: the promoter has the show at the Vic Theatre, 7:30 PM (owner 25 Dec 2026)',
};

/** Venue names Ticketmaster still writes the old way, each with the venue's own page. The start of the name is replaced, so a part of the
 *  venue keeps its own words: "Guaranteed Rate Field - Parking Lot A" -> "Rate Field - Parking Lot A" (owner 24 Dec 2026;
 *  mlb.com/whitesox/ballpark: "Rate Field: Home of the White Sox"). */
const RENAMED_VENUES: [RegExp, string][] = [
  [/^Toyota Arena-CA$/, 'Toyota Arena'], [/^LAKE ELSINORE DIAMOND STADIUM$/, 'Lake Elsinore Diamond Stadium'], // as written on /sports/ (owner 27 Dec 2026)
  [/^Guaranteed Rate Field\b/i, 'Rate Field'],
  // the seller's stray full stop, and the town put before the name (Manchester, 31 Dec 2026)
  [/^Band On The Wall\.$/, 'Band on the Wall'], [/^Manchester The Deaf Institute\.$/, 'The Deaf Institute']];
export const currentVenueName = (name: string | null | undefined): string | null =>
  (name == null ? null : RENAMED_VENUES.reduce((n, [old, now]) => n.replace(old, now), name));

/** A placeholder listing titled exactly "Test" (OVO Hydro, 31 Dec 2026, ticketmaster.co.uk event 360064448B94348A, seen on /whats-on/
 *  and /new-year/ 2026-12-10). Whole title only, case-insensitive after trim: "Test Match" is a real event and stays (owner 2026-12-11). */
/*  A9 C3 (owner 19 Dec, all cities): also a title made only of TBD/TBA placeholders: "TBD/TBD" (Kingston Mines, Chicago, 151 nightly
 *  rows in the C3 dry run), "TBD", "TBA", "To be announced"; case-insensitive, spaces and slashes ignored. "Bands TBD" (The Arrow Room,
 *  Moreno Valley) names something and stays. */
const PLACEHOLDER_ONLY = /^(?:tbd|tba|tobeannounced)+$/;
export function isPlaceholderTitle(title: string | null | undefined): boolean {
  if (!title) return false;
  const t = title.trim().toLowerCase();
  return t === 'test' || PLACEHOLDER_ONLY.test(t.replace(/[\s/]+/g, ''));
}

/** A venue's closed night listed as if it were a show: "Closed for Christmas Holiday" (Kingston Mines, Chicago, 24 and 25 Dec 2026, found
 *  23 Dec). The title must START with "Closed for" and name a holiday, so a band or play with "closed" in its name stays. */
const CLOSURE_NOTICE = /^closed\s+for\b.*\b(?:holidays?|christmas|thanksgiving|new year['’]?s?|easter)\b/i;
export const isClosureNoticeTitle = (title: string | null | undefined): boolean => !!title && CLOSURE_NOTICE.test(title.trim());

/** Guided building tours listed as if they were shows ("KSE Venue Ball Arena Tours" at Ball Arena, seen live 2026-10-29): a venue word
 *  followed by "Tours" (plural) at the end of the title. An artist's "The Eras Tour" has neither the venue word nor the plural.
 *  A9 C3 (owner 19 Dec, all cities): singular "Tour" / "Tour Experience" too, but only when it is a tour of the venue itself: the words
 *  before it end with the venue's own name ("The Chicago Theatre Tour Experience" at The Chicago Theatre Tour Experience, 84 date-only
 *  rows). A venue word alone is not enough there: "Garth Brooks - Blame It All On My Roots Arena Tour" (Denny Sanford PREMIER Center)
 *  and "Slipknot: (sic)est Stadium Tour" are concert tours and stay. */
const VENUE_TOUR = /\b(?:venue|arena|stadium|theat(?:re|er)|backstage|behind[- ]the[- ]scenes|facility|building)\s+tours\s*$/i;
const SINGULAR_TOUR = /\s+tour(?:\s+experience)?\s*$/i;
const placeWords = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim().replace(/^the /, '');
export function isVenueTourTitle(title: string | null | undefined, venueName?: string | null): boolean {
  if (!title) return false;
  if (VENUE_TOUR.test(title.trim())) return true;
  if (!venueName || !SINGULAR_TOUR.test(title)) return false;
  const before = placeWords(title.replace(SINGULAR_TOUR, ''));
  const venue = placeWords(venueName.replace(SINGULAR_TOUR, ''));
  return !!venue && (before === venue || before.endsWith(` ${venue}`));
}

/** Seating/hospitality upgrades Ticketmaster lists as if they were shows: "Club Level Seating: Hilary Duff", "VIP Package: ...",
 *  "Parking: ...". Seen live 2026-10-23 on /whats-on/ (owner: filter them). Deliberately narrow: the product word must START the title
 *  and be followed by a colon or dash, so a real show whose name merely contains one of these words stays. The structural
 *  classification check above stays the primary signal; this catches the products Ticketmaster files as ordinary events. */
const UPGRADE_PRODUCT = /^(venue premium|club level seating|club seats?|premium seating|vip(?:\s+(?:package|experience|ticket|upgrade|lounge))?|suites?|loge boxes?|hospitality(?:\s+package)?|parking(?:\s+pass)?|fast\s*lane|early entry|meet\s*(?:&|and)\s*greet(?:\s+package)?|pre-?show(?:\s+party)?|lounge access)\s*[:\-–—]/i;
/** Suffix form: "N-Dubz Official Vip Ticket Experiences" (OVO Hydro, seen live 2026-10-28) is a hospitality product, not a show. */
const UPGRADE_SUFFIX = /\b(?:official\s+)?vip\s+(?:ticket\s+|guided\s+tour\s+)?experiences?\s*$/i;
export function isUpgradeProductTitle(title: string | null | undefined): boolean {
  return !!title && (UPGRADE_PRODUCT.test(title.trim()) || UPGRADE_SUFFIX.test(title.trim()));
}

/** The price fields. Never 0 (owner 25 Dec 2026: "$0" stood on 194 stored rows, paid and sold-out shows among them): a range that starts at 0 is no
 *  price. "Free" when every price is 0 and the seller's own text says so. */
function pricesOf(raw: RawTicketmasterEvent): Pick<TicketmasterEvent, 'priceRangeText' | 'priceMin' | 'priceMax' | 'priceCurrency'> {
  const p = raw.priceRanges?.[0];
  if (p && (p.min === 0 || p.max === 0)) {
    const free = !p.min && !p.max && saysFree([raw.info, raw.pleaseNote].filter(Boolean).join(' '));
    return { priceRangeText: free ? 'Free' : null, priceMin: null, priceMax: null, priceCurrency: null };
  }
  return { priceRangeText: formatPriceRange(p?.min, p?.max, p?.currency), priceMin: p?.min ?? null, priceMax: p?.max ?? null, priceCurrency: p?.currency ?? null };
}

/** "20:01" is how a box office writes 8 PM (owner 25 Dec 2026: STS9, Mission Ballroom, 8:00 PM at AXS; Yohay Sponder, Vic Theatre, 7:00 PM at
 *  jamusa.com). A start at one minute past the hour is the hour, clock and instant both, so rows, order, JSON-LD and the double-listing rule
 *  agree. Not sport: a puck really drops at 19:07 (Augustana), and a 19:01 would be a start too. No other odd minute is touched. */
function onTheHour(raw: RawTicketmasterEvent): RawTicketmasterEvent {
  const start = raw.dates?.start;
  if (!start?.localTime || !/^\d{2}:01(?::00)?$/.test(start.localTime) || isSportsEvent(raw)) return raw;
  const at = start.dateTime ? new Date(Date.parse(start.dateTime) - 60_000).toISOString().replace('.000Z', 'Z') : undefined;
  return { ...raw, dates: { ...raw.dates, start: { ...start, localTime: `${start.localTime.slice(0, 2)}:00:00`, ...(at ? { dateTime: at } : {}) } } };
}

/** Pure -- unit-tested directly against captured fixture responses (see
 *  ticketmaster.test.ts), no network. `dates.start.dateTime` is Discovery
 *  API's own UTC instant when present; a small number of listings only
 *  carry `localDate`/`localTime` (no timezone conversion available from the
 *  API response itself for those) -- occurs_at is null rather than guessed
 *  in that case, same "never fabricate a time" rule dayIndex()/localHour()
 *  already enforce in lib/events.ts. */
export function normalizeTicketmasterEvent(listed: RawTicketmasterEvent): TicketmasterFeedItem {
  const raw = onTheHour(listed);
  const image = bestImage(raw.images);
  const venue = raw._embedded?.venues?.[0];
  const said = { ...splitSoldOut(cleanTicketmasterTitle(raw.name)), fixed: isFixedTitle(raw.name) }; // a title corrected by hand is not re-cased
  const primary = raw.classifications?.find((c) => c.primary) ?? raw.classifications?.[0];
  const named = withEventName(withoutOwnDate(said.title, raw.dates?.start?.localDate, raw.dates?.start?.localTime), raw._embedded?.attractions?.[0]?.name);
  const event: TicketmasterEvent = {
    id: raw.id,
    title: said.fixed ? said.title : displayTitle(named),
    attractionId: raw._embedded?.attractions?.[0]?.id ?? null,
    venueId: venue?.id ?? null,
    venueName: currentVenueName(venue?.name),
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
    ...pricesOf(raw),
    segment: primary?.segment?.name ?? null,
    genre: primary?.genre?.name ?? null,
    attractionNames: (raw._embedded?.attractions ?? []).flatMap((a) => (a.name?.trim() ? [cleanTicketmasterTitle(a.name)] : [])),
    localDate: raw.dates?.start?.localDate ?? null,
    localTime: raw.dates?.start?.localTime ?? null,
    onSaleFrom: raw.sales?.public?.startTBD ? null : raw.sales?.public?.startDateTime ?? null,
    promoterName: raw.promoter?.name?.trim() || null,
    ...(movedOf(raw) ? { moved: movedOf(raw)! } : {}),
    ...(raw.dates?.status?.code === 'offsale' ? { offSale: true as const } : {}),
    ...(said.soldOut ? { soldOut: true as const } : {}),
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
 * Throws TicketmasterRateLimited (a 429 that outlasts RETRY_MAX
 * retries, owner 2026-12-11) and TicketmasterFetchFailed (a 5xx or network
 * error that outlasts them before any event arrived, owner 2026-12-12): fail
 * the build, keep the previous deploy. Every other failure mode
 * (missing/invalid key, partial 5xx/network loss) logs and resolves to what
 * was fetched (possibly `[]`), per this phase's own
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
  opts: { includeSports?: boolean; horizonDays?: number; now?: Date; countWithinMiles?: number } = {},
): Promise<TicketmasterFeedItem[]> {
  const geoLabel = `${latitude},${longitude} (${radiusMiles}mi)`;
  const apiKey = import.meta.env.TICKETMASTER_API_KEY;
  if (!apiKey) {
    console.warn(`::warning::[ticketmaster] TICKETMASTER_API_KEY not set for ${geoLabel} -- skipping fetch, returning no events. If this town is supposed to have Ticketmaster data, check this workflow's own Build step env block for this key.`);
    return [];
  }
  const run = await fetchTicketmasterRaw(latitude, longitude, radiusMiles, { apiKey, horizonDays: opts.horizonDays, now: opts.now, mode: 'build' });
  const unique = run.all;
  reportStatuses(unique);
  const normalized = normalizeTicketmasterRaw(unique, { includeSports: opts.includeSports });

  // The success case, always logged (not just failures) -- a plain
  // console.log, not a ::warning::, since a real quiet radius is a
  // legitimate, unremarkable outcome and shouldn't read as a problem in
  // the Actions UI. Still gives every build an explicit, unambiguous line
  // to point at either way, instead of silence standing in for "0 events
  // in the API response" (a fact worth knowing) being indistinguishable
  // from "the fetch never really happened" (a bug).
  console.log(`[ticketmaster] fetched ${normalized.length} event(s) for ${geoLabel} (${unique.length} raw, ${run.rawReceived - unique.length} duplicate(s) across windows dropped, before Sports/Upsell filtering)`);
  if (opts.countWithinMiles != null) console.log(innerRadiusLine(geoLabel, unique, opts.countWithinMiles));
  reportHorizon(run.horizon);
  return normalized;
}

/** One total order for raw events whatever their source (T4-BF, owner 2026-12-16): start (UTC, then local date/time), then the
 *  Ticketmaster id. The API sorts date,asc but leaves events at the same start in its own order, and the tm_events read has no order
 *  at all, so ties (385 start times in Broomfield's store, 16 Dec) came out in a different order in an api and a db build -- and
 *  could change between two db builds. */
function compareTicketmasterRaw(a: RawTicketmasterEvent, b: RawTicketmasterEvent): number {
  const k = (r: RawTicketmasterEvent) => [r.dates?.start?.dateTime ?? '', r.dates?.start?.localDate ?? '', r.dates?.start?.localTime ?? '', r.id];
  const ka = k(a), kb = k(b);
  for (let i = 0; i < ka.length; i++) if (ka[i] !== kb[i]) return ka[i] < kb[i] ? -1 : 1;
  return 0;
}

/** One series of Ticketmaster listings: the same title (case and spacing folded) at the same venue (its id, else its name). Shared by
 *  What's On's "Also on" fold (lib/whats-on.ts collapseSeriesRows) and the C3 slot grouping below, so both name the same series. */
export function tmSeriesKey(e: Pick<TicketmasterEvent, 'title' | 'venueId' | 'venueName' | 'soldOut'>): string {
  // A sold-out date is not folded into the dates that still have tickets.
  return `${e.title.toLowerCase().replace(/\s+/g, ' ').trim()}::${e.venueId ?? e.venueName ?? ''}${e.soldOut ? '::sold out' : ''}`;
}

/** The head of a title: the part before the first " | " or ":" ("Balloon Museum | EmotionAir - Art You Can Feel - Chicago" ->
 *  "Balloon Museum"), case and spacing folded like tmSeriesKey. Null when the title has neither. */
function titleHead(title: string): string | null {
  const m = /^(.*?)(?:\s\|\s|:)/.exec(title);
  const head = m?.[1].toLowerCase().replace(/\s+/g, ' ').trim();
  return head ? head : null;
}

const norm = (s: string | null | undefined) => (s ?? '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

/** One place, for the title fold (owner 19 Dec): the venue points are within ~100 m, OR the venue name + street line + postcode are the
 *  same. The second half is for The Fields Studios: two venue ids, both "4120 W Diversey Ave, 60639", whose points Ticketmaster puts
 *  2.5 km apart (KovZ917AV_N 41.9331,-87.7311; Z7r9jZakxm 41.9200,-87.7562). Not the venue id. */
export function tmSamePlace(a: TicketmasterEvent, b: TicketmasterEvent): boolean {
  if (a.venueLatitude != null && a.venueLongitude != null && b.venueLatitude != null && b.venueLongitude != null) {
    const dy = (a.venueLatitude - b.venueLatitude) * 111_195;
    const dx = (a.venueLongitude - b.venueLongitude) * 111_195 * Math.cos((a.venueLatitude * Math.PI) / 180);
    if (Math.hypot(dx, dy) <= 100) return true;
  }
  return !!norm(a.venueName) && !!norm(a.venueAddress) && !!norm(a.venuePostalCode)
    && norm(a.venueName) === norm(b.venueName) && norm(a.venueAddress) === norm(b.venueAddress)
    && norm(a.venuePostalCode) === norm(b.venuePostalCode);
}

const foldTitle = (t: string) => t.toLowerCase().replace(/\s+/g, ' ').trim();

/** The same title under two venue ids at one place (owner 19 Dec, second message): the series merge (tmSamePlace, the fold's rule).
 *  "Reunion in Bartersville" is sold under Chicago Shakespeare Theater (ZFr9jZFvkk) AND The Yard at Chicago Shakespeare (Z7r9jZadzo),
 *  both at 41.8946,-87.6187: one listing. Mutates `groups` (the later group's rows move into the first-seen one); returns merged key ->
 *  kept key. Transitive within one title (A~B, B~C: one listing). */
function mergeSameTitleAcrossVenues(groups: Map<string, TicketmasterFeedItem[]>): Map<string, string> {
  const byTitle = new Map<string, string[]>();
  for (const [key, g] of groups) {
    const t = `${foldTitle(g[0].ticketmasterEvent.title)}${g[0].ticketmasterEvent.soldOut ? '::sold out' : ''}`;
    (byTitle.get(t) ?? byTitle.set(t, []).get(t)!).push(key);
  }
  const out = new Map<string, string>();
  for (const keys of byTitle.values()) {
    if (keys.length < 2) continue;
    const parent = keys.map((_, i) => i);
    const find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i])));
    for (let i = 0; i < keys.length; i++) for (let j = i + 1; j < keys.length; j++) {
      if (tmSamePlace(groups.get(keys[i])![0].ticketmasterEvent, groups.get(keys[j])![0].ticketmasterEvent)) {
        const a = find(i), b = find(j);
        if (a !== b) parent[Math.max(a, b)] = Math.min(a, b);
      }
    }
    for (let i = 0; i < keys.length; i++) {
      const r = find(i);
      if (r === i) continue;
      groups.get(keys[r])!.push(...groups.get(keys[i])!);
      groups.delete(keys[i]);
      out.set(keys[i], keys[r]);
    }
  }
  return out;
}

/** The title fold (A9 C3, owner 19 Dec): a series whose whole title is the head of a longer title (tmSeriesKey groups) at the same place
 *  (tmSamePlace) folds into that longer series: plain "Balloon Museum" into "Balloon Museum | EmotionAir - Art You Can Feel - Chicago".
 *  Only when exactly one longer title fits; two different longer titles leave the short one alone (no guess). Returns short key -> long key. */
function foldShortTitles(groups: Map<string, TicketmasterFeedItem[]>): Map<string, string> {
  const byHead = new Map<string, string[]>();
  for (const [key, g] of groups) {
    const head = titleHead(g[0].ticketmasterEvent.title);
    if (head) (byHead.get(head) ?? byHead.set(head, []).get(head)!).push(key);
  }
  const out = new Map<string, string>();
  for (const [key, g] of groups) {
    const e = g[0].ticketmasterEvent;
    const longs = (byHead.get(e.title.toLowerCase().replace(/\s+/g, ' ').trim()) ?? [])
      .filter((k) => k !== key && !e.soldOut === !groups.get(k)![0].ticketmasterEvent.soldOut && tmSamePlace(e, groups.get(k)![0].ticketmasterEvent));
    const titles = new Set(longs.map((k) => groups.get(k)![0].ticketmasterEvent.title.toLowerCase().replace(/\s+/g, ' ').trim()));
    if (titles.size === 1) out.set(key, longs[0]);
  }
  for (const [short, long] of [...out]) if (out.has(long)) out.delete(short); // no chains: a target never folds itself
  return out;
}

const dayEnd = (first: TicketmasterFeedItem, members: TicketmasterFeedItem[]): { dayEndsAt?: string } => {
  const starts = members.filter((m) => m.occurs_at && m.ticketmasterEvent.localDate === first.ticketmasterEvent.localDate).map((m) => Date.parse(m.occurs_at!));
  return starts.length > 1 ? { dayEndsAt: new Date(Math.max(...starts) + DEFAULT_EVENT_MS).toISOString() } : {};
};
const isGame = (e: TicketmasterEvent): boolean => e.segment === 'Sports' && /\bv(?:s|ersus)?\b\.?/i.test(e.title);

/** The days of a run and the clock times on the day it is listed under, as Ticketmaster gives them (localDate, localTime). */
export function runTimes(first: TicketmasterFeedItem, members: TicketmasterFeedItem[]): { dates: string[]; dayTimes: string[] } {
  const day = first.ticketmasterEvent.localDate;
  const uniq = (xs: (string | null | undefined)[]) => [...new Set(xs.filter((x): x is string => !!x))].sort();
  return {
    dates: uniq(members.map((m) => m.ticketmasterEvent.localDate)),
    // a member that is itself a day of several starts (oneRowPerDay) has them all
    dayTimes: uniq(members.filter((m) => m.ticketmasterEvent.localDate === day).flatMap((m) => m.ticketmasterEvent.run?.dayTimes ?? [m.ticketmasterEvent.localTime])),
  };
}

/** A9 C3 grouping rule (owner 17 Dec,.claude/specs/chicago-a9-plan.md): repeated time slots of the same event name at the same venue
 *  (tmSeriesKey) are ONE listing with a date range and a ticket link. First case: the Balloon Museum at The Fields Studios, ~32 timed-entry
 *  slots a day sold as separate Discovery events (1,134 of Chicago's 3,146 in-city listings, C0). The group is shown as its next slot
 *  (the soonest start: the listing's day, ticket link and position) with `run` set; every other slot is dropped from the list. A single
 *  listing passes through untouched. Expects ended listings already gone (the store's read rule does that), so the range is what is
 *  still to come. Order: the input's, at each group's first member. */
export function groupRepeatSlots(items: TicketmasterFeedItem[]): TicketmasterFeedItem[] {
  if (items.some((i) => i.ticketmasterEvent.club)) {
    return [...groupRepeatSlots(items.filter((i) => !i.ticketmasterEvent.club)), ...foldClubNights(items.filter((i) => i.ticketmasterEvent.club))];
  }
  const games = items.filter((i) => isGame(i.ticketmasterEvent) && !i.ticketmasterEvent.game);
  if (games.length > 0) {
    // In the input's order: each game on its own, the rest folded.
    const own = new Set(games);
    const rest = groupRepeatSlots(items.filter((i) => !own.has(i)));
    return [...rest, ...games.map((i) => ({ ...i, ticketmasterEvent: { ...i.ticketmasterEvent, game: true as const } }))]
      .sort((a, b) => (a.occurs_at ?? '~').localeCompare(b.occurs_at ?? '~'));
  }
  const groups = new Map<string, TicketmasterFeedItem[]>();
  for (const item of items) {
    const key = `${tmSeriesKey(item.ticketmasterEvent)}${item.ticketmasterEvent.game ? `::${item.ticketmasterEvent.localDate}` : ''}`;
    (groups.get(key) ?? groups.set(key, []).get(key)!).push(item);
  }
  const merged = mergeSameTitleAcrossVenues(groups);
  const folded = foldShortTitles(groups);
  const keyOf = (item: TicketmasterFeedItem) => { const k = tmSeriesKey(item.ticketmasterEvent); const m = merged.get(k) ?? k; return folded.get(m) ?? m; };
  for (const [short, long] of folded) { groups.get(long)!.push(...groups.get(short)!); groups.delete(short); }
  const out: TicketmasterFeedItem[] = [];
  const done = new Set<string>();
  for (const item of items) {
    const key = keyOf(item);
    const group = groups.get(key)!;
    if (group.length < 2) { out.push(item); continue; }
    if (done.has(key)) continue;
    done.add(key);
    const at = (i: TicketmasterFeedItem) => i.occurs_at ?? (i.ticketmasterEvent.localDate ? `${i.ticketmasterEvent.localDate}T00:00:00Z` : '');
    const sorted = [...group].sort((a, b) => at(a).localeCompare(at(b)) || a.ticketmasterEvent.id.localeCompare(b.ticketmasterEvent.id));
    // A folded group is shown as the longer title's next slot (owner 19 Dec: the short title folds INTO the longer); every slot counts.
    const title = groups.get(key)!.find((i) => tmSeriesKey(i.ticketmasterEvent) === key)?.ticketmasterEvent.title ?? '';
    const first = sorted.find((i) => foldTitle(i.ticketmasterEvent.title) === foldTitle(title)) ?? sorted[0], last = sorted[sorted.length - 1];
    const days = new Set(sorted.map((i) => i.ticketmasterEvent.localDate ?? (i.occurs_at ?? '').slice(0, 10))).size;
    out.push({
      ...first,
      ticketmasterEvent: {
        ...first.ticketmasterEvent,
        run: { slots: sorted.length, days, lastOccursAt: last.occurs_at, lastLocalDate: last.ticketmasterEvent.localDate ?? null, ...runTimes(first, sorted), ...dayEnd(first, sorted) },
      },
    });
  }
  return out;
}

/** A club's residency ("Soul Message", every Sunday) is one listing with its dates, as a Ticketmaster run is. Same title at the same club only: the title
 *  fold above would take "Sheryl Youngblood Band" (15 Jan) for a date of "Sheryl Youngblood Band: The Warm-Up" (30 Dec, Rosa's). */
function foldClubNights(items: TicketmasterFeedItem[]): TicketmasterFeedItem[] {
  const groups = new Map<string, TicketmasterFeedItem[]>();
  for (const i of items) { const k = tmSeriesKey(i.ticketmasterEvent); (groups.get(k) ?? groups.set(k, []).get(k)!).push(i); }
  return [...groups.values()].map((g) => {
    if (g.length < 2) return g[0];
    const nights = [...g].sort((a, b) => a.occurs_at!.localeCompare(b.occurs_at!));
    const last = nights[nights.length - 1];
    const dates = [...new Set(nights.map((i) => i.ticketmasterEvent.localDate!))];
    return { ...nights[0], ticketmasterEvent: { ...nights[0].ticketmasterEvent, run: { slots: nights.length, days: dates.length, lastOccursAt: last.occurs_at,
      lastLocalDate: last.ticketmasterEvent.localDate ?? null, dates, dayTimes: nights[0].ticketmasterEvent.sets?.times } } };
  });
}

/** Filters and normalizes raw Discovery events (tm_events T2): the same step whether the raw rows came from the API in this build
 *  (source "api") or from tm_events (source "db"). Sports is dropped unless asked for; non-event listings always. Sorted by
 *  compareTicketmasterRaw first, so both sources give the same order. */
export function normalizeTicketmasterRaw(raw: RawTicketmasterEvent[], opts: { includeSports?: boolean } = {}): TicketmasterFeedItem[] {
  return withoutDoubleListings(withMovedVenues(withoutSeatingTickets(withoutDaysTickets([...raw]
    .sort(compareTicketmasterRaw)
    .filter((r) => (opts.includeSports || !isSportsEvent(r)) && !isNonEventListing(r))
    .map(normalizeTicketmasterEvent)))));
}

const venueWords = (n: string | null) => titleWords((n ?? '').replace(/['’]/g, '').replace(/theatre/gi, 'theater')).replace(/^the /, '');
/** One venue under two names: one is the other's first words ("Meow Wolf Denver" and "Meow Wolf  Denver Convergence Station", "Oran Mor" and
 *  "Oran Mor Auditorium") or a room in it ("Festival Hall At Navy Pier"), or the two are one place on the map. For listings that already
 *  share the show, and for the cards of one marquee (lib/whats-on.ts splitMarquee). */
export const sameVenue = (a: TicketmasterEvent, b: TicketmasterEvent) => {
  const [x, y] = [venueWords(a.venueName), venueWords(b.venueName)].sort((p, q) => p.length - q.length);
  return (!!x && (x === y || y.startsWith(`${x} `) || y.endsWith(` at ${x}`))) || tmSamePlace(a, b);
};
/** The days of one ticket for several days are sold on their own within this many days of it. */
const DAYS_TICKET_REACH = 4;

/** One ticket for several days is not a show (owner 25 Dec 2026: "Led Zeppelin 2 - 2 Day Ticket", House of Blues, 8 Jan): it goes when a day of
 *  the same show is listed at the same place. When it is the only listing ("Evanston Folk Festival 2027 (2-Day Pass)") the festival stays,
 *  without the ticket's words. */
export function withoutDaysTickets(items: TicketmasterFeedItem[]): TicketmasterFeedItem[] {
  const base = items.map((i) => ticketBase(i.ticketmasterEvent.title));
  const dayOf = (i: TicketmasterFeedItem) => Date.parse(i.ticketmasterEvent.localDate ?? i.occurs_at ?? '') / DAY_MS;
  return items.flatMap((item, n) => {
    const e = item.ticketmasterEvent;
    if (base[n].title === e.title) return [item];
    const sold = base[n].days && items.some((o, k) => !base[k].days && Math.abs(dayOf(o) - dayOf(item)) <= DAYS_TICKET_REACH
      && sameOrPrefix(base[k].title, base[n].title) && sameVenue(o.ticketmasterEvent, e));
    return sold ? [] : [{ ...item, ticketmasterEvent: { ...e, title: base[n].title } }];
  });
}

const dayOfListing = (i: TicketmasterFeedItem): string => i.ticketmasterEvent.localDate ?? (i.occurs_at ?? '').slice(0, 10);

/** Club seats sold beside a show are not a show (owner 25 Dec 2026: "Paramount Theatre Club Seating: David Spade", Denver, 8 Jan): gone when the
 *  show has a row of its own that day at the same place. When it is the only row, the show stays under its own name. */
export function withoutSeatingTickets(items: TicketmasterFeedItem[]): TicketmasterFeedItem[] {
  return items.flatMap((item) => {
    const e = item.ticketmasterEvent;
    const show = seatingShow(e.title);
    if (!show) return [item];
    const listed = items.some((o) => o !== item && dayOfListing(o) === dayOfListing(item) && !seatingShow(o.ticketmasterEvent.title)
      && ` ${titleWords(o.ticketmasterEvent.title)} `.includes(` ${titleWords(show)} `) && sameVenue(o.ticketmasterEvent, e));
    return listed ? [] : [{ ...item, ticketmasterEvent: { ...e, title: show } }];
  });
}

const VENUE_WORD = /\b(?:theat(?:er|re)|ballroom|hall|arena|auditorium|club|lounge|amphitheat(?:er|re)|stadium|center|centre|academy|room)\b/i; // gb-spelling: venue names in Glasgow too

/** "MOVED TO <venue>" in a title (owner 25 Dec 2026, every town). The show has a row at the new venue that day: the old row goes (Saint Levant,
 *  House of Blues -> Aragon Ballroom). It has none: the row stays, at the new venue (Elder, Denver -> Oriental Theater), with the place as
 *  another listing there has it, else by name only: never the old venue's address or distance. Words that name no venue change nothing. */
export function withMovedVenues(items: TicketmasterFeedItem[]): TicketmasterFeedItem[] {
  return items.flatMap((item) => {
    const e = item.ticketmasterEvent;
    const moved = movedTo(e.title);
    if (!moved) return [item];
    const at = (o: TicketmasterFeedItem) => venueWords(o.ticketmasterEvent.venueName) === venueWords(moved.venue);
    const known = at(item) ? item : items.find((o) => o !== item && at(o));
    if (!known && !VENUE_WORD.test(moved.venue)) return [item];
    if (!at(item) && items.some((o) => o !== item && at(o) && dayOfListing(o) === dayOfListing(item)
      && sameOrPrefix(movedTo(o.ticketmasterEvent.title)?.title ?? o.ticketmasterEvent.title, moved.title))) return [];
    const v = known?.ticketmasterEvent;
    return [{ ...item, ticketmasterEvent: {
      ...e, title: moved.title,
      venueId: v?.venueId ?? null, venueName: v?.venueName ?? displayTitle(moved.venue), venueAddress: v?.venueAddress ?? null,
      venueLatitude: v?.venueLatitude ?? null, venueLongitude: v?.venueLongitude ?? null, venuePostalCode: v?.venuePostalCode ?? null,
      venueCity: v?.venueCity ?? null, venueStateCode: v?.venueStateCode ?? null, venueCountryCode: v?.venueCountryCode ?? null,
      venueDistanceMiles: v?.venueDistanceMiles ?? null,
    } }];
  });
}

/** One show listed twice (owner 25 Dec 2026: Jess Williamson, Thalia Hall, 21 Jan): the same start at the same place, and one title is the other's
 *  first words, or both begin with the same headliner ("Absolutely: Paracosm the Tour" and "Absolutely w/ Noah Noah"). The seller's own
 *  listing stays before a resale one (ids "Z7r9...", ticketmaster.com for a show another box office sells), then one without an age limit in
 *  its title, one with a picture, and the longer title. A listing without a start time is left alone. */
export function withoutDoubleListings(items: TicketmasterFeedItem[]): TicketmasterFeedItem[] {
  const byStart = new Map<string, TicketmasterFeedItem[]>();
  for (const i of items) if (i.occurs_at) (byStart.get(i.occurs_at) ?? byStart.set(i.occurs_at, []).get(i.occurs_at)!).push(i);
  const headliner = (e: TicketmasterEvent) => titleWords(e.attractionNames?.[0] ?? '');
  const sameShow = (a: TicketmasterEvent, b: TicketmasterEvent) => {
    if (!sameVenue(a, b)) return false;
    if (sameOrPrefix(a.title, b.title)) return true;
    const act = headliner(a);
    return !!act && act === headliner(b) && [a, b].every((e) => `${titleWords(e.title)} `.startsWith(`${act} `));
  };
  const rank = (e: TicketmasterEvent) => [e.id.startsWith('Z7r9') ? 1 : 0, hasAgeNote(e.title) ? 1 : 0, e.imageUrl ? 0 : 1, -titleWords(e.title).length];
  const better = (a: TicketmasterEvent, b: TicketmasterEvent) => {
    const ra = rank(a), rb = rank(b);
    for (let i = 0; i < ra.length; i++) if (ra[i] !== rb[i]) return ra[i] < rb[i];
    return a.id < b.id;
  };
  const gone = new Set<TicketmasterFeedItem>();
  for (const group of byStart.values()) {
    for (let i = 0; i < group.length; i++) for (let j = i + 1; j < group.length && !gone.has(group[i]); j++) {
      if (gone.has(group[j])) continue;
      const a = group[i].ticketmasterEvent, b = group[j].ticketmasterEvent;
      if (sameShow(a, b)) gone.add(better(a, b) ? group[j] : group[i]);
    }
  }
  return items.filter((i) => !gone.has(i));
}

/** One row per event and day (owner 31 Dec 2026, Manchester; SiteConfig.ticketmaster.oneRowPerDay): the kinds of ticket for one day at one venue
 *  ("Parklife 2027 - Weekend GA", "VIP", "Backstage") are one listing, under the event's own name and with the ordinary ticket's link; so are two
 *  listings of one start whose titles have the same words ("NYE w/ Tinlicker (DJ Set)", "TINLICKER (DJ SET) NYE"). Different start times stay on
 *  the row, as a run of that one day. */
export function oneRowPerDay(items: TicketmasterFeedItem[]): TicketmasterFeedItem[] {
  const kept = items.filter((i) => !isFestivalExtra(i.ticketmasterEvent.title));
  const kinds = new Map(kept.map((i) => [i, ticketKind(i.ticketmasterEvent.title)] as const));
  const groups = new Map<string, TicketmasterFeedItem[]>();
  for (const i of kept) {
    const e = i.ticketmasterEvent;
    const key = `${dayOfListing(i)}::${e.venueId ?? e.venueName ?? i.ticketmasterEvent.id}::${wordSet(kinds.get(i)!.title)}`;
    (groups.get(key) ?? groups.set(key, []).get(key)!).push(i);
  }
  const at = (i: TicketmasterFeedItem) => i.occurs_at ?? '~';
  const resale = (i: TicketmasterFeedItem) => Number(!/\bticketmaster\./.test(i.ticketmasterEvent.ticketUrl ?? ''));
  const row = new Map<TicketmasterFeedItem, TicketmasterFeedItem>();
  for (const g of groups.values()) {
    if (g.length < 2) { row.set(g[0], g[0]); continue; }
    // The ordinary ticket first, then Ticketmaster's own listing, then the earliest start.
    const [best] = [...g].sort((a, b) => kinds.get(a)!.rank - kinds.get(b)!.rank || resale(a) - resale(b) || at(a).localeCompare(at(b))
      || a.ticketmasterEvent.id.localeCompare(b.ticketmasterEvent.id));
    const rank = kinds.get(best)!.rank;
    const starts = [...new Map(g.filter((i) => i.occurs_at && kinds.get(i)!.rank <= Math.max(rank, 1)).map((i) => [i.occurs_at, i])).values()].sort((a, b) => at(a).localeCompare(at(b)));
    const e = { ...best.ticketmasterEvent, title: kinds.get(best)!.title };
    if (starts.length < 2) { row.set(g[0], { ...best, ticketmasterEvent: e }); continue; }
    // The row stands under the day's first start; the link is the ordinary ticket's.
    const [first] = starts, last = starts[starts.length - 1];
    row.set(g[0], { ...best, occurs_at: first.occurs_at, ticketmasterEvent: { ...e, localTime: first.ticketmasterEvent.localTime,
      run: { slots: starts.length, days: 1, lastOccursAt: last.occurs_at, lastLocalDate: last.ticketmasterEvent.localDate ?? null, ...runTimes(first, starts), ...dayEnd(first, starts) } } });
  }
  return kept.flatMap((i) => (row.has(i) ? [row.get(i)!] : []));
}

/** One leaf window of a query (tm_events T2). `complete`: every page arrived and the API total is under the cap. `capped`: every page
 *  arrived but the window still reaches the deep-paging cap. `failed`: a page did not arrive, or (T4-SW) the pages arrived short of
 *  page.totalElements (tmWindowShort); its `events` are what the window's pages returned (the build keeps them as before; the ingest never writes them). `from` null = the first window ("now"). */
export interface TmWindowResult { from: string | null; to: string; status: 'complete' | 'capped' | 'failed'; total: number | null; events: RawTicketmasterEvent[] }

export type TmRunOutcome = 'complete' | 'partial' | 'failed';
export type TmStopReason = '429' | '5xx' | 'network' | 'quota' | 'capped' | 'short' | 'other';

/** T4-SW (owner 2026-12-16): a leaf window whose pages delivered fewer events than its own page.totalElements by more than
 *  max(5, 1 % of totalElements) did not arrive whole. Glasgow run 13 (15 Dec 11:00) stored 1516 of 1532 and was marked complete:
 *  events that never arrived would have read as cancelled. `received` counts every event the window's pages returned. */
export function tmWindowShort(received: number, total: number | null): boolean {
  if (total === null) return false;
  return received < total - Math.max(5, total * 0.01);
}

/** What one Discovery query returned, per window, with the run's coverage (design: .claude/specs/tm-events-design.md). */
export interface TmRawRun {
  startedAt: string;
  finishedAt: string;
  horizonDays: number;
  horizonEnd: string;
  /** Start of the first window that failed or stayed capped (or where the run stopped), else horizonEnd; null when not even the first
   *  window completed uncapped. startedAt when the run as a whole arrived short but no window did (T4-SW run level). */
  coveredUntil: string | null;
  outcome: TmRunOutcome;
  stopReason: TmStopReason | null;
  windows: number;
  cappedWindows: number;
  calls: number;
  apiTotal: number | null;
  /** Every unique event received, failed windows' earlier pages included (what source "api" has always shown). */
  all: RawTicketmasterEvent[];
  rawReceived: number;
  windowResults: TmWindowResult[];
  horizon: TicketmasterHorizon;
}

/** Thrown inside fetchTicketmasterRaw() after an HTTP error has been reported, to stop asking further windows. */
class WindowStop extends Error {}

/**
 * The Discovery query itself (network, windows, retries; tm_events T2 split it out of fetchTicketmasterEvents). `mode` 'build' behaves
 * exactly as the build always has: a persistent 429, or a 5xx/network/other error before any event, throws TicketmasterRateLimited /
 * TicketmasterFetchFailed so the build fails. `mode` 'ingest' (scripts/tm-fetch.ts) never throws for those: the stop is recorded in
 * outcome/stopReason/coveredUntil and the ingest stores what complete windows returned.
 */
export async function fetchTicketmasterRaw(
  latitude: number,
  longitude: number,
  radiusMiles: number,
  o: { apiKey: string; horizonDays?: number; now?: Date; mode: 'build' | 'ingest' },
): Promise<TmRawRun> {
  const { apiKey, mode } = o;
  const geoLabel = `${latitude},${longitude} (${radiusMiles}mi)`;
  const startedAt = buildNow().toISOString();
  const horizonDays = o.horizonDays ?? TICKETMASTER_HORIZON_DAYS;
  const now = o.now ?? buildNow();
  const horizonEnd = new Date(now.getTime() + horizonDays * DAY_MS);
  const callsBefore = processCalls;
  const byId = new Map<string, RawTicketmasterEvent>();
  const stats = { raw: 0, total: 0, windows: 0, cappedWindows: 0, shortWindows: 0, completeRaw: 0, completeTotal: 0 };
  const leaves: TmWindowResult[] = [];
  let complete = true;
  let stopReason: TmStopReason | null = null;
  /** The window start of the request in flight: where the run stopped if it stops. undefined = no request yet. */
  let currentFrom: Date | null | undefined;
  const horizonOf = (raw: RawTicketmasterEvent[], total: number | null) =>
    ticketmasterHorizon(geoLabel, raw, total, { windows: stats.windows, cappedWindows: stats.cappedWindows, calls: processCalls - callsBefore, horizonDays, horizonEnd, complete: complete && stats.shortWindows === 0 });

  /** A 5xx/network error before any event arrived (owner 2026-12-12): the query would end with zero events because of an error, and
   *  publishing empty event pages is worse than serving yesterday's build -- fail the build, the previous deploy stays live. In the ingest
   *  the run is recorded as failed instead, and the build keeps serving earlier runs. */
  const failNoEvents = (what: string, detail: string): never => {
    if (mode === 'ingest') {
      console.error(`::error::[ticketmaster] Discovery API ${what} and no events received for ${geoLabel} -- the run is recorded without these windows; the build keeps serving earlier runs for their dates. ${detail}`);
      throw new WindowStop();
    }
    const msg = `[ticketmaster] Discovery API ${what} and no events received for ${geoLabel} -- failing the build so empty event pages are not deployed; the previous deploy stays live. ${detail}`;
    console.error(`::error::${msg}`);
    throw new TicketmasterFetchFailed(msg);
  };

  /** One page of one window. Throws WindowStop on an HTTP error (after its own warning line), so no further window is asked. */
  const fetchPage = async (from: Date | null, to: Date, page: number): Promise<DiscoveryApiResponse> => {
    currentFrom = from;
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
    // The first window has no lower bound, exactly like the unwindowed query before A2 (the API's own "not yet over" rule decides what
    // today still includes); every later window starts where the one before it ended (an event on the boundary is deduped by id).
    if (from) url.searchParams.set('startDateTime', discoveryDateTime(from));
    url.searchParams.set('endDateTime', discoveryDateTime(to));
    const where = `${geoLabel}, window ${from ? discoveryDateTime(from) : 'now'}..${discoveryDateTime(to)}, page ${page}`;

    // What is missing if this request finally fails: this window's remaining pages and every later window (they are not asked).
    const gap = `events from ${from ? discoveryDateTime(from) : 'now'} to ${discoveryDateTime(horizonEnd)} may be missing`;
    const continues = mode === 'ingest' ? 'the run is recorded as partial' : 'the build continues';

    // 429 (a collision with ANOTHER town's overlapping build can burst past the 2 req/sec ceiling, the 2026-09-08 incident), 5xx and
    // network errors: up to RETRY_MAX retries with exponential backoff + jitter or Retry-After (owner 2026-12-11; one fixed retry for 429
    // only before, none for the others). Each retry is its own ::warning:: line, so the failure mode is never silent. The daily limit
    // (TicketmasterQuotaStop) is thrown straight through: it made no request, a retry would not help.
    let res: Response | null = null;
    let networkError: unknown = null;
    for (let attempt = 0; ; attempt++) {
      try {
        res = await discoveryFetch(url.toString());
        networkError = null;
      } catch (err) {
        if (err instanceof TicketmasterQuotaStop) throw err;
        res = null;
        networkError = err;
      }
      const failure = networkError !== null
        ? `network error (${networkError instanceof Error ? networkError.message : String(networkError)})`
        : res!.status === 429 ? 'rate-limited (HTTP 429)' : res!.status >= 500 ? `server error (HTTP ${res!.status})` : null;
      if (failure === null || attempt >= RETRY_MAX) break;
      const retryAfter = res?.headers?.get?.('retry-after') ?? null;
      const wait = retryDelayMs(attempt + 1, retryAfter, Math.random(), Date.now(), retryBaseMs);
      console.warn(`::warning::[ticketmaster] Discovery API ${failure} for ${where} -- retry ${attempt + 1} of ${RETRY_MAX} in ${wait} ms${retryAfter ? ` (Retry-After: ${retryAfter})` : ''}.`);
      await sleep(wait);
    }

    if (networkError !== null) {
      stopReason = 'network';
      const detail = networkError instanceof Error ? networkError.message : String(networkError);
      if (byId.size === 0) failNoEvents(`network error for ${where} after ${RETRY_MAX} retries`, detail);
      // Partial loss (owner 2026-12-12): keep what earlier pages/windows returned, the build goes on, ::error:: with the range.
      console.error(`::error::[ticketmaster] Discovery API network error for ${where} after ${RETRY_MAX} retries -- ${gap}; keeping ${byId.size} event(s) from earlier pages, ${continues}. ${detail}`);
      throw new WindowStop();
    }
    res = res!;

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
        stopReason = 'other';
        // 401/403 specifically means the key WAS sent but Discovery API
        // rejected it (wrong, revoked, or rotated) -- a different and,
        // before this, equally silent failure mode from a key that never
        // arrived at all.
        console.warn(`::warning::[ticketmaster] Discovery API auth error (HTTP ${res.status}) for ${where} -- the key was sent but rejected. Check that TICKETMASTER_API_KEY is set correctly and hasn't been revoked or rotated. ${bodySnippet}`);
      } else if (res.status === 429) {
        stopReason = '429';
        if (mode === 'ingest') {
          console.error(`::error::[ticketmaster] Discovery API still rate-limited (HTTP 429) for ${where} after ${RETRY_MAX} retries -- ${gap}; the run is recorded without this window, the build keeps serving earlier runs for its dates. ${bodySnippet}`);
          throw new WindowStop();
        }
        const msg = `[ticketmaster] Discovery API still rate-limited (HTTP 429) for ${where} after ${RETRY_MAX} retries -- failing the build so a partial event list (${byId.size} event(s) from earlier pages) is not deployed; the previous deploy stays live. ${bodySnippet}`;
        console.error(`::error::${msg}`);
        throw new TicketmasterRateLimited(msg);
      } else if (res.status >= 500) {
        stopReason = '5xx';
        if (byId.size === 0) failNoEvents(`server error (HTTP ${res.status}) for ${where} after ${RETRY_MAX} retries`, bodySnippet);
        // Partial loss: stop, keep what earlier pages returned, the build goes on, ::error:: with the range.
        console.error(`::error::[ticketmaster] Discovery API server error (HTTP ${res.status}) for ${where} after ${RETRY_MAX} retries -- ${gap}; keeping ${byId.size} event(s) from earlier pages, ${continues}. ${bodySnippet}`);
      } else {
        stopReason = 'other';
        console.warn(`::warning::[ticketmaster] Discovery API returned HTTP ${res.status} for ${where} -- stopping, returning what was fetched so far (${byId.size} event(s) from earlier pages). ${bodySnippet}`);
      }
      throw new WindowStop();
    }
    return (await res.json()) as DiscoveryApiResponse;
  };

  /** Multi-authority A2 (owner 2026-12-11): a window whose total reaches the deep-paging cap is split in half and both halves are asked
   *  again, recursively, so no fixed window size per city. Only a window shorter than MIN_WINDOW_MS (or past MAX_WINDOWS) that still
   *  reaches the cap is kept as it is and counted as capped. */
  const fetchWindow = async (from: Date | null, to: Date): Promise<void> => {
    const first = await fetchPage(from, to, 0);
    const total = typeof first.page?.totalElements === 'number' ? first.page.totalElements : null;
    const fromMs = (from ?? now).getTime();
    const span = to.getTime() - fromMs;
    if (total !== null && total >= DEEP_PAGING_CAP && span > MIN_WINDOW_MS && stats.windows + 2 <= MAX_WINDOWS) {
      const mid = new Date(Math.floor((fromMs + span / 2) / 1000) * 1000);
      await fetchWindow(from, mid);
      await fetchWindow(mid, to);
      return;
    }
    stats.windows++;
    stats.total += total ?? 0;
    // Recorded as failed until its last page arrived (design rule 1: only a whole window is ever written).
    const leaf: TmWindowResult = { from: from ? from.toISOString() : null, to: to.toISOString(), status: 'failed', total, events: [] };
    leaves.push(leaf);
    const keep = (events: RawTicketmasterEvent[]) => {
      stats.raw += events.length;
      for (const e of events) {
        if (!e?.id) continue;
        leaf.events.push(e);
        if (!byId.has(e.id)) byId.set(e.id, e);
      }
    };
    keep(first._embedded?.events ?? []);
    let got = first._embedded?.events?.length ?? 0;
    const totalPages = first.page?.totalPages ?? 1;
    for (let page = 1; page < Math.min(totalPages, MAX_PAGES); page++) {
      const body = await fetchPage(from, to, page);
      keep(body._embedded?.events ?? []);
      got += body._embedded?.events?.length ?? 0;
    }
    if (total !== null && total >= DEEP_PAGING_CAP) {
      stats.cappedWindows++;
      leaf.status = 'capped';
      console.warn(`::warning::[ticketmaster] ${geoLabel}: window ${from ? discoveryDateTime(from) : 'now'}..${discoveryDateTime(to)} still has ${total} events at the API and cannot be split further (${got} received)`);
    } else if (tmWindowShort(got, total)) {
      // T4-SW: the window is not complete (design rule 1: the ingest writes nothing from it, coverage stops at its start). The build
      // (source "api") keeps what arrived, as for any failed window, and the horizon line says INCOMPLETE.
      stats.shortWindows++;
      leaf.status = 'failed';
      console.warn(`::warning::[ticketmaster] ${geoLabel}: window ${from ? discoveryDateTime(from) : 'now'}..${discoveryDateTime(to)} delivered ${got} of the ${total} events the API counts (short by more than max(5, 1%)) -- not complete; ${mode === 'ingest' ? 'nothing written from it, coverage stops at its start' : 'the build keeps what arrived'}`);
    } else {
      leaf.status = 'complete';
      stats.completeRaw += got;
      stats.completeTotal += total ?? 0;
    }
  };

  try {
    await fetchWindow(null, horizonEnd);
  } catch (err) {
    complete = false;
    if (err instanceof TicketmasterRateLimited || err instanceof TicketmasterFetchFailed) {
      // The failures that fail the build (owner 2026-12-11/12): the horizon line still records the incomplete query first.
      reportHorizon(horizonOf([...byId.values()], null));
      throw err;
    } else if (err instanceof WindowStop) {
      // already reported by fetchPage()
    } else if (err instanceof TicketmasterQuotaStop) {
      stopReason = 'quota';
      // The daily limit: no request was made. Like an HTTP error mid-way, keep what earlier pages already returned.
      console.warn(`::warning::[ticketmaster] daily call limit (${DAILY_CALL_LIMIT}) reached for ${geoLabel}: ${err.message} -- not calling the Discovery API, returning ${byId.size} event(s) from earlier pages.`);
    } else {
      stopReason = 'other';
      // Anything else (e.g. a response body cut off mid-read): the same rule as a network error (owner 2026-12-12).
      const detail = err instanceof Error ? err.message : String(err);
      if (byId.size === 0 && mode === 'build') {
        const msg = `[ticketmaster] fetch failed for ${geoLabel} and no events received -- failing the build so empty event pages are not deployed; the previous deploy stays live. ${detail}`;
        console.error(`::error::${msg}`);
        reportHorizon(horizonOf([], null));
        throw new TicketmasterFetchFailed(msg);
      }
      console.error(`::error::[ticketmaster] fetch failed for ${geoLabel} -- later events may be missing; keeping ${byId.size} event(s) from earlier pages, ${mode === 'ingest' ? 'the run is recorded as partial' : 'the build continues'}. ${detail}`);
    }
  }

  // Coverage (design "Fallback per window"): windows run in date order, so coverage is the prefix up to the first window that failed or
  // stayed capped, or up to where the run stopped. A gap at the first window (no lower bound) leaves nothing covered: null.
  const gap = leaves.find((l) => l.status !== 'complete');
  let gapFrom: string | null | undefined = gap ? gap.from : undefined;
  if (gapFrom === undefined && !complete) gapFrom = currentFrom === undefined || currentFrom === null ? null : currentFrom.toISOString();
  let coveredUntil = gapFrom === undefined ? horizonEnd.toISOString() : gapFrom;
  // T4-SW run level (owner 2026-12-16): a loss spread over windows can stay inside every window's own tolerance (7/4/5 on 700/400/432)
  // and still be short of the run's total by more than max(5, 1%). Nothing says which dates lost events, so the run covers nothing past
  // its own start: complete windows are still upserted, but no stored event is read as cancelled because of this run.
  // Summed over the windows marked complete only: a capped window is short of its total by design and already stops coverage.
  const runShort = complete && stats.shortWindows === 0 && tmWindowShort(stats.completeRaw, stats.completeTotal);
  if (runShort) {
    stats.shortWindows++;
    coveredUntil = startedAt;
    console.warn(`::warning::[ticketmaster] ${geoLabel}: the complete windows delivered ${stats.completeRaw} of the ${stats.completeTotal} events the API counts for them (short by more than max(5, 1%), though no single window was) -- not complete; ${mode === 'ingest' ? 'complete windows are upserted, coverage ends at the run start, nothing is dropped' : 'the build keeps what arrived'}`);
  }
  const written = leaves.some((l) => l.status !== 'failed');
  const incomplete = !complete || stats.shortWindows > 0;
  const outcome: TmRunOutcome = incomplete && !written ? 'failed' : incomplete || stats.cappedWindows > 0 ? 'partial' : 'complete';
  const all = [...byId.values()];
  return {
    startedAt, finishedAt: buildNow().toISOString(), horizonDays, horizonEnd: horizonEnd.toISOString(), coveredUntil, outcome,
    stopReason: stopReason ?? (stats.cappedWindows > 0 ? 'capped' : stats.shortWindows > 0 ? 'short' : null),
    windows: stats.windows, cappedWindows: stats.cappedWindows, calls: processCalls - callsBefore,
    apiTotal: complete || stats.windows > 0 ? stats.total : null,
    all, rawReceived: stats.raw, windowResults: leaves,
    horizon: horizonOf(all, complete || stats.windows > 0 ? stats.total : null),
  };
}

/** The town's one query key: `lat,lon,radius,horizonDays`, the build's cache key and tm_events.query_key (tm_events T2). */
export function ticketmasterQueryKey(latitude: number, longitude: number, radiusMiles: number, horizonDays = TICKETMASTER_HORIZON_DAYS): string {
  return `${latitude},${longitude},${radiusMiles},${horizonDays}`;
}

export { reportHorizon };

/** Discovery API's date-time format: ISO 8601 UTC without milliseconds (`2026-12-11T20:00:00Z`). */
export function discoveryDateTime(d: Date): string {
  return d.toISOString().replace(/\.\d{3}Z$/, 'Z');
}

/** How many of one query's unique raw events lie within a smaller radius by the API's own venue distance (owner 2026-12-11: Broomfield's
 *  25 mi query vs the pre-A2 20 mi query's 1,566 raw). No extra call: counted from the events already fetched. Events without a distance
 *  are counted separately, never guessed. */
export function innerRadiusLine(geoLabel: string, unique: RawTicketmasterEvent[], miles: number): string {
  let within = 0;
  let noDistance = 0;
  for (const e of unique) {
    const d = e._embedded?.venues?.[0]?.distance;
    if (typeof d !== 'number') noDistance++;
    else if (d <= miles) within++;
  }
  return `[ticketmaster] within ${miles} mi for ${geoLabel}: ${within} of ${unique.length} raw by the API's venue distance (${noDistance} without a distance)`;
}

/** UK venue postcodes this build saw that the postcode cache has never looked up (owner 2026-12-12: the cache refresh is automatic).
 *  When POSTCODES_WANTED_FILE is set (scripts/build_verify.sh sets it in CI) they are appended there, one per line, and the step after
 *  the build looks them up and stores them in postcode_lookups (scripts/refresh_postcode_authorities.py --from-file), so the next
 *  build has them. The build itself never writes to the database (build-write-gate.test.ts); a file it cannot write is a ::warning::.
 *  Returns the postcodes, sorted. */
export function reportUncachedVenuePostcodes(
  items: TicketmasterFeedItem[],
  cache?: Record<string, PostcodeAuthority>,
): string[] {
  const missing = new Set<string>();
  for (const i of items) {
    const e = i.ticketmasterEvent;
    if (e.venueCountryCode !== 'GB') continue;
    const pc = normalizePostcode(e.venuePostalCode);
    if (pc && !cachedPostcode(pc, cache)) missing.add(pc);
  }
  const out = [...missing].sort();
  if (out.length) console.log(`[postcodes] ${out.length} Ticketmaster venue postcode(s) not in the cache yet: ${out.join(', ')}`);
  const file = process.env.POSTCODES_WANTED_FILE;
  if (file && out.length) {
    try {
      appendFileSync(file, out.join('\n') + '\n');
    } catch (err) {
      console.warn(`::warning::[postcodes] could not write POSTCODES_WANTED_FILE: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
  return out;
}


/** Sanity filter on Ticketmaster's own venue geo (owner 2026-12-12): Glasgow's query returned Higginson Park (Pound Lane, Marlow,
 *  SL7 2AE, ~330 mi away) because Ticketmaster places it inside the radius. When a UK venue's postcode resolves through the postcode
 *  cache to coordinates more than 1.5x the query radius from the centre, its events are dropped from the site and one ::warning:: per
 *  venue names it and the distance. A venue whose postcode the cache cannot place (not looked up yet, unknown to postcodes.io, no
 *  centroid) is kept: the API matched it to the radius search, as before. UK only for now (postcode centroids); US sites could do the
 *  same with Ticketmaster's own venue coordinates (backlog). */
export function dropMisplacedVenues(
  items: TicketmasterFeedItem[],
  center: { latitude: number; longitude: number },
  queryRadiusMiles: number,
  cache?: Record<string, PostcodeAuthority>,
): TicketmasterFeedItem[] {
  const limit = VENUE_POSTCODE_MAX_RADIUS_FACTOR * queryRadiusMiles;
  const dropped = new Map<string, { venue: string; postcode: string; authority: string | null; miles: number; events: number }>();
  const kept = items.filter((i) => {
    const e = i.ticketmasterEvent;
    if (e.venueCountryCode !== 'GB') return true;
    const pc = normalizePostcode(e.venuePostalCode);
    const hit = cachedPostcode(pc, cache);
    if (!pc || hit?.lat == null || hit.lon == null) return true;
    const miles = haversineMiles(center.latitude, center.longitude, hit.lat, hit.lon);
    if (miles <= limit) return true;
    const key = `${e.venueId ?? e.venueName}|${pc}`;
    const d = dropped.get(key) ?? { venue: e.venueName ?? 'unnamed venue', postcode: pc, authority: hit.name, miles, events: 0 };
    d.events += 1;
    dropped.set(key, d);
    return false;
  });
  for (const d of dropped.values()) {
    console.warn(`::warning::[ticketmaster] dropped ${d.events} event(s) at ${d.venue} (${d.postcode}${d.authority ? `, ${d.authority}` : ''}): ${Math.round(d.miles)} mi from the center, more than ${VENUE_POSTCODE_MAX_RADIUS_FACTOR} x the ${queryRadiusMiles} mi query radius (postcode centroid; Ticketmaster's own venue geo puts it inside the radius).`);
  }
  return kept;
}

function haversineMiles(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const rad = Math.PI / 180;
  const a = Math.sin(((lat2 - lat1) * rad) / 2) ** 2 + Math.cos(lat1 * rad) * Math.cos(lat2 * rad) * Math.sin(((lon2 - lon1) * rad) / 2) ** 2;
  return 2 * 3958.8 * Math.asin(Math.sqrt(a));
}

/** Miles from the query centre for the radius filter: the API's own `distance` (in the request's unit, from the same latlong), else the
 *  venue's coordinates, else null (kept: the API matched it to the radius search). */
function milesFromCentre(e: TicketmasterEvent, lat: number, lon: number): number | null {
  if (e.venueDistanceMiles != null) return e.venueDistanceMiles;
  if (e.venueLatitude != null && e.venueLongitude != null) return haversineMiles(lat, lon, e.venueLatitude, e.venueLongitude);
  return null;
}

/** Memoizes fetchTicketmasterEvents() for the lifetime of one build process -- see fetchTicketmasterEvents()'s own module comment on the
 *  2026-09-08 production incident (several call sites each fetching fresh multiplied real Discovery API traffic per build). `astro build`
 *  runs as one Node process per town per build, so a module-level cache persists across every call site of that build and is discarded
 *  when the process exits. Caches the in-flight PROMISE, so two calls arriving before the first one resolves share one real fetch.
 *
 *  One query per town (multi-authority A2, owner 2026-12-11): the key is the town's centre, horizon and its LARGEST radius (What's On's
 *  `ticketmaster.radiusMiles` or "Big shows nearby"'s `bigShows.maxMiles`), and each caller gets that result filtered to its own radius.
 *  Before A2 Broomfield ran a 20 mi query for What's On and a separate 25 mi one for Big shows (added 2026-11-06, 9e7b83d4, cached by
 *  radius): every 20 mi event is also a 25 mi event, so the second query added nothing but calls once the windows split. */
const _eventsCache = new Map<string, Promise<TicketmasterFeedItem[]>>();
/** The same result before groupRepeatSlots: every slot its own listing (opts.perSlot). */
const _slotsCache = new Map<string, Promise<TicketmasterFeedItem[]>>();

/** Test-only -- clears the memoization cache so each test starts fresh
 *  instead of seeing a previous test's mocked result for the same
 *  coordinates. Never called from real page/build code. */
export function _resetTicketmasterCacheForTests(): void {
  _eventsCache.clear();
  _slotsCache.clear();
  _clubSlots.clear();
}

/** Venues whose postcode lies in the council next door: Heaton Park (M25 0EQ, Bury by its postcode) is Manchester's own park (owner 31 Dec 2026). */
const COUNCIL_OF_VENUE: Record<string, string> = { 'Heaton Park': 'Manchester' };

/** Greater Manchester is ten councils under one postal town: Old Trafford and Salford Community Stadium are "Manchester" to the seller. A venue in one of the
 *  town's own councils, by its postcode, is said to be there (owner 22 Dec 2026, M7a). A town of one council, and a venue outside them, stay as they are. */
export function withCouncils(items: TicketmasterFeedItem[], authorities: string[] = [], cache?: Record<string, PostcodeAuthority>): TicketmasterFeedItem[] {
  if (authorities.length < 2) return items;
  const hits = items.map((i) => (i.ticketmasterEvent.venueCountryCode === 'GB' ? cachedPostcode(normalizePostcode(i.ticketmasterEvent.venuePostalCode), cache) : undefined));
  const council = (h: PostcodeAuthority | undefined) => (h?.gss && authorities.includes(h.gss) ? h.name : null);
  const names = new Set(hits.map(council).filter(Boolean));
  return items.map((i, n) => {
    const e = i.ticketmasterEvent;
    // A postcode postcodes.io does not know (M50 2AZ, The Lowry): the seller's town, when it is one of the councils.
    const name = COUNCIL_OF_VENUE[e.venueName ?? ''] ?? council(hits[n]) ?? (!hits[n]?.gss && e.venueCountryCode === 'GB' && names.has(e.venueCity) ? e.venueCity : null);
    return name ? { ...i, ticketmasterEvent: { ...e, venueCity: name, venuePostTown: e.venueCity } } : i;
  });
}
/** Where a listing's venue is, in words: "In Salford" by its council, else "In <town>" or the distance. */
export const venuePlaceLabel = (e: Pick<TicketmasterEvent, 'venueCity' | 'venuePostTown' | 'venueDistanceMiles'>, cityName: string): string | null =>
  (e.venuePostTown !== undefined && e.venueCity ? `In ${e.venueCity}` : distanceLabel(e.venueDistanceMiles, cityName));

/** SiteConfig.ticketmaster.placeholderPoints: map points Ticketmaster gives several venues of one town instead of their own. Such a point says
 *  nothing about where the venue is, so it is taken away and the venue's own city speaks (lib/place-locality.ts). Its distance stays. */
export function withoutPlaceholderPoints(items: TicketmasterFeedItem[], points: { lat: number; lon: number }[] = []): TicketmasterFeedItem[] {
  if (points.length === 0) return items;
  return items.map((i) => (points.some((p) => p.lat === i.ticketmasterEvent.venueLatitude && p.lon === i.ticketmasterEvent.venueLongitude)
    ? { ...i, ticketmasterEvent: { ...i.ticketmasterEvent, venueLatitude: null, venueLongitude: null } } : i));
}

/** "640 West Cermak Rd" and "640 W Cermak Road" -> "640 w cermak". */
const streetKey = (a: string | null) => (a ?? '').toLowerCase().replace(/[^a-z0-9 ]+/g, ' ').replace(/\b(north|south|east|west)\b/g, (w) => w[0]).replace(/\s+/g, ' ').trim();
/** SiteConfig.ticketmaster.venuePoints: the building's own point where Ticketmaster gives the middle of the postcode (owner 26 Dec 2026: Radius, 640 W
 *  Cermak Rd, stood in Near South Side with every other venue of 60616). By street address, so a venue's second id has it too. */
export function withVenuePoints(items: TicketmasterFeedItem[], points: { street: string; lat: number; lon: number }[] = [], center?: { latitude: number; longitude: number }): TicketmasterFeedItem[] {
  if (points.length === 0) return items;
  return items.map((i) => {
    const street = streetKey(i.ticketmasterEvent.venueAddress);
    const p = points.find((x) => `${street} `.startsWith(`${streetKey(x.street)} `));
    return p ? { ...i, ticketmasterEvent: { ...i.ticketmasterEvent, venueLatitude: p.lat, venueLongitude: p.lon,
      venueDistanceMiles: center ? haversineMiles(center.latitude, center.longitude, p.lat, p.lon) : i.ticketmasterEvent.venueDistanceMiles } } : i;
  });
}

type TownTicketmasterConfig = {
  inTown?: { authorities?: string[] };
  /** The town's IANA zone: source "db" needs it for date-only events (shown all of their local day); every SiteConfig has one. */
  timezone?: string;
  ticketmaster?: { enabled: boolean; latitude: number; longitude: number; radiusMiles: number; source?: 'api' | 'db'; groupRepeats?: boolean; oneRowPerDay?: boolean; placeholderPoints?: { lat: number; lon: number }[]; venuePoints?: { street: string; lat: number; lon: number }[] };
  bigShows?: { enabled: boolean; maxMiles: number };
  /** A town with a venue register: its start times go before Ticketmaster's door times (lib/register-times.ts). */
  townId?: string;
  cityName?: string;
  eveningLayer?: { register?: boolean };
  clubCalendars?: { stateCode: string };
  smallSports?: { stateCode: string };
};

/** The radius the town's one query uses: the largest any caller of this town asks for. */
export function townFetchRadiusMiles(siteConfig: TownTicketmasterConfig, wanted?: number): number {
  const tm = siteConfig.ticketmaster!;
  return Math.max(tm.radiusMiles, siteConfig.bigShows?.enabled ? siteConfig.bigShows.maxMiles : 0, wanted ?? 0);
}

/** "Sold out" where the venue's own page says it and the ticket listing does not (config/new-year/facts.ts soldOut, Dec 31 of that season; Whethan,
 *  Navy Pier). On the listing itself, so every page has it (owner 26 Dec 2026: /new-year/ said it, /whats-on/ did not). */
export function withKnownSoldOut(items: TicketmasterFeedItem[], townId?: string): TicketmasterFeedItem[] {
  const known = NEW_YEAR_FACTS.filter((f) => f.townId === townId).flatMap((f) => f.soldOut.map((s) => ({ ...s, day: `${f.year}-12-31` })));
  if (known.length === 0) return items;
  return items.map((i) => {
    const e = i.ticketmasterEvent;
    return known.some((s) => s.day === e.localDate && s.title === e.title && s.venue === e.venueName) ? { ...i, ticketmasterEvent: { ...e, soldOut: true as const } } : i;
  });
}

/** The listings with the venue register's start where Ticketmaster gives the doors. Imported when needed: the register's rule reads this module. */
async function startsFromRegister(items: TicketmasterFeedItem[], town: TownTicketmasterConfig): Promise<TicketmasterFeedItem[]> {
  if (!town.eveningLayer?.register || !town.townId || !town.timezone) return items;
  const [{ withRegisterTimes }, { getEveningRegister }] = await Promise.all([import('./register-times'), import('./db')]);
  return withRegisterTimes(items, await getEveningRegister(), { townId: town.townId, cityName: town.cityName ?? '', timezone: town.timezone }, buildNow());
}

/** The actual "is this reachable from a real page" gate: checks
 *  `siteConfig.ticketmaster?.enabled` BEFORE doing anything else -- no
 *  network call, no API key read, just an immediate `[]` when disabled.
 *  `radiusMiles` defaults to the town's What's On radius; "Big shows nearby" passes its own. */
export async function getTicketmasterEventsForTown(
  siteConfig: TownTicketmasterConfig,
  opts: { includeSports?: boolean; radiusMiles?: number; /** Every date and time as its own listing, before groupRepeats folds a run into its next slot: for a page about given days (/new-year/). */ perSlot?: boolean;
    /** With the clubs' own calendars (lib/club-shows.ts): the pages the owner named, in a town that has them. */ clubs?: boolean } = {},
): Promise<TicketmasterFeedItem[]> {
  // TEMPORARY diagnostic (2026-09-08, "zero Ticketmaster log lines in production" investigation): is this function reached at all during a
  // real build? Remove once the real cause is confirmed.
  console.log(`::notice::[ticketmaster] getTicketmasterEventsForTown() entered -- ticketmaster.enabled=${siteConfig.ticketmaster?.enabled ?? 'undefined (no ticketmaster config on this siteConfig)'}`);
  if (!siteConfig.ticketmaster?.enabled) return [];
  const { latitude, longitude } = siteConfig.ticketmaster;
  const wanted = opts.radiusMiles ?? siteConfig.ticketmaster.radiusMiles;
  const fetchRadius = townFetchRadiusMiles(siteConfig, wanted);
  const cacheKey = ticketmasterQueryKey(latitude, longitude, fetchRadius);
  let cached = _eventsCache.get(cacheKey);
  if (!cached) {
    // One real fetch per build, sport included; callers that do not want sport (What's On, /today) filter it out of the shared result.
    // The town's What's On radius, when the query is wider: logged for comparison with the old separate 20 mi query (no extra call).
    const inner = siteConfig.ticketmaster.radiusMiles < fetchRadius ? siteConfig.ticketmaster.radiusMiles : undefined;
    // tm_events T2: source "db" reads what the scrape-time ingest stored under the same key; "api" (default) fetches as before.
    const items = siteConfig.ticketmaster.source === 'db'
      ? readTicketmasterFromStore(cacheKey, siteConfig.timezone, inner)
      : fetchTicketmasterEvents(latitude, longitude, fetchRadius, { includeSports: true, countWithinMiles: inner });
    const group = siteConfig.ticketmaster.groupRepeats === true;
    const slots = items
      .then((items) => { reportUncachedVenuePostcodes(items); return dropMisplacedVenues(withVenuePoints(withoutPlaceholderPoints(items, siteConfig.ticketmaster!.placeholderPoints), siteConfig.ticketmaster!.venuePoints, { latitude, longitude }), { latitude, longitude }, fetchRadius); })
      .then((items) => withCouncils(items, siteConfig.inTown?.authorities))
      .then((items) => (siteConfig.ticketmaster!.oneRowPerDay ? oneRowPerDay(items) : items))
      .then((items) => withKnownSoldOut(items, siteConfig.townId))
      .then(async (items) => (await import('./venue-shows')).withVenueShows(items, { townId: siteConfig.townId, timezone: siteConfig.timezone, center: { latitude, longitude } }, buildNow()))
      .then((items) => startsFromRegister(items, siteConfig));
    _slotsCache.set(cacheKey, slots);
    cached = slots
      .then((items) => {
        if (!group) return items;
        const grouped = groupRepeatSlots(items);
        console.log(`[ticketmaster] groupRepeats: ${items.length} listing(s) -> ${grouped.length} (A9 C3: same title at the same venue = one listing)`);
        return grouped;
      });
    _eventsCache.set(cacheKey, cached);
  }
  const all = opts.clubs && siteConfig.clubCalendars ? await withClubs(cacheKey, siteConfig, opts.perSlot === true) : await (opts.perSlot ? _slotsCache.get(cacheKey)! : cached);
  const inRadius = wanted >= fetchRadius ? all : all.filter((i) => {
    const miles = milesFromCentre(i.ticketmasterEvent, latitude, longitude);
    return miles == null || miles <= wanted;
  });
  return opts.includeSports ? inRadius : inRadius.filter((i) => i.ticketmasterEvent.segment !== 'Sports');
}

const _clubSlots = new Map<string, Promise<TicketmasterFeedItem[]>>();
/** The town's slots with the clubs' own shows, read once per build; folded unless the page wants every night. */
async function withClubs(cacheKey: string, town: TownTicketmasterConfig, perSlot: boolean): Promise<TicketmasterFeedItem[]> {
  let slots = _clubSlots.get(cacheKey);
  if (!slots) {
    slots = (async () => {
      const [{ withClubShows }, { clubVenues }, { getClubRows }, tm] = await Promise.all([import('./club-shows'), import('./register-venues'), import('./db'), _slotsCache.get(cacheKey)!]);
      const { latitude, longitude } = town.ticketmaster!;
      const derby = town.smallSports ? await (await import('./small-sports-page')).derbyListings() : []; // owner 28 Dec 2026
      const out = withClubShows([...tm, ...derby], await getClubRows(), clubVenues(town.townId!), { cityName: town.cityName!, stateCode: town.clubCalendars!.stateCode, timezone: town.timezone!, center: { latitude, longitude } }, buildNow());
      console.log(`[clubs] ${out.length - tm.length} evening(s) from the clubs' own calendars (${derby.length} roller derby) beside ${tm.length} Ticketmaster listing(s)`);
      return out;
    })();
    _clubSlots.set(cacheKey, slots);
  }
  const all = await slots;
  return perSlot || town.ticketmaster?.groupRepeats !== true ? all : groupRepeatSlots(all);
}

/** Source "db" (tm_events T2): the stored rows for this query_key through the read rule (lib/ticketmaster-store.ts), then the same
 *  filters and normalization as a fetch. No Discovery call, no API key. The ::warning:: lines (staleness, recurring caps) go to the build
 *  log; a query_key with no run at all fails the build (TicketmasterStoreMissing). */
async function readTicketmasterFromStore(queryKey: string, timezone: string | undefined, countWithinMiles?: number): Promise<TicketmasterFeedItem[]> {
  if (!timezone) throw new Error(`[ticketmaster] source "db" for ${queryKey} needs the town's timezone (date-only events stay until the end of their local day)`);
  const { getTicketmasterStore } = await import('./db');
  const { readTicketmasterStore, TicketmasterStoreMissing } = await import('./ticketmaster-store');
  const { runs, events } = await getTicketmasterStore(queryKey);
  let read;
  try {
    read = readTicketmasterStore(queryKey, runs, events, buildNow(), timezone);
  } catch (err) {
    if (err instanceof TicketmasterStoreMissing) console.error(`::error::${err.message}`);
    throw err;
  }
  for (const w of read.warnings) console.warn(w);
  console.log(read.summary);
  if (countWithinMiles != null) console.log(innerRadiusLine(queryKey, read.raw, countWithinMiles));
  reportStatuses(read.raw);
  return normalizeTicketmasterRaw(read.raw, { includeSports: true });
}
