/** /gigs/ (owner 4 dec 2026, .claude/specs/ctr-from-impressions-2026-12-04.md point 3 + answer 3): live music tonight, this weekend and
 *  over the next GIGS_DAYS days, from the rows /tonight/ already reads (own calendars, Ticketmaster, the venue register). A gig = a row in
 *  the "Live music" group inside the town (isNearEntry with the town's near radius), starting from now to GIGS_DAYS days ahead.
 *
 *  Built, indexed and linked only for a town in GIGS_TOWNS with at least GIGS_MIN gigs: under it the page is not built at all (the route
 *  gives no path, the host answers 404) and nothing links to it (owner: "ingen tom sida"). Every build prints the count per town. */
import type { EveningEntry } from './evening-items';
import { isNearEntry } from './evening-page';
import { IN_TOWN_THRESHOLD_MILES } from './ticketmaster';
import type { SiteConfig } from './site-config';

export const GIGS_MIN = 10;
export const GIGS_DAYS = 14;
/** Towns that may get the page (owner: Glasgow first). */
export const GIGS_TOWNS = new Set(['glasgow']);

export function nearMilesFor(c: Pick<SiteConfig, 'eveningLayer'>): number | undefined {
  const layer = c.eveningLayer;
  if (!layer) return undefined;
  return layer.cards ? layer.nearMiles : (layer.nearMiles ?? IN_TOWN_THRESHOLD_MILES);
}

/** The gigs among `entries`: Live music, in town, from `now` (not ended) to GIGS_DAYS days ahead, in start order. */
export function gigRows(entries: EveningEntry[], now: Date, nearMiles: number | undefined): EveningEntry[] {
  const last = now.getTime() + GIGS_DAYS * 86_400_000;
  return entries
    .filter((e) => e.group === 'Live music' && isNearEntry(e, nearMiles) && new Date(e.start).getTime() <= last)
    .sort((a, b) => a.start.localeCompare(b.start));
}

/** The page is built for the town: in GIGS_TOWNS, an evening layer that is not 'never', and at least GIGS_MIN gigs. */
export function gigsBuilt(c: Pick<SiteConfig, 'townId' | 'eveningLayer'>, count: number): boolean {
  return GIGS_TOWNS.has(c.townId) && !!c.eveningLayer && c.eveningLayer.mode !== 'never' && count >= GIGS_MIN;
}
