/** New Year's Eve shows with the venue's own start times (config/new-year/facts.ts), as listings beside Ticketmaster's, so every page that lists the day
 *  has them by the rules it has (owner 31 Dec 2026: /new-year/ had the Second City's evening, /tonight/, /today/, /events/ and /this-week/ did not).
 *  They replace any ticket listing of the same show that day: Ticketmaster had the Second City at 8 PM, the theater has 7 and 10 PM. */
import { NEW_YEAR_FACTS } from '../config/new-year/facts';
import { DEFAULT_EVENT_MS, localInstantIso } from './local-day';
import { haversineMiles } from './town-boundary';
import type { TicketmasterFeedItem } from './ticketmaster';

export interface VenueShowTown { townId?: string; timezone?: string; center: { latitude: number; longitude: number } }

export function withVenueShows(items: TicketmasterFeedItem[], town: VenueShowTown, now: Date): TicketmasterFeedItem[] {
  const said = NEW_YEAR_FACTS.filter((f) => f.townId === town.townId).flatMap((f) => f.shows.map((s) => ({ ...s, year: f.year })));
  if (said.length === 0 || !town.timezone) return items;
  const tz = town.timezone;
  const theirs = (i: TicketmasterFeedItem) => said.some((s) => i.ticketmasterEvent.localDate === `${s.year}-12-31` && i.ticketmasterEvent.title.toLowerCase().includes(s.title.toLowerCase()));
  const own = said.flatMap((s, n): TicketmasterFeedItem[] => {
    const starts = s.times.map((t) => localInstantIso({ y: s.year, m: 12, d: 31 }, Number(t.slice(0, 2)), Number(t.slice(3, 5)), tz));
    const endsAt = new Date(Date.parse(starts[starts.length - 1]) + DEFAULT_EVENT_MS).toISOString();
    if (Date.parse(endsAt) <= now.getTime()) return [];
    const times = s.times.map((t) => `${t}:00`);
    return [{ sourceKind: 'ticketmaster', occurs_at: starts[0].replace('.000Z', 'Z'), ticketmasterEvent: {
      id: `venue-${s.year}-${n}`, title: s.title, attractionId: null, venueId: `venue:${s.stage}`, venueName: s.stage,
      venueLatitude: s.at.lat, venueLongitude: s.at.lon, venueAddress: s.at.address, venueCity: s.at.city, venueStateCode: s.at.state, venueCountryCode: 'US', venuePostalCode: s.at.zip,
      venueDistanceMiles: haversineMiles(town.center.latitude, town.center.longitude, s.at.lat, s.at.lon),
      ticketUrl: s.source.url, imageUrl: null, imageWidth: null, imageHeight: null, priceRangeText: null, priceMin: null, priceMax: null, priceCurrency: null,
      segment: 'Arts & Theatre', genre: 'Comedy', localDate: `${s.year}-12-31`, localTime: times[0],
      club: true, // the venue's own page, not a ticket listing (link and folding)
      sets: { times, endsAt },
    } }];
  });
  return [...items.filter((i) => !theirs(i)), ...own];
}
