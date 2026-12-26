/** What was checked by hand about places with Chicago's late-hour license (owner 26 Dec 2026), by OpenStreetMap id. Read by lib/city-open-late.ts.
 *
 *  LATE_ON_OWN_PAGE: a restaurant or cafe with the license but without hours in OpenStreetMap is on /open-late/ only when the place's own page says it
 *  is open past 3 AM some night. Many close long before (Hugo's Frog Bar, Azul, Las Fuentes, Timothy O'Toole's, Stay Café). Add one only after
 *  reading its page. */
import type { OpenLateKind } from './osm-open-late';

export const LATE_ON_OWN_PAGE = new Set([
  'node/5714334046', // Fireside
  'way/210679228', // Dublin's Bar and Grill
  'node/6282893511', // Cleos
  'node/11963960328', // Bourbon On Division
]);

/** The kind shown where OpenStreetMap's is not what the place is late at night. */
export const LATE_KIND: Record<string, OpenLateKind> = {
  'node/6322128138': 'Nightclub', // TAO, a restaurant in OpenStreetMap
};
