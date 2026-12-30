/** Clubs' own calendars on a big city's pages (owner 26 Dec 2026, Chicago: Green Mill, Buddy Guy's Legends, Andy's, Rosa's, Schubas, Lincoln Hall,
 *  Subterranean; round two Hideout, Martyrs', Metro, Sleeping Village, Beat Kitchen). Resident question: who plays at the jazz and blues clubs tonight, which Ticketmaster does not sell?
 *
 *  The rows (evening_register_entries, written by scripts/refresh_club_calendars.py) become listings of the same kind as Ticketmaster's, so every
 *  page places, folds, ranks and counts them by the rules it has; `club` marks them, `sets` holds the evening's start times.
 *   - A set after midnight ("24:30" on Saturday) keeps Saturday as its day and Sunday 12:30 AM as its instant, so it comes last that evening.
 *   - A show Ticketmaster lists too is one row, Ticketmaster's, by the register's rule (lib/evening-items.ts mergeRegisterShows).
 *   - "Sold out" only when the club or Ticketmaster says so. Nothing here says that tickets are left: no price, no offer. */
import { displayTitle } from './evening-names';
import { DOORS_TO_START_MS, oneShowTitle, oneShowVenue } from './evening-items';
import { DEFAULT_EVENT_MS, localInstantIso } from './local-day';
import { haversineMiles } from './town-boundary';
import type { TicketmasterEvent, TicketmasterFeedItem } from './ticketmaster';

/** One stored evening of a club. `times`: "HH:MM", 24:00 and later = after midnight, still that evening. */
export interface ClubRow { id: number; venueId: string; title: string; day: string; times: string[]; group: string; url: string; soldOut: boolean }
/** The club as configs/<town>.json has it (lib/register-venues.ts clubVenues). */
export interface ClubVenue { venue_id: string; name: string; address: string; postal_code: string; lat: number; lon: number;
  /** Its shows are read from this other venue's calendar (Sleeping Village: Metro's), so its own is not credited as a source. */ calendar_of?: string }
export interface ClubTown { cityName: string; stateCode: string; timezone: string; center: { latitude: number; longitude: number } }

/** Ticketmaster's words for our group, so the one category rule (lib/event-category.ts) reads a club's row too. */
const SOURCE: Record<string, [string, string | null]> = {
  'Live music': ['Music', null], 'Clubs & late': ['Music', 'Dance/Electronic'], Arts: ['Arts & Theatre', null], 'Comedy & shows': ['Arts & Theatre', 'Comedy'], Family: ['Family', 'Family'],
};

const clock = (t: string) => `${String(Number(t.slice(0, 2)) % 24).padStart(2, '0')}:${t.slice(3, 5)}:00`;

export function clubListing(row: ClubRow, venue: ClubVenue, town: ClubTown): TicketmasterFeedItem | null {
  if (row.times.length === 0) return null;
  const [y, m, d] = row.day.split('-').map(Number);
  const starts = row.times.map((t) => localInstantIso({ y, m, d }, Number(t.slice(0, 2)), Number(t.slice(3, 5)), town.timezone));
  const [segment, genre] = SOURCE[row.group] ?? SOURCE['Live music'];
  const event: TicketmasterEvent = {
    id: `club-${row.id}`, title: displayTitle(row.title), attractionId: null, venueId: `club:${venue.venue_id}`, venueName: venue.name,
    venueLatitude: venue.lat, venueLongitude: venue.lon, venueAddress: venue.address, venueCity: town.cityName, venueStateCode: town.stateCode, venueCountryCode: 'US',
    venuePostalCode: venue.postal_code, venueDistanceMiles: haversineMiles(town.center.latitude, town.center.longitude, venue.lat, venue.lon),
    ticketUrl: row.url, imageUrl: null, imageWidth: null, imageHeight: null, priceRangeText: null, priceMin: null, priceMax: null, priceCurrency: null,
    segment, genre, localDate: row.day, localTime: clock(row.times[0]),
    club: true,
    sets: { times: row.times.map(clock), endsAt: new Date(Date.parse(starts[starts.length - 1]) + DEFAULT_EVENT_MS).toISOString(), ...(Number(row.times[0].slice(0, 2)) >= 24 ? { late: true as const } : {}) },
    ...(row.soldOut ? { soldOut: true as const } : {}),
  };
  return { sourceKind: 'ticketmaster', occurs_at: starts[0].replace('.000Z', 'Z'), ticketmasterEvent: event };
}

/** Ticketmaster writes the age into some titles: "Portugal the Man (18 and Over)", "Missio (17+ Event)", "... Tour - Ages 18+". Metro's own title for
 *  13 Jan 2027 has other words after the name, so with the age left in neither title contains the other and the show stood twice. */
const withoutAge = (title: string) => title.replace(/\s*(?:-\s*)?\(?(?:ages?\s*)?\d\d\s*(?:\+|(?:and|&) over)(?:\s*event)?\)?$/i, '') || title;

/** One show in both: Ticketmaster's row and link, the later of two times at most two hours apart (the doors come first), the shorter title unless
 *  the club's names more headliners ("Stuck, Cel Ray"), and the club's "sold out". */
function merged(tm: TicketmasterFeedItem, club: TicketmasterFeedItem): TicketmasterFeedItem {
  const [e, c] = [{ ...tm.ticketmasterEvent, title: withoutAge(tm.ticketmasterEvent.title) }, club.ticketmasterEvent];
  const several = (c.sets?.times.length ?? 0) > 1;
  const gap = Date.parse(club.occurs_at!) - Date.parse(tm.occurs_at ?? club.occurs_at!);
  const clubTime = !tm.occurs_at || several || (gap > 0 && gap <= DOORS_TO_START_MS);
  const more = c.title.toLowerCase().startsWith(`${e.title.toLowerCase()}, `);
  return {
    ...tm, ...(clubTime ? { occurs_at: club.occurs_at } : {}),
    ticketmasterEvent: {
      ...e, title: more || c.title.length < e.title.length ? c.title : e.title, ...(clubTime ? { localTime: c.localTime } : {}),
      ...(several ? { sets: c.sets } : {}), ...(c.soldOut ? { soldOut: true as const } : {}),
    },
  };
}

/** Ticketmaster's listings and the clubs' own, one row per show, shows that are over left out. */
export function withClubShows(tm: TicketmasterFeedItem[], rows: ClubRow[], venues: ClubVenue[], town: ClubTown, now: Date): TicketmasterFeedItem[] {
  const out = [...tm];
  const own: TicketmasterFeedItem[] = [];
  for (const row of rows) {
    const venue = venues.find((v) => v.venue_id === row.venueId);
    const club = venue ? clubListing(row, venue, town) : null;
    if (!club || Date.parse(club.ticketmasterEvent.sets!.endsAt) <= now.getTime()) continue;
    const e = club.ticketmasterEvent;
    const near = (i: number) => Math.abs(Date.parse(out[i].occurs_at ?? club.occurs_at!) - Date.parse(club.occurs_at!));
    const same = out.flatMap((t, i) => (t.ticketmasterEvent.localDate === e.localDate && oneShowVenue(t.ticketmasterEvent.venueName, e.venueName)
      && oneShowTitle(withoutAge(t.ticketmasterEvent.title), e.title) ? [i] : []));
    if (same.length === 0) { own.push(club); continue; }
    const at = same.reduce((best, i) => (near(i) < near(best) ? i : best));
    out[at] = merged(out[at], club);
  }
  return [...out, ...own];
}

/** The clubs a page may name as its sources: those with shows on file from a good reading (`rows`, db.getClubRows). A club whose calendar could not
 *  be read gives the page nothing, so it is not credited (owner 30 Dec 2026: Rosa's Lounge, whose calendar moved to another domain). A venue read
 *  out of another's list (`calendar_of`) has no calendar of its own to name. */
export function creditedClubs(venues: readonly ClubVenue[], rows: readonly ClubRow[]): string[] {
  const withShows = new Set(rows.map((r) => r.venueId));
  return venues.filter((v) => !v.calendar_of && withShows.has(v.venue_id)).map((v) => v.name);
}
