/** Area hubs (A7a): everything /area/<slug>/ and /area/ show, loaded ONCE per build and shared by every hub and the index, so the
 *  index's noindex decision and each hub's can never disagree. Rules: lib/areas.ts (pure). Data only from the town's own tables
 *  and the same pipelines /city-hall/, /events/ and /facilities/ use; derived at build time, no area_id writes (decision 5). */
import { siteConfig, type AreaRecord, type AreasConfig } from './site-config';
import {
  getMeetingRowsForView, getRecentMeetingRows, getMeetingAuthorityStats, getFacilities, getAreaListedPlaces, isPublicPlace, getUpcomingStories, getPortalEventStories,
  getUpcomingArtsEvents, buildVenueIndex, resolveVenue, type Facility, type AreaListedPlace,
} from './db';
import { MEETINGS_TOWNS, buildMeetings, isUpcoming, type MeetingRow, type MeetingView } from './meetings-view';
import { upcomingRow, type MeetingRowData } from './meeting-rows';
import { storyHref } from './content-slugs';
import { buildTownEventsView } from './events-town-view';
import { getTicketmasterEventsForTown } from './ticketmaster';
import { rowEnvFor, rowFromDayRow, labelOfDay, type DayGroupData, type EventRowData } from './event-row';
import { makeRowFacts } from './event-row-facts';
import { neighborhoodsFor } from './neighborhoods';
import type { DayRow } from './event-day-view';
import type { FeedItem } from './events';
import { townGeo } from './place-locality';
import { buildNow, buildNowMs } from './build-clock.mjs';
import { todayInTown } from './meetings-data';
import {
  AREA_BLOCK_MAX, areaEventCandidates, areaListedIn, areaMeetingStats, areaOfPlace, areasProblems, hubIndexDecision, meetingInArea, type HubIndexDecision,
} from './areas';

export interface AreaHubData {
  area: AreaRecord;
  upcoming: MeetingRowData[];
  recent: MeetingRowData[];
  /** upcoming events in the area within AREA_EVENTS_HORIZON_DAYS, a DayGroup per day, at most AREA_BLOCK_MAX rows in all */
  eventDays: DayGroupData<EventRowData>[];
  facilities: Facility[];
  /** area-only places in the area (Chicago Park District parks, lib/db.ts AREA_ONLY_PLACE_METHODS): listed, never linked to a page.
   *  The places block shows facilities first, then these, AREA_BLOCK_MAX in all (lib/areas.ts areaPlaceRows). */
  parks: AreaListedPlace[];
  decision: HubIndexDecision;
}

/** cityWideMeetings: the next council/committee meetings every hub shows as one shared list (AreasConfig.cityWideMeetings), [] else. */
export interface AreasData { areas: AreasConfig; hubs: AreaHubData[]; cityWideMeetings: MeetingRowData[] }

let cached: Promise<AreasData | null> | null = null;

/** null when the site has no areas. The ::error:: alert for a verified source gone quiet is printed once per build here. */
export function loadAreas(): Promise<AreasData | null> {
  cached ??= load();
  return cached;
}

export const CITY_WIDE_MEETINGS_MAX = 3;

async function load(): Promise<AreasData | null> {
  const areas = siteConfig.areas;
  if (!areas || areas.list.length === 0) return null;
  const problems = areasProblems(areas, siteConfig.inTown.authorities);
  if (problems.length) throw new Error(`[area] ${siteConfig.townId}: invalid SiteConfig.areas: ${problems.join('; ')}`);
  const cfg = MEETINGS_TOWNS[siteConfig.townId] ?? null;
  const todayYmd = todayInTown();
  const geo = townGeo({ townId: siteConfig.townId, cityName: siteConfig.cityName });

  const [upcomingRows, recentRows, stats, allFacilities, stories, arts, ticketmaster, areaListed] = await Promise.all([
    getMeetingRowsForView(), getRecentMeetingRows(60), getMeetingAuthorityStats(), getFacilities(),
    getUpcomingStories(['event'], 120), getUpcomingArtsEvents(40),
    getTicketmasterEventsForTown(siteConfig, { includeSports: true }), getAreaListedPlaces(),
  ]);
  const facilities = allFacilities.filter(isPublicPlace);

  const toRows = (rows: MeetingRow[], area: AreaRecord): MeetingView[] =>
    cfg ? buildMeetings(rows.filter((r) => meetingInArea(r.authority_id, area, areas)), siteConfig.timezone, siteConfig.meetingsHaveTime, undefined, cfg) : [];
  const asRow = (m: MeetingView) => upcomingRow(m, cfg!.locale, cfg!.portal, storyHref);

  // Events: the in-town days of the /events/ pipeline (lib/events-town-view.ts), each row placed by its venue's postcode / address.
  const now = buildNow();
  // City Data Portal listings (owner 19 Dec 2026) are rows here too, placed by the record's own point (below).
  const { view, furtherOutAll } = buildTownEventsView([...stories, ...(await getPortalEventStories())], arts, allFacilities, now, ticketmaster);
  const venueIndex = buildVenueIndex(allFacilities);
  const areaOfItem = (item: FeedItem): AreaRecord | null => {
    if (item.sourceKind === 'ticketmaster') {
      const e = item.ticketmasterEvent;
      return areaOfPlace({ town: e.venueCity, postal_code: e.venuePostalCode, lat: e.venueLatitude, lon: e.venueLongitude }, areas, geo);
    }
    if (item.sourceKind === 'story' && item.story.generated_by === 'portal') {
      const m = item.story.meta;
      return m?.lat != null && m?.lon != null ? areaOfPlace({ town: null, postal_code: null, lat: m.lat, lon: m.lon }, areas, geo) : null;
    }
    if (item.sourceKind === 'story') {
      const f = resolveVenue(venueIndex, item.story.venue_raw);
      return f ? areaOfPlace(f, areas, geo) : null;
    }
    return null;
  };
  // The next AREA_BLOCK_MAX listings within AREA_EVENTS_HORIZON_DAYS, any source (owner 19 Dec 2026: only the /events/ days left most
  // Chicago areas empty, e.g. Bridgeport and North Center). furtherOutAll is already in start order.
  const dayRows: DayRow[] = areaEventCandidates(view.days.flatMap((d) => d.rows), furtherOutAll);
  const rowArea = new Map(dayRows.map((r) => [r.item, areaOfItem(r.item)?.slug ?? null]));
  const rowEnv = rowEnvFor(siteConfig, now);
  const rowFacts = makeRowFacts({ cityName: siteConfig.cityName, facilities: allFacilities, areas: neighborhoodsFor(siteConfig.townId) });

  const hubs = areas.list.map((area): AreaHubData => {
    const upcoming = toRows(upcomingRows, area).filter((m) => isUpcoming(m, buildNowMs(), todayYmd)).slice(0, AREA_BLOCK_MAX).map(asRow);
    const recent = toRows(recentRows, area).filter((m) => !m.cancelled && !m.quorumNotice).slice(-3).reverse().map(asRow);
    const mine = dayRows.filter((r) => rowArea.get(r.item) === area.slug).slice(0, AREA_BLOCK_MAX);
    const eventDays: DayGroupData<EventRowData>[] = [];
    for (const r of mine) {
      let g = eventDays.find((d) => d.key === r.dayKey);
      if (!g) eventDays.push(g = { key: r.dayKey, label: labelOfDay(r.dayKey, rowEnv.now, rowEnv.country, rowEnv.tz), rows: [] });
      g.rows.push(rowFromDayRow(r, rowEnv, rowFacts));
    }
    const facs = facilities.filter((f) => areaOfPlace(f, areas, geo)?.slug === area.slug);
    const parks = areaListed.filter((p) => areaListedIn(p, area.slug, () => areaOfPlace({ town: null, postal_code: null, lat: p.lat, lon: p.lon }, areas, geo)?.slug));
    const blocksWithRows = [upcoming.length + recent.length > 0, mine.length > 0, facs.length + parks.length > 0].filter(Boolean).length;
    const decision = hubIndexDecision({ areas, area, stats: areaMeetingStats(stats, area, areas), todayYmd, blocksWithRows });
    if (decision.alert) console.error(`::error::${decision.alert}`);
    console.log(`[area] ${siteConfig.townId} /area/${area.slug}/: ${decision.reason} (meetings ${upcoming.length}+${recent.length}, events ${mine.length}, facilities ${facs.length}, parks ${parks.length})`);
    return { area, upcoming, recent, eventDays, facilities: facs, parks, decision };
  });
  // C-10: the whole council's next meetings, the same on every hub; not part of any hub's blocksWithRows above.
  const cityWideMeetings = areas.cityWideMeetings && cfg
    ? buildMeetings(upcomingRows, siteConfig.timezone, siteConfig.meetingsHaveTime, undefined, cfg)
      .filter((m) => isUpcoming(m, buildNowMs(), todayYmd) && !m.cancelled && !m.postponed && !m.quorumNotice)
      .slice(0, CITY_WIDE_MEETINGS_MAX).map(asRow)
    : [];
  return { areas, hubs, cityWideMeetings };
}
