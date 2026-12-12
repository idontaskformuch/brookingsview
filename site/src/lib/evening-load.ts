/** The evening rows as /tonight/ builds them (same sources and options), loaded ONCE per build process and shared by every page that
 *  needs them besides /tonight/ itself: /gigs/, the menu's /gigs/ gate (BaseLayout) and the front page's links. One loader, so the
 *  count that decides whether /gigs/ is built and linked is the count the page itself lists. */
import { getUpcomingStories, getUpcomingArtsEvents, getFacilities, getEveningRegister, type Facility } from './db';
import { buildEventFeed, isFreeEvent, ownVenueCity } from './events';
import { getTicketmasterEventsForTown, type TicketmasterFeedItem } from './ticketmaster';
import { buildEveningEntries, type EveningEntry } from './evening-items';
import { neighborhoodsFor, withNeighborhoods } from './neighborhoods';
import { withSeasonEntries } from './holiday-page-build';
import { siteConfig } from './site-config';
import { aroundGigRows, gigRows, gigsBuilt, nearMilesFor, GIGS_AROUND_MILES, GIGS_DAYS } from './gigs';
import { buildNow } from './build-clock.mjs';

export interface EveningData {
  now: Date;
  entries: EveningEntry[];
  ticketmaster: TicketmasterFeedItem[];
  facilities: Facility[];
  /** Gigs (lib/gigs.ts) and whether /gigs/ is built for the town. */
  gigs: EveningEntry[];
  /** Around gigs (lib/gigs.ts aroundGigRows): count toward the threshold and are listed under "Nearby". */
  aroundGigs: EveningEntry[];
  gigsBuilt: boolean;
}

let cached: Promise<EveningData> | null = null;

async function load(): Promise<EveningData> {
  const layer = siteConfig.eveningLayer;
  const now = process.env.FRONT_PAGE_NOW ? new Date(process.env.FRONT_PAGE_NOW) : buildNow();
  if (!layer) return { now, entries: [], ticketmaster: [], facilities: [], gigs: [], aroundGigs: [], gigsBuilt: false };
  const tz = siteConfig.timezone;
  const [stories, arts, facilities] = await Promise.all([getUpcomingStories(['event'], 200), getUpcomingArtsEvents(60), getFacilities()]);
  const { items } = buildEventFeed(stories, arts, tz);
  const ticketmaster = siteConfig.hasWhatsOn ? await getTicketmasterEventsForTown(siteConfig, { includeSports: layer.includeTicketmasterSports }) : [];
  const register = layer.register ? await getEveningRegister() : [];
  const checked = new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
  const areaData = neighborhoodsFor(siteConfig.townId);
  const entries = await withSeasonEntries(withNeighborhoods(buildEveningEntries({
    feed: items, ticketmaster, register, now, timezone: tz, checked, cityName: siteConfig.cityName, townId: siteConfig.townId, venueMiles: areaData?.venueMiles,
    isFree: (i) => isFreeEvent(i, facilities),
    venueCity: (i) => ownVenueCity(i, facilities),
    ticketmasterMaxMiles: layer.maxMiles,
    includeTicketmasterSports: layer.includeTicketmasterSports,
  }), areaData, siteConfig.cityName), now, tz);
  const gigs = gigRows(entries, now, nearMilesFor(siteConfig));
  const aroundGigs = aroundGigRows(entries, now, nearMilesFor(siteConfig));
  const built = gigsBuilt(siteConfig, gigs.length, aroundGigs.length);
  console.log(`[gigs] ${siteConfig.townId}: ${gigs.length} in town + ${aroundGigs.length} Around (<= ${GIGS_AROUND_MILES} mi) in the next ${GIGS_DAYS} days -> /gigs/ ${built ? 'built' : 'not built'}`);
  return { now, entries, ticketmaster, facilities, gigs, aroundGigs, gigsBuilt: built };
}

export function loadEveningData(): Promise<EveningData> {
  cached ??= load();
  return cached;
}
