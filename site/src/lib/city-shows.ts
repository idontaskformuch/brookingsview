/** /whats-on/ in a big city (siteConfig.cityEvenings, Chicago, owner 23 Dec 2026): the city boundary splits the shows, as on /events/. Resident
 *  question: which concerts and shows are coming up in the city? Pure over the given listings; a run is one listing (groupRepeatSlots). */
import { ticketmasterLocality } from './events';
import { neighborhoodOf, goingOut } from './city-days';
import { cleanCity } from './evening-items';
import type { TicketmasterFeedItem } from './ticketmaster';
import { siteConfig } from './site-config';

export interface CityShows {
  /** In the city: shows on one date with a picture of their own first, then the runs, each soonest first; without a picture last (the marquee
   *  takes from the top, the list is sorted by date). */
  here: TicketmasterFeedItem[];
  nearby: TicketmasterFeedItem[];
  /** After the venue: the neighborhood in the city, "Evanston · 14 mi" outside it. */
  placeOf: (i: TicketmasterFeedItem) => string | null;
}

export function cityShows(items: TicketmasterFeedItem[]): CityShows {
  const zone = new Map(items.map((i) => [i, ticketmasterLocality(i, siteConfig.cityName, siteConfig.townId, siteConfig.townCenter)]));
  const at = (i: TicketmasterFeedItem) => (i.occurs_at ? Date.parse(i.occurs_at) : Infinity);
  const run = (i: TicketmasterFeedItem) => (i.ticketmasterEvent.imageUrl ? 0 : 2) + ((i.ticketmasterEvent.run?.days ?? 1) > 1 ? 1 : 0);
  const shows = goingOut(items);
  return {
    here: shows.filter((i) => zone.get(i)!.zone === 'in_town').sort((a, b) => run(a) - run(b) || at(a) - at(b) || a.ticketmasterEvent.title.localeCompare(b.ticketmasterEvent.title)),
    nearby: shows.filter((i) => zone.get(i)!.zone === 'nearby').sort((a, b) => at(a) - at(b)),
    placeOf: (i) => {
      const z = zone.get(i);
      if (!z || z.zone === 'in_town') return neighborhoodOf(i);
      return [cleanCity(i.ticketmasterEvent.venueCity), z.distanceMiles != null ? `${Math.round(z.distanceMiles)} mi` : null].filter(Boolean).join(' · ') || null;
    },
  };
}
