/** /gigs/ (owner 4 dec 2026, .claude/specs/ctr-from-impressions-2026-12-04.md point 3 + answer 3): live music tonight, this weekend and
 *  over the next GIGS_DAYS days, from the rows /tonight/ already reads (own calendars, Ticketmaster, the venue register). A gig = a row in
 *  the "Live music" group inside the town (isNearEntry with the town's near radius), starting from now to GIGS_DAYS days ahead.
 *
 *  "Around" = a Live music row outside the near radius but within GIGS_AROUND_MILES of the centre (owner 4 dec p4).
 *
 *  Built, indexed and linked only for a town in GIGS_TOWNS with at least GIGS_MIN gigs in town + Around AND at least GIGS_MIN_IN_TOWN in
 *  town (owner 4 dec p4): under it the page is not built at all (the route gives no path, the host answers 404) and nothing links to it
 *  (owner: "ingen tom sida"). The page lists every row it counts (Around under "Nearby"). Every build prints the counts per town. */
import type { EveningEntry } from './evening-items';
import { isNearEntry } from './evening-page';
import { IN_TOWN_THRESHOLD_MILES } from './ticketmaster';
import type { SiteConfig } from './site-config';
import { siteThresholds } from './thresholds.mjs';

/** At least this many gigs in town + Around (owner 4 dec p4). */
export const GIGS_MIN = siteThresholds().gigs.min;
/** ...and at least this many in the town itself (owner 4 dec p4). */
export const GIGS_MIN_IN_TOWN = siteThresholds().gigs.minInTown;
/** Around reaches this far from the centre (straight-line miles, the row's own distanceMiles). */
export const GIGS_AROUND_MILES = siteThresholds().gigs.aroundMiles;
export const GIGS_DAYS = siteThresholds().gigs.days;
/** Towns that may get the page (owner: Glasgow first; Broomfield on 5 dec p3, Brookings and Moreno Valley off). */
export const GIGS_TOWNS = new Set(['glasgow', 'broomfield_co', 'greater_manchester']);

/** "In town" for gigs: the layer's near radius, else IN_TOWN_THRESHOLD_MILES -- also for a card town (Moreno Valley, Glasgow), where
 *  /tonight/ itself does not split, so "at least 5 in town" means in town and not "anywhere within maxMiles" (owner 4 dec p4). */
export function nearMilesFor(c: Pick<SiteConfig, 'eveningLayer'>): number | undefined {
  const layer = c.eveningLayer;
  if (!layer) return undefined;
  return layer.nearMiles ?? IN_TOWN_THRESHOLD_MILES;
}

/** The gigs among `entries`: Live music, in town, from `now` (not ended) to GIGS_DAYS days ahead, in start order. */
export function gigRows(entries: EveningEntry[], now: Date, nearMiles: number | undefined): EveningEntry[] {
  const last = now.getTime() + GIGS_DAYS * 86_400_000;
  return entries
    .filter((e) => e.group === 'Live music' && isNearEntry(e, nearMiles) && new Date(e.start).getTime() <= last)
    .sort((a, b) => a.start.localeCompare(b.start));
}

/** Around gigs: Live music outside the near radius, with a known distance of at most GIGS_AROUND_MILES, same window, by start.
 *  A row without a distance is in town (isNearEntry), never Around. */
export function aroundGigRows(entries: EveningEntry[], now: Date, nearMiles: number | undefined): EveningEntry[] {
  const last = now.getTime() + GIGS_DAYS * 86_400_000;
  return entries
    .filter((e) => e.group === 'Live music' && !isNearEntry(e, nearMiles) && e.distanceMiles != null && e.distanceMiles <= GIGS_AROUND_MILES
      && new Date(e.start).getTime() <= last)
    .sort((a, b) => a.start.localeCompare(b.start));
}

/** The page is built for the town: in GIGS_TOWNS, an evening layer that is not 'never', at least GIGS_MIN_IN_TOWN gigs in town and at
 *  least GIGS_MIN in town + Around. */
export function gigsBuilt(c: Pick<SiteConfig, 'townId' | 'eveningLayer'>, inTown: number, around: number): boolean {
  return GIGS_TOWNS.has(c.townId) && !!c.eveningLayer && c.eveningLayer.mode !== 'never'
    && inTown >= GIGS_MIN_IN_TOWN && inTown + around >= GIGS_MIN;
}
