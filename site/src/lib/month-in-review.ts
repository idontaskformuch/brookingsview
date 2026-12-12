/** Phase 8 ("Month in <Town>") -- build-time, no-AI monthly recap. Five
 *  structured-data modules (decisions, projects, home sales, events,
 *  traffic; jobs removed 4 dec, owner 4 dec (1)), each independently gated on whether its SOURCE actually
 *  covered the whole target month -- see .claude/phase8-research.md for
 *  the full data audit this is built from and owner approval's 8 numbered
 *  conditions (.claude/state.md).
 *
 *  COVERAGE RULE (owner condition 1): a module renders real numbers for a
 *  month only if its source was already active for the WHOLE month.
 *  Implemented uniformly for four of the five modules (decisions, projects,
 *  events, traffic) as: compare the EARLIEST row ever recorded for
 *  this town+module (its global "first seen" floor) against the target
 *  month's start --
 *    floor < monthStart         -> 'full'    (source was already running)
 *    monthStart <= floor < end  -> 'partial' (this IS the source's start
 *                                   month -- show the real, partial count,
 *                                   disclosed via "(data from <date>)")
 *    floor >= monthEnd, or null -> 'none'    (nothing yet -- module omitted)
 *  Home sales is the one deliberate exception -- see buildSalesModule()'s
 *  own comment for why a generic floor-date rule doesn't fit a quarterly,
 *  occasionally-gappy county import the way it fits an always-on scraper.
 *
 *  The month is the town's LOCAL calendar month (audit Fas 7a): every
 *  module fetches lib/month-gate.mjs's widened monthQueryWindow() and keeps
 *  the rows rowsInMonth() accepts, and the coverage floor is compared by
 *  local month the same way (floorStatus()).
 *
 *  NOINDEX GATE (Fas 7a, owner 2026-11-17, replaces "status != none"): a
 *  module counts toward MIN_MODULES_FOR_INDEX only when its rows in the
 *  month, before classification, reach MONTH_GATE_MINIMUMS -- see
 *  lib/month-gate.mjs, which astro.config.mjs's sitemap filter calls too.
 *  Each module below carries that number as `gateCount`.
 */
import {
  TOWN_ID,
  getMeetingDecisionsInMonth, getMeetingDecisionsFirstEverDate,
  getProjectUpdatesInMonth, getProjectUpdatesFirstEntryDate,
  getPropertySalesInMonth, getMostRecentPropertySaleDate,
  getEventStoriesOccurringBetween, getEarliestPublishedDate,
  getTrafficIncidentsFirstSeenInMonth, getTrafficIncidentsFirstEverSeen,
  getFacilities, formatPrice, calendarDateParts,
} from './db';
import { classifyTrafficIncident } from './traffic';
import { classifyEventLocality, type FeedItem } from './events';
import { isOutlierSale, PROPERTY_SALES_SOURCE_NAME } from './home-sales';
import {
  MONTH_IN_REVIEW_START, monthQueryWindow, monthsFromStart, rowsInMonth, gateCount, floorStatus,
  clearedModuleCount as gateClearedModuleCount, clearedModuleKinds, type ModuleStatus,
} from './month-gate.mjs';
import { buildNow } from './build-clock.mjs';
import { siteThresholds } from './thresholds.mjs';

/** A month page is indexable from this many cleared modules (month.minModules, lib/thresholds.mjs). */
const MIN_MODULES_FOR_INDEX = siteThresholds().month.minModules;

export type { ModuleStatus };
export { MONTH_IN_REVIEW_START, MIN_MODULES_FOR_INDEX, clearedModuleKinds };

/** The town + month every module is built for. */
export interface MonthContext {
  year: number;
  month: number;
  timezone: string;
  meetingsHaveTime: boolean;
}

export function monthSlug(year: number, month: number): string {
  return `${year}-${String(month).padStart(2, '0')}`;
}

export function parseMonthSlug(slug: string): { year: number; month: number } | null {
  const match = /^(\d{4})-(\d{2})$/.exec(slug);
  if (!match) return null;
  const month = Number(match[2]);
  if (month < 1 || month > 12) return null;
  return { year: Number(match[1]), month };
}

export function monthLabel(year: number, month: number): string {
  return new Intl.DateTimeFormat('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' })
    .format(new Date(Date.UTC(year, month - 1, 1)));
}

function formatDisclosureDate(value: string): string {
  const { y, m, d } = calendarDateParts(value)!;
  return new Intl.DateTimeFormat('en-US', { month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC' })
    .format(new Date(Date.UTC(y, m, d)));
}

/** Every month for this town, newest first -- from MONTH_IN_REVIEW_START
 *  through the latest COMPLETE month (lib/month-gate.mjs monthsFromStart(),
 *  the same list astro.config.mjs's sitemap filter walks). Each one gets a
 *  page; the gate only decides noindex (owner 2026-11-17). Empty for a
 *  town with no start entry (owner condition 6). */
export function listEligibleMonths(townId: string, timezone: string, now: Date = buildNow()): { year: number; month: number }[] {
  return monthsFromStart(townId, timezone, now).reverse();
}

interface Coverage {
  status: ModuleStatus;
  firstEverDate: string | null; // set only when status === 'partial', for the "(data from <date>)" disclosure
}

/** Shared coverage test for the four modules that use the "global first-
 *  seen floor" rule -- see this file's own module doc. Home sales does not
 *  use this (see buildSalesModule()). */
function coverageFromFloor(kind: 'decisions' | 'projects' | 'events' | 'traffic', firstEverDate: string | null, ctx: MonthContext): Coverage {
  const status = floorStatus(kind, firstEverDate, ctx.year, ctx.month, ctx.timezone, ctx.meetingsHaveTime);
  return { status, firstEverDate: status === 'partial' ? firstEverDate : null };
}

function pluralize(n: number, word: string, pluralWord = `${word}s`): string {
  return n === 1 ? word : pluralWord;
}

// ---------------------------------------------------------------------------
// Decisions
// ---------------------------------------------------------------------------

export interface DecisionsModule {
  status: ModuleStatus;
  firstEverDate: string | null;
  total: number;
  approved: number;
  denied: number;
  continued: number;
  gateCount: number;
}

export async function buildDecisionsModule(ctx: MonthContext): Promise<DecisionsModule> {
  const { start, end } = monthQueryWindow(ctx.year, ctx.month);
  const [windowRows, firstEverDate] = await Promise.all([
    getMeetingDecisionsInMonth(start, end),
    getMeetingDecisionsFirstEverDate(),
  ]);
  const rows = rowsInMonth('decisions', windowRows, ctx.year, ctx.month, ctx.timezone, ctx.meetingsHaveTime);
  const coverage = coverageFromFloor('decisions', firstEverDate, ctx);
  const nonPending = rows.filter((r) => r.outcome !== 'pending');
  return {
    status: coverage.status,
    firstEverDate: coverage.firstEverDate,
    gateCount: gateCount('decisions', rows), // pending included: the gate counts before the outcome split
    total: nonPending.length,
    approved: nonPending.filter((r) => r.outcome === 'approved').length,
    denied: nonPending.filter((r) => r.outcome === 'denied').length,
    continued: nonPending.filter((r) => r.outcome === 'continued').length,
  };
}

// Owner feedback (2026-10-14): describe OUR coverage and the source, not
// the city itself -- every sentence below names the source (our own
// coverage on {siteName}, or an external named source) as the actor,
// with the city/month as location/time context only.
export function decisionsSentence(mod: DecisionsModule, label: string, cityName: string, siteName: string): string | null {
  if (mod.status === 'none') return null;
  const note = mod.status === 'partial' ? ` (data from ${formatDisclosureDate(mod.firstEverDate!)})` : '';
  if (mod.total === 0) return `No council or commission decisions in ${cityName} were covered on ${siteName} in ${label}${note}.`;
  return `${mod.total} council and commission ${pluralize(mod.total, 'decision')} in ${cityName} were covered on ${siteName} in ${label}${note}: `
    + `${mod.approved} approved, ${mod.denied} denied, ${mod.continued} continued.`;
}

// ---------------------------------------------------------------------------
// Projects
// ---------------------------------------------------------------------------

export interface ProjectsModule {
  status: ModuleStatus;
  firstEverDate: string | null;
  count: number;
  gateCount: number;
}

export async function buildProjectsModule(ctx: MonthContext): Promise<ProjectsModule> {
  const { start, end } = monthQueryWindow(ctx.year, ctx.month);
  const [windowRows, firstEverDate] = await Promise.all([
    getProjectUpdatesInMonth(start, end),
    getProjectUpdatesFirstEntryDate(),
  ]);
  const rows = rowsInMonth('projects', windowRows, ctx.year, ctx.month, ctx.timezone, ctx.meetingsHaveTime);
  const coverage = coverageFromFloor('projects', firstEverDate, ctx);
  const count = gateCount('projects', rows); // distinct projects, same number the sentence shows
  return {
    status: coverage.status,
    firstEverDate: coverage.firstEverDate,
    count,
    gateCount: count,
  };
}

export function projectsSentence(mod: ProjectsModule, label: string, cityName: string, siteName: string): string | null {
  if (mod.status === 'none') return null;
  const note = mod.status === 'partial' ? ` (data from ${formatDisclosureDate(mod.firstEverDate!)})` : '';
  if (mod.count === 0) return `No tracked development projects in ${cityName} were updated on ${siteName} in ${label}${note}.`;
  return `${mod.count} tracked development ${pluralize(mod.count, 'project')} in ${cityName} were updated on ${siteName} in ${label}${note}.`;
}

// ---------------------------------------------------------------------------
// Home sales
// ---------------------------------------------------------------------------

// Matches ai_pipeline/home_sales_digest.py's SMALL_SAMPLE_THRESHOLD exactly
// -- a median of fewer than this many priced sales is noise, not insight. Market-specific: configs/<town>.json
// features.housing_market.small_sample (lib/thresholds.mjs housing); read when a month has sales, so a town without housing values
// builds as long as it has no sales rows.
export function salesSmallSampleThreshold(): number {
  const h = siteThresholds().housing;
  if (!h) throw new Error('month in review: sales rows but no housing_market values in configs/<town>.json (small_sample)');
  return h.smallSample;
}

export interface SalesModule {
  status: ModuleStatus;
  mostRecentSaleDate: string | null; // populated only when status === 'none', for a lag-disclosure fallback
  count: number;
  medianPrice: number | null;
  smallSample: boolean;
  gateCount: number;
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 !== 0 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

/** Home sales deliberately does NOT use coverageFromFloor(): property_sales
 *  is a quarterly, manually-reconciled county import that's already known
 *  to be gappy WITHIN its own history (research: "no Sep 2025 row at all"),
 *  not just thin at its very start -- a global first-ever-date floor would
 *  wrongly call every such gap "full coverage" just because the feed is old.
 *  Simpler, honest rule instead: a month with >=1 real row is 'full' (the
 *  county's own report, once it exists for a month, is treated as that
 *  month's real count -- same trust ai_pipeline/home_sales_digest.py
 *  already places in it); a month with zero rows is 'none' and omitted,
 *  whether that's a genuine reporting gap or data that hasn't arrived yet
 *  (the two are indistinguishable from this data alone, so neither is
 *  asserted). mostRecentSaleDate is returned anyway for an optional lag
 *  note, mirroring home-sales.astro's own disclosure. */
export async function buildSalesModule(ctx: MonthContext): Promise<SalesModule> {
  const { start, end } = monthQueryWindow(ctx.year, ctx.month);
  const [windowRows, mostRecent] = await Promise.all([
    getPropertySalesInMonth(start, end),
    getMostRecentPropertySaleDate(),
  ]);
  const rows = rowsInMonth('sales', windowRows, ctx.year, ctx.month, ctx.timezone, ctx.meetingsHaveTime);
  if (rows.length === 0) {
    return { status: 'none', mostRecentSaleDate: mostRecent, count: 0, medianPrice: null, smallSample: false, gateCount: 0 };
  }
  // Matches home_sales_digest.py's compute_stats(): the headline count
  // includes outliers (len(sales)); only the median excludes them.
  const priced = rows
    .map((r) => r.sale_price)
    .filter((p): p is number => p != null && !isOutlierSale(p));
  const smallSample = priced.length < salesSmallSampleThreshold();
  return {
    status: 'full',
    mostRecentSaleDate: null,
    count: rows.length,
    medianPrice: smallSample || priced.length === 0 ? null : median(priced),
    smallSample,
    gateCount: gateCount('sales', rows), // every row, outliers included, like the headline count
  };
}

export function salesSentence(mod: SalesModule, label: string, cityName: string): string | null {
  if (mod.status === 'none') return null; // owner condition 1: omit rather than guess at partial-month coverage
  let sentence = `${mod.count} home ${pluralize(mod.count, 'sale')} in ${cityName} were recorded in the ${PROPERTY_SALES_SOURCE_NAME} for ${label}`;
  if (mod.smallSample) {
    sentence += ', too few recorded sales to report a reliable median price';
  } else if (mod.medianPrice != null) {
    sentence += `; the median sale price was ${formatPrice(mod.medianPrice)}`;
  }
  return `${sentence}.`;
}

// ---------------------------------------------------------------------------
// Events
// ---------------------------------------------------------------------------

export interface EventsModule {
  status: ModuleStatus;
  firstEverDate: string | null;
  inTown: number;
  nearby: number;
  gateCount: number;
}

export async function buildEventsModule(
  ctx: MonthContext, townId: string, cityName: string, townCenter: { lat: number; lon: number },
): Promise<EventsModule> {
  const { start, end } = monthQueryWindow(ctx.year, ctx.month);
  const [windowEvents, facilities, firstEverDate] = await Promise.all([
    getEventStoriesOccurringBetween(start, end),
    getFacilities(),
    getEarliestPublishedDate(['event']),
  ]);
  const coverage = coverageFromFloor('events', firstEverDate, ctx);
  if (coverage.status === 'none') {
    return { status: 'none', firstEverDate: null, inTown: 0, nearby: 0, gateCount: 0 };
  }
  // Timezone-aware month bucketing, like events/past.astro's own
  // monthKey() -- occurs_at is a real instant, so a UTC calendar-date
  // bucket would misfile anything near local midnight (see that page's own
  // comment on the off-by-one-day bug this avoids).
  const inMonth = rowsInMonth('events', windowEvents, ctx.year, ctx.month, ctx.timezone, ctx.meetingsHaveTime);
  const localized = inMonth.map((story) => classifyEventLocality(
    { sourceKind: 'story', occurs_at: story.occurs_at, story } as FeedItem,
    facilities, townId, cityName, townCenter,
  ));
  return {
    status: coverage.status,
    firstEverDate: coverage.firstEverDate,
    gateCount: gateCount('events', inMonth), // before the in-town/nearby split
    inTown: localized.filter((l) => l.zone === 'in_town').length,
    nearby: localized.filter((l) => l.zone === 'nearby').length,
  };
}

export function eventsSentence(mod: EventsModule, label: string, cityName: string, siteName: string): string | null {
  if (mod.status === 'none') return null;
  const note = mod.status === 'partial' ? ` (data from ${formatDisclosureDate(mod.firstEverDate!)})` : '';
  const nearbyNote = mod.nearby > 0 ? ` (plus ${mod.nearby} more nearby)` : '';
  if (mod.inTown === 0) return `No events in ${cityName} were listed on ${siteName} in ${label}${note}${nearbyNote}.`;
  const verb = mod.inTown === 1 ? 'was' : 'were';
  return `${mod.inTown} ${pluralize(mod.inTown, 'event')} in ${cityName} ${verb} listed on ${siteName} in ${label}${note}${nearbyNote}.`;
}

// ---------------------------------------------------------------------------
// Traffic
// ---------------------------------------------------------------------------

export interface TrafficModule {
  status: ModuleStatus;
  firstEverDate: string | null;
  inTown: number;
  approach: number;
  gateCount: number;
}

/** Pure part of buildTrafficModule (testable without a DB): `windowRows` are the rows of monthQueryWindow(). */
export function trafficModuleFromRows(
  windowRows: (Parameters<typeof classifyTrafficIncident>[0] & { created_at?: string | Date })[],
  firstEverDate: string | null, ctx: MonthContext, townId: string,
  corridors: { label: string; numbers: string[] }[] | undefined, corridorMaxMiles: number | undefined,
): TrafficModule {
  const coverage = coverageFromFloor('traffic', firstEverDate, ctx);
  if (coverage.status === 'none') {
    return { status: 'none', firstEverDate: null, inTown: 0, approach: 0, gateCount: 0 };
  }
  const rows = rowsInMonth('traffic', windowRows, ctx.year, ctx.month, ctx.timezone, ctx.meetingsHaveTime);
  // Same classifyTrafficIncident() call, same corridors/maxMiles, as
  // traffic.astro -- owner condition 2 ("same boundary/corridor filters as
  // the traffic page"). Counting created_at (first-seen), not
  // last_seen_at, means a long-lived closure is counted once, in the
  // month it first appeared, never again in a later month it was still
  // being re-scraped.
  const classified = rows
    .map((r) => classifyTrafficIncident(r, townId, corridors, corridorMaxMiles))
    .filter((c): c is NonNullable<typeof c> => c !== null);
  return {
    status: coverage.status,
    firstEverDate: coverage.firstEverDate,
    // Owner 2026-11-17 (a): the rows the SQL gives for the month, before
    // classifyTrafficIncident() drops the ones outside town and corridors --
    // so a month can clear the gate while the sentence says "No traffic
    // incidents in <Town>" (month-gate.test.ts pins this case).
    gateCount: gateCount('traffic', rows),
    inTown: classified.filter((c) => c.zone === 'in_town').length,
    approach: classified.filter((c) => c.zone === 'approach').length,
  };
}

export async function buildTrafficModule(
  ctx: MonthContext, townId: string,
  corridors: { label: string; numbers: string[] }[] | undefined, corridorMaxMiles: number | undefined,
): Promise<TrafficModule> {
  const { start, end } = monthQueryWindow(ctx.year, ctx.month);
  const [windowRows, firstEverDate] = await Promise.all([
    getTrafficIncidentsFirstSeenInMonth(start, end),
    getTrafficIncidentsFirstEverSeen(),
  ]);
  return trafficModuleFromRows(windowRows, firstEverDate, ctx, townId, corridors, corridorMaxMiles);
}

export function trafficSentence(mod: TrafficModule, label: string, cityName: string, sourceName: string): string | null {
  if (mod.status === 'none') return null;
  const note = mod.status === 'partial' ? ` (data from ${formatDisclosureDate(mod.firstEverDate!)})` : '';
  const approachNote = mod.approach > 0 ? ` (plus ${mod.approach} more on nearby approach roads)` : '';
  if (mod.inTown === 0) return `No traffic incidents in ${cityName} were reported by ${sourceName} in ${label}${note}${approachNote}.`;
  const verb = mod.inTown === 1 ? 'was' : 'were';
  return `${mod.inTown} traffic ${pluralize(mod.inTown, 'incident')} in ${cityName} ${verb} reported by ${sourceName} in ${label}${note}${approachNote}.`;
}

// The jobs module (Adzuna) was removed: owner 4 dec (1), point 3, no aggregate built on Adzuna data.

// ---------------------------------------------------------------------------
// Noindex gate (owner condition 7, rows per module since Fas 7a)
// ---------------------------------------------------------------------------

type GateModule = { status: ModuleStatus; gateCount: number };

/** Modules that reach their MONTH_GATE_MINIMUMS row count -- lib/month-gate.mjs, same function astro.config.mjs uses. */
export function clearedModuleCount(modules: {
  decisions: GateModule; projects: GateModule; sales: GateModule; events: GateModule; traffic: GateModule;
}): number {
  return gateClearedModuleCount(modules);
}

export { TOWN_ID };
