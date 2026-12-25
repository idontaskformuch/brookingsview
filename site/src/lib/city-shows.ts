/** /whats-on/ in a big city (siteConfig.cityEvenings, Chicago, owner 23 Dec 2026): the city boundary splits the shows, as on /events/. Resident
 *  question: which concerts and shows are coming up in the city? Pure over the given listings; a run is one listing (groupRepeatSlots). */
import { ticketmasterLocality } from './events';
import { neighborhoodOf, goingOut } from './city-days';
import { cleanCity } from './evening-items';
import type { TicketmasterFeedItem } from './ticketmaster';
import { siteConfig } from './site-config';
import { venueSizeFor } from './venue-tiers';
import { localDayNumber } from './local-day';
import { siteThresholds } from './thresholds.mjs';

export interface CityShows {
  /** In the city, soonest first. */
  here: TicketmasterFeedItem[];
  nearby: TicketmasterFeedItem[];
  /** After the venue: the neighborhood in the city, "Evanston · 14 mi" outside it. */
  placeOf: (i: TicketmasterFeedItem) => string | null;
}

export function cityShows(items: TicketmasterFeedItem[]): CityShows {
  const zone = new Map(items.map((i) => [i, ticketmasterLocality(i, siteConfig.cityName, siteConfig.townId, siteConfig.townCenter)]));
  const at = (i: TicketmasterFeedItem) => (i.occurs_at ? Date.parse(i.occurs_at) : Infinity);
  const shows = goingOut(items);
  return {
    here: shows.filter((i) => zone.get(i)!.zone === 'in_town').sort((a, b) => at(a) - at(b) || a.ticketmasterEvent.title.localeCompare(b.ticketmasterEvent.title)),
    nearby: shows.filter((i) => zone.get(i)!.zone === 'nearby').sort((a, b) => at(a) - at(b)),
    placeOf: (i) => {
      const z = zone.get(i);
      if (!z || z.zone === 'in_town') return neighborhoodOf(i);
      return [cleanCity(i.ticketmasterEvent.venueCity), z.distanceMiles != null ? `${Math.round(z.distanceMiles)} mi` : null].filter(Boolean).join(' · ') || null;
    },
  };
}

/** The marquee looks at today and the days after it, as many as /tonight/'s own window (evening.nights = 14: today + 13). */
export const CITY_MARQUEE_DAYS = siteThresholds().evening.nights;

/** The marquee of a big city's /whats-on/ (owner 25 Dec 2026: it opened with a duo at a pub while Katseye at the United Center lay far down the
 *  list): the largest venues (lib/venue-tiers.ts venueSizeFor, the ranking of the front page) with a show in the window, one show per venue
 *  (a show on one date before a run, then the earliest), printed in date order. `rest`: everything else, for "Also on". */
export function cityMarquee(here: TicketmasterFeedItem[], now: Date, max: number, tz = siteConfig.timezone): { marquee: TicketmasterFeedItem[]; rest: TicketmasterFeedItem[] } {
  const first = localDayNumber(now, tz);
  const at = (i: TicketmasterFeedItem) => Date.parse(i.occurs_at!);
  const inWindow = here.filter((i) => {
    if (!i.occurs_at) return false;
    const day = localDayNumber(new Date(i.occurs_at), tz);
    return day >= first && day < first + CITY_MARQUEE_DAYS;
  });
  const size = (i: TicketmasterFeedItem) => venueSizeFor(siteConfig.townId, i.ticketmasterEvent.venueName, i.ticketmasterEvent.venueId);
  const run = (i: TicketmasterFeedItem) => Number((i.ticketmasterEvent.run?.days ?? 1) > 1);
  const venues = new Set<string>();
  const marquee = [...inWindow]
    .sort((a, b) => size(b) - size(a) || run(a) - run(b) || at(a) - at(b) || a.ticketmasterEvent.title.localeCompare(b.ticketmasterEvent.title))
    .filter((i) => {
      const venue = (i.ticketmasterEvent.venueName ?? i.ticketmasterEvent.id).trim().toLowerCase();
      return !venues.has(venue) && !!venues.add(venue);
    })
    .slice(0, max)
    .sort((a, b) => at(a) - at(b));
  const taken = new Set(marquee);
  return { marquee, rest: here.filter((i) => !taken.has(i)) };
}
