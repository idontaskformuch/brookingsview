/** Days every branch of the town's library closes early while its stored closure list (only whole days) has no entry (owner 24 Dec 2026).
 *  Read by the /new-year/ table (lib/stored-closures.ts) and by the program lists (lib/portal-events.ts): no library program starts at or
 *  after the hour, and one that would run past it ends there. `hour` = town time, 24-hour clock. */
import type { Source } from '../lib/holiday-page';

export interface LibraryEarlyClose { hour: number; days: string[]; checkedOn: string; sources: Source[] }

export const LIBRARY_EARLY_CLOSE: Record<string, LibraryEarlyClose> = {
  // Read by the owner on 24 Dec 2026 (chipublib.org gives our fetcher no robots.txt and is never fetched).
  chicago_il: {
    hour: 15, days: ['2026-12-24', '2026-12-31'], checkedOn: '2026-12-24',
    sources: [
      { name: 'Chicago Public Library: Harold Washington Library Center', url: 'https://www.chipublib.org/locations/34/' },
      { name: 'Chicago Public Library: Independence', url: 'https://www.chipublib.org/locations/37/' },
    ],
  },
};
