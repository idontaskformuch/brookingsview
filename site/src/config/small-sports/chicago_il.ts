/** Chicago's small sports (lib/small-sports.ts, owner 28 Dec 2026): what the sources' pages do not give. */
import type { SmallSportsConfig } from '../../lib/site-config';

export const CHICAGO_SMALL_SPORTS: SmallSportsConfig = {
  stateCode: 'IL',
  // The Rink, 1122 E 87th St: one OpenStreetMap geocoder search made by hand 28 Dec 2026, never at build time; 60 m from the Census geocoder's point. Another address in the source has no point.
  points: [{ address: '1122 East 87th Street', lat: 41.7372933, lon: -87.5965664 }],
  curlingLeagues: [
    { name: 'Chicago Curling Club', place: 'Northbrook', href: 'https://chicagocurlingclub.org/leagues.php' },
    // robots.txt answered 403 on 28 Dec 2026: a link, never read. The place as Chicago Curling Club's page has it.
    { name: 'Windy City Curling', place: 'Villa Park', href: 'https://windycitycurling.com/' },
  ],
};
