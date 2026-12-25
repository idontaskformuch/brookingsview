/** One day's event rows through the /events/ pipeline (stories, City Data Portal rows, Ticketmaster; in town / nearby; the portal credit on each
 *  row), for the pages that show single days: /tonight/, /this-weekend/ and /new-year/ in a big city (lib/city-days.ts). Started for Chicago's
 *  /new-year/ (owner 23 Dec 2026), whose title promised "events and closures" over nothing. */
import type { Facility, Story } from './db';
import { buildTownEntries } from './events-town-view';
import { buildEventsView, type DayRow } from './event-day-view';
import { rowEnvFor, rowFromDayRow, type EventRowData } from './event-row';
import { makeRowFacts } from './event-row-facts';
import { neighborhoodsFor } from './neighborhoods';
import { stateNotes, type TicketmasterFeedItem } from './ticketmaster';
import { siteConfig } from './site-config';
import { cleanCity } from './evening-items';
import { ownVenueCity } from './events';

/** A title that names the night or the noon countdown: "Noon Year's Eve Party", "Ravefurrest Chicago - NYE", "Reggies Rooftop New Years Eve Package". */
export const EVE_TITLE = /\b(?:new|noon) year['’]?s?\b|\bnye\b/i;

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
      const notes = r.item.sourceKind === 'ticketmaster' ? stateNotes(r.item.ticketmasterEvent) : [];
      return run ? { ...row, time: r.timeLabel, extra: [`${run.slots} start times`, ...notes] } : row;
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
