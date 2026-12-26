/** The /events/ page's lists, in one place so /events/week/<iso-week>/ shows exactly the rows /events/ would have shown under
 *  "Further out" (owner 19 Dec 2026, fifth message (2): /events/ in Chicago was 1.2 MB with 30 days of Park District + CPL rows).
 *  The groups are built here byte for byte as events.astro built them before; the page decides where the later ones go
 *  (siteConfig.eventsWeekPages: week pages; otherwise inline under "Further out", unchanged). */
import { getPortalEventStories, getUpcomingStories, getUpcomingArtsEvents, getFacilities, type Facility } from './db';
import { ownVenueCity, type FeedItem } from './events';
import { siteConfig } from './site-config';
import { buildTownEventsView, type TownEventsView } from './events-town-view';
import { getTicketmasterEventsForTown } from './ticketmaster';
import { cleanCity } from './evening-items';
import { groupRowsByDay } from './pop-days';
import { rowEnvFor, rowFromDayRow, labelOfDay, mixedCategories, type DayGroupData, type EventRowData } from './event-row';
import { makeRowFacts } from './event-row-facts';
import { neighborhoodsFor } from './neighborhoods';
import type { DayRow } from './event-day-view';
import { isoWeekSlug } from './week-count.mjs';
import { buildNow } from './build-clock.mjs';

export interface EventsPageLists extends Pick<TownEventsView, 'view' | 'nearbyRows'> {
  facilities: Facility[];
  /** everything the page pipeline shows, in page order (days, further out, nearby) */
  displayed: FeedItem[];
  /** the next DAY_WINDOW days (town rows, then each day's Nearby block) */
  busyGroups: DayGroupData<EventRowData>[];
  /** every later day ("Further out"), town and nearby */
  laterAll: DayGroupData<EventRowData>[];
  showCategory: boolean;
}

let memo: Promise<EventsPageLists> | null = null;

/** One load per build: /events/ and every /events/week/<w>/ read the same lists. */
export function loadEventsPageLists(): Promise<EventsPageLists> {
  memo ??= build();
  return memo;
}

async function build(): Promise<EventsPageLists> {
  const [upcoming, artsEvents, facilities] = await Promise.all([
    getUpcomingStories(['event'], 120),
    // Brookings-specific (SDSU): an empty list elsewhere.
    getUpcomingArtsEvents(40),
    getFacilities(),
  ]);
  // Ticketmaster listings join the lists (owner 2026-11-26 (8)); never in the counts (EventsGlance, lib/event-day-view.ts isOwnEvent).
  const ticketmaster = await getTicketmasterEventsForTown(siteConfig, { includeSports: true, clubs: true });
  // City Data Portal listings (Park District, CPL; owner 19 Dec 2026): rows linking the publisher's page, no /s/ page (lib/portal-events.ts).
  const withPortal = [...upcoming, ...(await getPortalEventStories())];
  const { view, nearbyRows, distanceOf, displayed } = buildTownEventsView(withPortal, artsEvents, facilities, buildNow(), ticketmaster);

  const busyDays = view.days.filter((d) => d.rows.length > 0);
  const rowEnv = rowEnvFor(siteConfig, buildNow());
  const rowFacts = makeRowFacts({ cityName: siteConfig.cityName, facilities, areas: neighborhoodsFor(siteConfig.townId) });
  const asGroups = (days: { dayKey: string; rows: DayRow[] }[], placeOf?: (r: DayRow) => string | null): DayGroupData<EventRowData>[] =>
    days.map((d) => ({ key: d.dayKey, label: labelOfDay(d.dayKey, rowEnv.now, rowEnv.country, rowEnv.tz), rows: d.rows.map((r) => rowFromDayRow(r, rowEnv, rowFacts, placeOf?.(r))) }));
  const nearbyPlace = (r: DayRow) => { const m = distanceOf.get(r.item); return m != null ? `${Math.round(m)} mi away` : null; };
  // Nearby is no longer a section of its own (owner 2026-11-26 (9)): each day lists the town first, then its own Nearby block, last.
  const nearbyCity = (item: FeedItem): string | null => (item.sourceKind === 'ticketmaster'
    ? cleanCity(item.ticketmasterEvent.venueCity) : ownVenueCity(item, facilities));
  const nearbyByDay = new Map<string, EventRowData[]>();
  for (const r of nearbyRows) {
    const row = { ...rowFromDayRow(r, rowEnv, rowFacts, nearbyPlace(r)), nearby: { city: nearbyCity(r.item), ticket: r.item.sourceKind === 'ticketmaster' } };
    nearbyByDay.set(r.dayKey, [...(nearbyByDay.get(r.dayKey) ?? []), row]);
  }
  const withNearby = (groups: DayGroupData<EventRowData>[], keys: Set<string>): DayGroupData<EventRowData>[] => {
    const byKey = new Map(groups.map((g) => [g.key, g]));
    for (const k of keys) if (!byKey.has(k) && nearbyByDay.has(k)) byKey.set(k, { key: k, label: labelOfDay(k, rowEnv.now, rowEnv.country, rowEnv.tz), rows: [] });
    return [...byKey.values()].sort((a, b) => a.key.localeCompare(b.key)).map((g) => ({ ...g, nearby: nearbyByDay.get(g.key) ?? [] }));
  };
  const windowKeys = new Set(view.days.map((d) => d.dayKey));
  const busyGroups = withNearby(asGroups(busyDays), new Set([...nearbyByDay.keys()].filter((k) => windowKeys.has(k))));
  const laterKeys = [...new Set([...view.furtherOut.map((r) => r.dayKey), ...[...nearbyByDay.keys()].filter((k) => !windowKeys.has(k))])].sort();
  const laterAll = withNearby(asGroups(groupRowsByDay(view.furtherOut)), new Set(laterKeys));
  // Category on a row only when the page's lists mix them (as on Today).
  const showCategory = mixedCategories([...busyGroups, ...laterAll].flatMap((g) => [...g.rows, ...(g.nearby ?? [])]));
  return { view, nearbyRows, facilities, displayed, busyGroups, laterAll, showCategory };
}

export interface EventsWeek<T> {
  /** ISO week, as /this-week/<slug>/: "2026-w53" */
  slug: string;
  /** first and last day shown (YYYY-MM-DD); the first week can start mid-week, right after the /events/ days */
  first: string;
  last: string;
  groups: T[];
  rows: number;
}

/** The later days by ISO week (Monday to Sunday, the town's calendar days), in date order. */
export function groupsByWeek<T extends DayGroupData<unknown>>(groups: T[]): EventsWeek<T>[] {
  const weeks = new Map<string, EventsWeek<T>>();
  for (const g of [...groups].sort((a, b) => a.key.localeCompare(b.key))) {
    const [y, m, d] = g.key.split('-').map(Number);
    const slug = isoWeekSlug({ y, m, d });
    let w = weeks.get(slug);
    if (!w) weeks.set(slug, w = { slug, first: g.key, last: g.key, groups: [], rows: 0 });
    w.groups.push(g);
    w.last = g.key;
    w.rows += g.rows.length + (g.nearby?.length ?? 0);
  }
  return [...weeks.values()];
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** The days a week page covers, as a heading and a link: "Dec 26–27", "Dec 28–Jan 3" (us); "28 Dec–3 Jan" (gb). Bare calendar days. */
export function weekLabel(first: string, last: string, country: 'us' | 'gb' = 'us'): string {
  const [, m1, d1] = first.split('-').map(Number);
  const [, m2, d2] = last.split('-').map(Number);
  const day = (m: number, d: number) => (country === 'gb' ? `${d} ${MONTHS[m - 1]}` : `${MONTHS[m - 1]} ${d}`);
  if (first === last) return day(m1, d1);
  if (first.slice(0, 7) === last.slice(0, 7)) return country === 'gb' ? `${d1}–${day(m2, d2)}` : `${day(m1, d1)}–${d2}`;
  return `${day(m1, d1)}–${day(m2, d2)}`;
}
