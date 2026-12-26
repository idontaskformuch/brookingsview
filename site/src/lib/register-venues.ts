/** Per-venue settings of the curated evening register (configs/<town>.json `evening_register.venues`), read by the site. */
import type { ClubVenue } from './club-shows';
interface RegisterVenueConfig { venue_id: string; dates_confirm_holidays?: boolean; reader?: string }
const TOWN_CONFIGS = import.meta.glob<{ town_id: string; evening_register?: { venues?: RegisterVenueConfig[] } }>('../../../configs/*.json', { eager: true, import: 'default' });

/** False when the venue's page is a weekly schedule that gets its dates by itself: a date there is not a confirmation that something is on
 *  at Christmas or New Year (owner 23 Dec 2026, The Old Man Bar's happy hour on Dec 25). True for every other venue. */
export function registerDatesConfirmHolidays(townId: string, venueId: string): boolean {
  const venues = Object.values(TOWN_CONFIGS).find((c) => c.town_id === townId)?.evening_register?.venues ?? [];
  return venues.find((v) => v.venue_id === venueId)?.dates_confirm_holidays !== false;
}

/** The clubs whose own calendars are read (`reader`, scripts/refresh_club_calendars.py), with their addresses and points. */
export function clubVenues(townId: string): ClubVenue[] {
  const venues = Object.values(TOWN_CONFIGS).find((c) => c.town_id === townId)?.evening_register?.venues ?? [];
  return venues.filter((v) => v.reader) as unknown as ClubVenue[];
}
