/** /events/ indexing (owner 20 Dec 2026, replaces Broomfield's hand-set quietSections ['events']): the page is noindex when it lists
 *  fewer than EVENTS_INDEX_MIN listings in the next EVENT_DAY_WINDOW days, counting every source the day lists hold (own events,
 *  City Data Portal, SDSU arts, Ticketmaster) and each day's Nearby block. The Big shows block (arena shows beyond the town's radius)
 *  and the week pages after the window do not count. The page decides while it builds and writes the verdict; the sitemap filter in
 *  astro.config.mjs reads it (same hand-off as lib/open-late-verdict.ts), so tag and sitemap cannot disagree. */
import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { DayRow } from './event-day-view';

export const EVENTS_INDEX_MIN = 5;
export const EVENTS_VERDICT_FILE = '.events-verdict.json';

export interface EventsWindowCount { town: number; nearby: number; total: number }

/** Listings in the window: every town row of the window's days, plus the Nearby rows that fall on one of those days. */
export function countEventsWindow(days: readonly { dayKey: string; rows: readonly unknown[] }[], nearbyRows: readonly Pick<DayRow, 'dayKey'>[]): EventsWindowCount {
  const keys = new Set(days.map((d) => d.dayKey));
  const town = days.reduce((n, d) => n + d.rows.length, 0);
  const nearby = nearbyRows.filter((r) => keys.has(r.dayKey)).length;
  return { town, nearby, total: town + nearby };
}

export const eventsIndexable = (c: EventsWindowCount): boolean => c.total >= EVENTS_INDEX_MIN;

export function writeEventsVerdict(townId: string, indexable: boolean, count: EventsWindowCount): void {
  try { writeFileSync(resolve(process.cwd(), EVENTS_VERDICT_FILE), JSON.stringify({ townId, indexable, count })); } catch { /* read-only dist: the filter then treats the page as noindex */ }
}
