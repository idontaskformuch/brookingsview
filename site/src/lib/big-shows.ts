/** "Big shows nearby" (owner 2026-11-06, Broomfield): Ticketmaster concerts, sport and touring shows at venues within a set number of miles,
 *  shown as their own module and never mixed with the town's own events. Nothing here is imported by the local event pipeline
 *  (events-town-view.ts), so a big show can never reach "N things on today", the day strip or the local lists (big-shows.test.ts guards that).
 *  The question it answers: "which big shows can I get to from here?" -- not "what is on in <town>". Price is hidden until we know what
 *  Ticketmaster's priceRanges contain (fees in or out). */
import type { TicketmasterFeedItem } from './ticketmaster';
import { getTicketmasterEventsForTown, stateNote } from './ticketmaster';
import { distanceMetres } from './tonight-cards';
import { hasEnded, localDayNumber } from './local-day';
import { showDate, showTimeGb } from './whats-on-dates';
import type { Category } from './ui/ui-helpers';
import { categorize } from './event-category';
import type { PopDay } from './pop-days';
import { buildNow } from './build-clock.mjs';
import { METERS_PER_MILE } from './units';
import { siteThresholds } from './thresholds.mjs';

export interface BigShowsConfig { enabled: boolean; maxMiles: number }

export interface BigShow {
  id: string;
  title: string;
  /** ISO instant of the first (or only) date shown. */
  start: string;
  dateLabel: string;
  timeLabel: string;
  venue: string | null;
  city: string | null;
  /** Whole straight-line miles from the town centre. */
  miles: number;
  href: string;
  cat: Category | null;
  /** Further dates of the same show at the same venue, folded into this row. */
  moreDates: number;
  /** "Sold out", "New date" (lib/ticketmaster.ts stateNote), as in every other list. */
  state?: string | null;
}

export const BIG_SHOWS_HORIZON_DAYS = siteThresholds().bigShows.horizonDays;

/** Library category of a Ticketmaster show: lib/event-category.ts categorize (segment, then genre, then the title); null = drawn neutral. */
export function bigShowCategory(segment: string | null | undefined, genre?: string | null, title = ''): Category | null {
  return categorize({ source: [segment, genre], title });
}

/** "Denver · 13 mi": the venue's own city and straight-line miles. Without a stated city only the miles. */
export function bigShowWhere(s: Pick<BigShow, 'venue' | 'city' | 'miles'>): string {
  return [s.venue, [s.city, `${s.miles < 1 ? '<1' : s.miles} mi`].filter(Boolean).join(' · ')].filter(Boolean).join(' · ');
}

/** The shows grouped by their local day for the date-tile list (components/pop/PopEventList.astro). Same order as given; a show is one row that links to
 *  Ticketmaster, with "Venue · City · N mi" on its meta line and "+ N more dates" under it. */
export function bigShowDays(shows: BigShow[], timezone: string): PopDay[] {
  const dayKey = new Intl.DateTimeFormat('en-CA', { timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit' });
  const out: PopDay[] = [];
  for (const s of shows) {
    const key = dayKey.format(new Date(s.start));
    const row = {
      dayKey: key, timeLabel: s.timeLabel, title: s.title, venue: s.venue, area: [s.city, `${s.miles < 1 ? '<1' : s.miles} mi`].filter(Boolean).join(' · '),
      free: false, kids: false, teens: false, cat: s.cat, start: s.start, end: null, recurrence: 'one_off' as const, href: s.href,
      note: [s.state, s.moreDates > 0 && `+ ${s.moreDates} more ${s.moreDates === 1 ? 'date' : 'dates'}`].filter(Boolean).join(' · ') || undefined,
    };
    const last = out[out.length - 1];
    if (last && last.dayKey === key) last.rows.push(row);
    else out.push({ dayKey: key, rows: [row] });
  }
  return out;
}

export function buildBigShows(
  items: TicketmasterFeedItem[],
  o: { center: { lat: number; lon: number }; maxMiles: number; now: Date; timezone: string; country?: 'us' | 'gb'; horizonDays?: number },
): BigShow[] {
  const today = localDayNumber(o.now, o.timezone);
  const horizon = o.horizonDays ?? BIG_SHOWS_HORIZON_DAYS;
  // now = the show's own date, so no year is ever added (big shows run a few weeks ahead)
  const dayLabel = (d: Date) => showDate(d.toISOString(), o.timezone, d, true, o.country);
  const rows: BigShow[] = [];
  for (const item of items) {
    const e = item.ticketmasterEvent;
    if (!item.occurs_at || !e.ticketUrl) continue;
    const start = new Date(item.occurs_at);
    if (hasEnded({ start: item.occurs_at, end: null }, o.now, o.timezone)) continue;
    if (localDayNumber(start, o.timezone) - today > horizon) continue;
    // straight-line miles from the town centre; the venue's own coordinates first, Ticketmaster's stated distance second, otherwise not shown
    const miles = e.venueLatitude != null && e.venueLongitude != null
      ? distanceMetres(o.center, { lat: e.venueLatitude, lon: e.venueLongitude }) / METERS_PER_MILE
      : e.venueDistanceMiles;
    if (miles == null || miles > o.maxMiles) continue;
    rows.push({
      id: e.id, title: e.title, start: item.occurs_at, dateLabel: dayLabel(start), timeLabel: showTimeGb(item.occurs_at, o.timezone),
      venue: e.venueName, city: e.venueCity, miles: Math.round(miles), href: e.ticketUrl, cat: bigShowCategory(e.segment, e.genre, e.title), moreDates: 0, state: stateNote(e),
    });
  }
  rows.sort((a, b) => a.start.localeCompare(b.start) || a.title.localeCompare(b.title));
  // a tour stop played on several dates at one venue is one row (earliest date) with "+N more dates"
  const out: BigShow[] = [];
  const seen = new Map<string, BigShow>();
  for (const r of rows) {
    const key = `${r.title.toLowerCase()}|${(r.venue ?? '').toLowerCase()}`;
    const first = seen.get(key);
    if (first) { first.moreDates++; continue; }
    seen.set(key, r);
    out.push(r);
  }
  return out;
}

/** Loads Ticketmaster at the module's own radius. Since A2 (owner 2026-12-11) that is no second query: the town's one query runs at its
 *  largest radius (this module's maxMiles when larger) and What's On / /tonight get it filtered to `ticketmaster.radiusMiles`. */
export async function getBigShows(
  site: { bigShows?: BigShowsConfig; ticketmaster?: { enabled: boolean; latitude: number; longitude: number; radiusMiles: number }; townCenter: { lat: number; lon: number }; timezone: string; country?: 'us' | 'gb' },
  now = buildNow(),
): Promise<BigShow[]> {
  if (!site.bigShows?.enabled || !site.ticketmaster?.enabled) return [];
  const items = await getTicketmasterEventsForTown(site, { includeSports: true, radiusMiles: site.bigShows.maxMiles });
  return buildBigShows(items, { center: site.townCenter, maxMiles: site.bigShows.maxMiles, now, timezone: site.timezone, country: site.country });
}
