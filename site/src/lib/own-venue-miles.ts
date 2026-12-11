/** Straight-line miles from the town centre (site-config.ts townCenter) for venues of the town's OWN calendar rows that lie outside the
 *  town, keyed by normVenue(name before the first comma). Own rows carry no coordinates, so without this they read as in town.
 *
 *  moreno_valley_ca / Farm House Collective (owner 4 dec p4): one OpenStreetMap geocoder read 2026-12-04 via PoliteFetcher (never from the site; tests/test_sports_venues.py) of the address in
 *  data/facilities/moreno_valley_ca.json ("1393 University Ave, Riverside, CA 92507") -> house-level hit 33.9757710, -117.3419681
 *  (OSM way 650708094) -> 11.0 km = 6.8 mi from 33.9425, -117.2297. © OpenStreetMap contributors (ODbL). */
import { normVenue } from './neighbourhoods';

export const OWN_VENUE_MILES: Record<string, Record<string, number>> = {
  moreno_valley_ca: { 'farm house collective': 6.8 },
};

/** Miles for an own row's venue in `townId`, or null when the venue is not listed (the row then counts as in town, as before). */
export function ownVenueMiles(townId: string | undefined, venue: string | null | undefined): number | null {
  if (!townId || !venue) return null;
  return OWN_VENUE_MILES[townId]?.[normVenue(venue.split(',')[0])] ?? null;
}
