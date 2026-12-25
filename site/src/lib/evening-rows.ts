/** An evening entry (lib/evening-items.ts, /tonight) as the shared row data (lib/event-row.ts EventRowData), so /tonight's evenings use the
 *  same day block as /events/ and /this-week/ (owner 2026-11-26 (10), rollout b): a digest line, one featured event from the town, compact
 *  rows, then the Nearby block. Pure. */
import type { EveningEntry } from './evening-items';
import { cleanCity } from './evening-items';
import type { EventRowData } from './event-row';
import { eveningCategory } from './pop-categories';
import { showTimeGb } from './whats-on-dates';
import { TICKET_LINK_REL } from './whats-on';
import { splitNearby } from './day-digest';

/** In another town: the source states another venue city, or (no city stated) a drive time was worked out from a stated distance. */
export function isNearbyEntry(e: Pick<EveningEntry, 'venueCity' | 'driveMinutes'>, homeCity: string): boolean {
  const city = cleanCity(e.venueCity);
  if (city) return city.toLowerCase() !== homeCity.trim().toLowerCase();
  return e.driveMinutes != null;
}

export function eveningRow(e: EveningEntry, homeCity: string, tz: string): EventRowData {
  const nearby = isNearbyEntry(e, homeCity);
  const city = cleanCity(e.venueCity);
  return {
    start: e.start, end: e.end, time: e.hours ?? showTimeGb(e.start, tz), title: e.title, href: e.href ?? null,
    rel: e.source === 'ticketmaster' ? TICKET_LINK_REL : e.href && !e.href.startsWith('/') ? 'noopener' : null,
    place: [e.venue, nearby ? city : e.area].filter((v): v is string => !!v),
    extra: [...e.labels.filter((l) => l !== 'Free'), ...(e.labels.includes('Free') ? ['Free'] : [])],
    category: eveningCategory(e.group),
    ...(e.recurring ? { recurring: true } : {}),
    ...(nearby ? { nearby: { city, ticket: e.source === 'ticketmaster' } } : {}),
  };
}

/** One evening of the /tonight/ cards: the town's events, then its Nearby block (day-digest.ts splitNearby: the first few, the rest of our own behind
 *  "N more", the rest of the ticket listings only counted, with a link to What's On). Holiday rows are printed in their own group. */
export function nightBlocks(entries: EveningEntry[], homeCity: string, tz: string) {
  const main = entries.filter((e) => !e.season).sort((a, b) => a.start.localeCompare(b.start));
  const town = main.filter((e) => !isNearbyEntry(e, homeCity));
  const nearby = main.filter((e) => isNearbyEntry(e, homeCity));
  const near = splitNearby(nearby.map((entry) => ({ ...eveningRow(entry, homeCity, tz), entry })));
  return { main, town, nearby, near };
}

/** The rows an evening of the cards prints: every one but the nearby ticket listings that are only counted. The page's Event list is made of these
 *  (owner 25 Dec 2026: Broomfield and Moreno Valley marked up shows the reader could not see). */
export function nightPrinted(entries: EveningEntry[], homeCity: string, tz: string): Set<string> {
  const { town, near } = nightBlocks(entries, homeCity, tz);
  return new Set([...town, ...near.shown.map((r) => r.entry), ...near.moreOwn.map((r) => r.entry), ...entries.filter((e) => e.season)].map((e) => e.id));
}
