/** One start time for a show on every page (owner 26 Dec 2026: Bahookie, 30 Dec, was 7:30pm on /today/ and /events/ and 9pm on /tonight/). The rule is
 *  /tonight/'s own, lib/evening-items.ts mergeRegisterShows; here it corrects the Ticketmaster listing itself, before any page reads it
 *  (lib/ticketmaster.ts getTicketmasterEventsForTown). */
import { canonicalVenue } from './evening-names';
import { mergeRegisterShows, registerEntries, type EveningEntry, type RegisterRow } from './evening-items';
import type { TicketmasterFeedItem } from './ticketmaster';

export interface RegisterTimesTown { townId: string; cityName: string; timezone: string }

export function withRegisterTimes(items: TicketmasterFeedItem[], register: RegisterRow[], town: RegisterTimesTown, now: Date): TicketmasterFeedItem[] {
  const rows = registerEntries(register, { feed: [], now, timezone: town.timezone, checked: '', cityName: town.cityName, townId: town.townId });
  if (rows.length === 0) return items;
  const dated = items.filter((i) => i.occurs_at);
  const shows = dated.map((i) => ({
    title: i.ticketmasterEvent.title, venue: canonicalVenue(i.ticketmasterEvent.venueName, town.townId), start: new Date(i.occurs_at!).toISOString(), labels: [],
  }) as unknown as EveningEntry);
  const merged = mergeRegisterShows(shows, rows, town.timezone); // the shows first, in their own order
  const starts = new Map(dated.flatMap((item, n) => (merged[n].start !== shows[n].start ? [[item, merged[n].start] as const] : [])));
  return items.map((item) => {
    const start = starts.get(item);
    if (!start) return item;
    const localTime = new Intl.DateTimeFormat('en-GB', { timeZone: town.timezone, hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' }).format(new Date(start));
    return { ...item, occurs_at: start.replace('.000Z', 'Z'), ticketmasterEvent: { ...item.ticketmasterEvent, localTime } };
  });
}
