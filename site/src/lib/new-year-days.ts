/** /new-year/'s events in a town without an evening layer (Chicago gap, owner 23 Dec 2026): the /events/ pipeline (stories, City Data
 *  Portal rows, Ticketmaster; in town / nearby; the portal credit on each row) on the given days. Until 23 Dec the page read the evening
 *  layer only, so Chicago's had a title promising "events and closures" over nothing.
 *
 *  - A day is built from that day's own listings, a run's slots of that day included (getTicketmasterEventsForTown perSlot): /events/
 *    shows a run once, on its next date, and a show that runs to Jan 3 would be missing on New Year's Eve.
 *  - Dec 31 opens with the rows whose title names the night (EVE_TITLE), the evening ones first; everything else that day follows.
 *  - Sport: the home games of the town's teams (lib/home-games.ts), so no stadium tours. */
import { getFacilities, getPortalEventStories, getUpcomingStories, type Facility, type Story } from './db';
import { buildTownEntries } from './events-town-view';
import { buildEventsView, type DayRow } from './event-day-view';
import { rowEnvFor, rowFromDayRow, mixedCategories, type DayGroupData, type EventRowData } from './event-row';
import { makeRowFacts } from './event-row-facts';
import { neighborhoodsFor } from './neighborhoods';
import { getTicketmasterEventsForTown, groupRepeatSlots, NEW_DATE_LABEL, type TicketmasterFeedItem } from './ticketmaster';
import { homeGames } from './home-games';
import { siteConfig } from './site-config';
import { cleanCity } from './evening-items';
import { ownVenueCity } from './events';
import { localHourOf } from './local-day';
import { rowDate, type Locale } from './public-holidays';
import { buildNow } from './build-clock.mjs';
import { NEW_YEAR_STORY_LIMIT, NEW_YEAR_EVENING_FROM_HOUR } from './constants';

/** A title that names the night or the noon countdown: "Noon Year's Eve Party", "Ravefurrest Chicago - NYE", "Reggies Rooftop New Years Eve Package". */
export const EVE_TITLE = /\b(?:new|noon) year['’]?s?\b|\bnye\b/i;

/** The New Year's Eve rows split for the page: evening first, then the daytime ones (a row without a clock time is daytime). */
export function splitEve<T extends { title: string; start: string | null }>(rows: T[], hourOf: (r: T) => number): { evening: T[]; daytime: T[]; rest: T[] } {
  const named = rows.filter((r) => EVE_TITLE.test(r.title));
  const late = (r: T) => hourOf(r) >= NEW_YEAR_EVENING_FROM_HOUR;
  return { evening: named.filter(late), daytime: named.filter((r) => !late(r)), rest: rows.filter((r) => !named.includes(r)) };
}

/** One day's Ticketmaster listings: on, sport only as home games, that day's slots of one show folded together. */
export function ticketmasterOn(items: TicketmasterFeedItem[], iso: string): TicketmasterFeedItem[] {
  const day = items.filter((i) => i.ticketmasterEvent.localDate === iso);
  const games = new Set(homeGames(day, siteConfig.homeGames?.teams ?? [], iso, siteConfig.cityName).flatMap((t) => t.games.map((g) => g.event.id)));
  return groupRepeatSlots(day.filter((i) => i.ticketmasterEvent.segment !== 'Sports' || games.has(i.ticketmasterEvent.id)));
}

/** One day's rows through the /events/ pipeline: in the city, and in other towns (the city boundary decides). `ticketmaster` is that day's
 *  own listings, slots already folded. Shared with /tonight/ and /this-weekend/ (lib/city-days.ts). */
export function dayRowBuilder(facilities: Facility[], now: Date): (iso: string, stories: Story[], ticketmaster: TicketmasterFeedItem[]) => { here: EventRowData[]; nearby: EventRowData[] } {
  const tz = siteConfig.timezone;
  const env = rowEnvFor(siteConfig, now);
  const facts = makeRowFacts({ cityName: siteConfig.cityName, facilities, areas: neighborhoodsFor(siteConfig.townId) });
  return (iso, stories, ticketmaster) => {
    const t = buildTownEntries(stories, [], facilities, now, ticketmaster, { sports: true });
    const rowsOf = (entries: typeof t.here): DayRow[] => {
      const v = buildEventsView(entries, { now, timezone: tz, gb: siteConfig.country === 'gb', facts });
      return [...v.days.flatMap((d) => d.rows), ...v.furtherOut].filter((r) => r.dayKey === iso);
    };
    // One show with several slots that day keeps its first time ("6 shows on ..." would repeat the heading's date).
    const plain = (r: DayRow, place?: string | null): EventRowData => {
      const row = rowFromDayRow(r, env, facts, place);
      const run = r.item.sourceKind === 'ticketmaster' ? r.item.ticketmasterEvent.run : undefined;
      return run ? { ...row, time: r.timeLabel, extra: [`${run.slots} start times`, ...row.extra.filter((x) => x === NEW_DATE_LABEL)] } : row;
    };
    return {
      here: rowsOf(t.here).map((r) => plain(r)),
      nearby: rowsOf(t.nearby).map((r): EventRowData => {
        const miles = t.distanceOf.get(r.item);
        const city = r.item.sourceKind === 'ticketmaster' ? cleanCity(r.item.ticketmasterEvent.venueCity) : ownVenueCity(r.item, facilities);
        return { ...plain(r, miles != null ? `${Math.round(miles)} mi away` : null), nearby: { city, ticket: r.item.sourceKind === 'ticketmaster' } };
      }),
    };
  };
}

export interface NewYearLists { eve: DayGroupData<EventRowData>[]; days: DayGroupData<EventRowData>[]; showCategory: boolean }

export async function newYearDayLists(isos: string[]): Promise<NewYearLists> {
  const now = buildNow();
  const tz = siteConfig.timezone;
  const locale: Locale = siteConfig.country === 'gb' ? 'en-GB' : 'en-US';
  const [own, portal, facilities, tm] = await Promise.all([
    getUpcomingStories(['event'], NEW_YEAR_STORY_LIMIT), getPortalEventStories(), getFacilities(),
    getTicketmasterEventsForTown(siteConfig, { includeSports: true, perSlot: true }),
  ]);
  const dayOf = new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' });
  const rowsFor = dayRowBuilder(facilities, now);
  const eve: DayGroupData<EventRowData>[] = [];
  const days: DayGroupData<EventRowData>[] = [];
  for (const iso of isos) {
    const stories = [...own, ...portal].filter((s) => s.occurs_at && dayOf.format(new Date(s.occurs_at)) === iso);
    const { here, nearby } = rowsFor(iso, stories, ticketmasterOn(tm, iso));
    const label = rowDate(iso, locale);
    if (!iso.endsWith('-12-31')) { if (here.length + nearby.length > 0) days.push({ key: iso, label, rows: here, nearby }); continue; }
    const s = splitEve(here, (r) => (r.start && r.time ? localHourOf(new Date(r.start), tz) : 0));
    if (s.evening.length > 0) eve.push({ key: iso, label: `${label.replace(/^\w+,? /, '')}, evening`, rows: s.evening });
    if (s.daytime.length > 0) eve.push({ key: iso, label: `${label.replace(/^\w+,? /, '')}, daytime`, rows: s.daytime });
    if (s.rest.length + nearby.length > 0) days.push({ key: iso, label, rows: s.rest, nearby });
  }
  const all = [...eve, ...days];
  console.log(`[new-year] ${siteConfig.townId}: ${all.map((g) => `${g.key} ${g.label} ${g.rows.length}+${g.nearby?.length ?? 0}`).join(', ') || 'no rows'}`);
  return { eve, days, showCategory: mixedCategories(all.flatMap((g) => [...g.rows, ...(g.nearby ?? [])])) };
}
