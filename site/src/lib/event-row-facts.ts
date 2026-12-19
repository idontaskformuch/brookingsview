/** Per-item facts for an /events/ row that come from outside the start time: the cleaned title, the venue, the neighbourhood, free and kids.
 *  Free: the source's structured cost line decides when there is one ("Free ..." on Glasgow Life), the venue rule (isFreeEvent) only when the
 *  source gave none. Kids: isKidsEvent (gb: the source's own "Kids & families" tag). Nothing here reads the story text for a date. */
import { isFreeEvent, isKidsEvent, type FeedItem } from './events';
import { isFreeByCost, type RowFacts } from './event-day-view';
import { buildNameAliasIndex, splitEventTitleAndVenue } from './images';
import { buildVenueIndex, resolveVenue, type Facility } from './db';
import { categorize, categoryOfEvent } from './event-category';
import { displayTitle as recase } from './evening-names';
import { nearestNeighborhood, normVenue, type NeighborhoodData } from './neighborhoods';
import { otherTownOf } from './place-locality';

export interface FactsContext {
  cityName: string;
  facilities: Facility[];
  areas: NeighborhoodData | null;
}

export function makeRowFacts(ctx: FactsContext): (item: FeedItem) => RowFacts {
  const aliasIndex = buildNameAliasIndex(ctx.facilities);
  const venueIndex = buildVenueIndex(ctx.facilities);
  return (item) => {
    if (item.sourceKind === 'ticketmaster') {
      // Ticketmaster (owner 2026-11-26): its venue, its own segment and genre for the category (categorize: source, title, venue).
      const e = item.ticketmasterEvent;
      const venue = e.venueName || null;
      return {
        title: recase(e.title), venue, area: null, free: false, kids: isKidsEvent(item), teens: false,
        cat: categorize({ source: [e.segment, e.genre], title: e.title, venue }),
      };
    }
    if (item.sourceKind === 'arts') {
      const venue = item.event.location || null;
      return { title: recase(item.event.title), venue, area: null, free: false, kids: isKidsEvent(item), teens: false, cat: categoryOfEvent(item.event.title, item.event.primary_category, venue) };
    }
    const { story } = item;
    if (story.generated_by === 'portal') {
      // A City Data Portal listing (lib/portal-events.ts): the record's own venue and point, never a facility matched by name; no price.
      const m = story.meta;
      const venue = m?.venue ?? null;
      const area = ctx.areas && m?.lat != null && m?.lon != null ? nearestNeighborhood(m.lat, m.lon, ctx.areas.areas) : null;
      const teens = /\b(teens?|young adults?)\b/i.test(m?.audience ?? '');
      return { title: recase(story.title), venue, area, elsewhere: null, free: false, kids: isKidsEvent(item), teens, cat: categoryOfEvent(story.title, m?.category, venue) };
    }
    const { displayTitle, venue: titleVenue } = splitEventTitleAndVenue(story.title, ctx.cityName, aliasIndex);
    const facility = resolveVenue(venueIndex, story.venue_raw);
    const venue = titleVenue ?? story.meta?.venue ?? facility?.name ?? null;
    const byCoords = ctx.areas && facility?.lat != null && facility?.lon != null ? nearestNeighborhood(facility.lat, facility.lon, ctx.areas.areas) : null;
    // A venue whose own address names another town is labelled as such, never given one of this town's areas (owner 2026-11-26:
    // Farm House Collective, Riverside, on the Moreno Valley site -> "Nearby · Riverside"; lib/place-locality.ts).
    const elsewhere = facility ? otherTownOf(facility, ctx.cityName) : null;
    const area = elsewhere ? `Nearby · ${elsewhere}` : byCoords ?? (ctx.areas && venue ? ctx.areas.venues[normVenue(venue)] ?? null : null);
    const byCost = isFreeByCost(story.meta?.cost);
    const teens = /\b(teens?|young adults?)\b/i.test(story.meta?.audience ?? '');
    return { title: recase(displayTitle), venue, area, elsewhere, free: byCost ?? isFreeEvent(item, ctx.facilities), kids: isKidsEvent(item), teens, cat: categoryOfEvent(displayTitle, story.meta?.category, venue) };
  };
}
