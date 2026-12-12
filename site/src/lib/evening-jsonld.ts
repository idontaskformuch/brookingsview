/** Event JSON-LD for the evening pages (/tonight/, /this-weekend/, /gigs/): one ItemList of the rows the page lists, each an Event with
 *  name, startDate, url and a location with a real PostalAddress (owner 4 dec 2026, .claude/specs/ctr-from-impressions-2026-12-04.md
 *  point 4). A row whose venue has no known street address and postcode gets no Event: never a placeholder address (the same rule as
 *  lib/event-jsonld.ts). Where the address comes from:
 *    Ticketmaster row ("tm:<id>")  -> the Discovery item's own venue fields (lib/ticketmaster-jsonld.ts, unchanged)
 *    own / register / season row   -> the town's facilities table by venue name (db.resolveVenue), street_address + postal_code. */
import type { EveningEntry } from './evening-items';
import type { TicketmasterFeedItem } from './ticketmaster';
import { buildTicketmasterEventJsonLd } from './ticketmaster-jsonld';
import { buildVenueIndex, resolveVenue, hasResolvedAddress, toZonedISOString, type Facility } from './db';
import { otherTownOf } from './place-locality';
import { siteThresholds } from './thresholds.mjs';

export interface EveningJsonLdSite {
  cityName: string;
  stateAbbr?: string;
  region?: string;
  addressCountry: string;
  /** IANA zone: startDate/endDate carry the town's own offset ("2026-12-04T19:30:00+00:00"). */
  timezone: string;
}

/** Events in one page's list at most (the 100 kB page budget, lib/ticketmaster-jsonld.ts LIST_JSON_LD_DAYS). */
export const EVENING_JSON_LD_MAX = siteThresholds().evening.jsonLdMax;

export function eveningEventJsonLd(
  e: EveningEntry, o: { tmById: Map<string, TicketmasterFeedItem>; venues: Map<string, Facility>; site: EveningJsonLdSite; pageUrl: string },
): Record<string, unknown> | null {
  if (e.id.startsWith('tm:')) {
    const item = o.tmById.get(e.id.slice(3));
    if (!item) return null;
    const ld = buildTicketmasterEventJsonLd(item, o.pageUrl);
    if (!ld || !ld.location) return null;
    const { '@context': _c, ...event } = ld;
    return event;
  }
  const venue = resolveVenue(o.venues, e.venue);
  if (!venue || !hasResolvedAddress(venue)) return null;
  const url = e.href ? new URL(e.href, o.pageUrl).href : o.pageUrl;
  return {
    '@type': 'Event',
    '@id': `${o.pageUrl}#${encodeURIComponent(e.id)}`,
    url,
    name: e.title,
    startDate: toZonedISOString(e.start, o.site.timezone),
    ...(e.end ? { endDate: toZonedISOString(e.end, o.site.timezone) } : {}),
    eventStatus: 'https://schema.org/EventScheduled',
    eventAttendanceMode: 'https://schema.org/OfflineEventAttendanceMode',
    location: {
      '@type': 'Place',
      name: venue.name,
      address: {
        '@type': 'PostalAddress',
        streetAddress: venue.street_address,
        addressLocality: otherTownOf(venue, o.site.cityName) ?? o.site.cityName,
        ...(o.site.stateAbbr ?? o.site.region ? { addressRegion: o.site.stateAbbr ?? o.site.region } : {}),
        postalCode: venue.postal_code,
        addressCountry: o.site.addressCountry,
      },
      ...(venue.lat != null && venue.lon != null ? { geo: { '@type': 'GeoCoordinates', latitude: venue.lat, longitude: venue.lon } } : {}),
    },
  };
}

/** The page's rows as one ItemList (page order, each row once); null when no row has an address. `skipped` is for the build log. */
export function eveningListJsonLd(
  entries: EveningEntry[], o: { ticketmaster: TicketmasterFeedItem[]; facilities: Facility[]; site: EveningJsonLdSite; pageUrl: string },
): { jsonLd: Record<string, unknown> | null; emitted: number; skipped: number } {
  const tmById = new Map(o.ticketmaster.map((t) => [t.ticketmasterEvent.id, t]));
  const venues = buildVenueIndex(o.facilities);
  const seen = new Set<string>();
  const events: Record<string, unknown>[] = [];
  let skipped = 0;
  for (const e of entries) {
    if (seen.has(e.id)) continue;
    seen.add(e.id);
    if (events.length >= EVENING_JSON_LD_MAX) break;
    const ld = eveningEventJsonLd(e, { tmById, venues, site: o.site, pageUrl: o.pageUrl });
    if (ld) events.push(ld); else skipped++;
  }
  if (events.length === 0) return { jsonLd: null, emitted: 0, skipped };
  return {
    jsonLd: {
      '@context': 'https://schema.org',
      '@type': 'ItemList',
      url: o.pageUrl,
      numberOfItems: events.length,
      itemListElement: events.map((item, i) => ({ '@type': 'ListItem', position: i + 1, item })),
    },
    emitted: events.length,
    skipped,
  };
}
