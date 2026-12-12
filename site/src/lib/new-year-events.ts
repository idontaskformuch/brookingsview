/** /new-year/'s events (search-fixes Phase 2, owner 2026-12-10): the evening layer's rows (the town's event calendars, Ticketmaster,
 *  the venue register, the open holiday page's rows), the same pipeline as /this-weekend/, grouped per day for Dec 31 - Jan 2.
 *  Reads the database at build time; the grouping is lib/evening-weekend.ts daySection. */
import { getEveningRegister, getFacilities, getUpcomingArtsEvents, getUpcomingStories } from './db';
import { buildEventFeed, isFreeEvent } from './events';
import { siteConfig } from './site-config';
import { getTicketmasterEventsForTown, IN_TOWN_THRESHOLD_MILES } from './ticketmaster';
import { buildEveningEntries } from './evening-items';
import { neighborhoodsFor, withNeighborhoods } from './neighborhoods';
import { withSeasonEntries } from './holiday-page-build';
import { eveningSportGamesForTown } from './sports-hub-page';
import { daySection, type WeekendSection } from './evening-weekend';
import { buildNow } from './build-clock.mjs';

const DAY = 86_400_000;
/** Upcoming rows read: enough to reach Jan 2 from early December (the weekend page reads 200 for three days). */
const STORY_LIMIT = 3000;
const ARTS_LIMIT = 1000;
const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

export interface NewYearDay extends Omit<WeekendSection, 'kind'> { iso: string; heading: string; dateLabel: string }

/** "Thursday 31 December" (en-GB) / "Thursday, December 31" (en-US); without the weekday when the heading already is it. */
export function newYearDateLabel(iso: string, locale: 'en-US' | 'en-GB', withWeekday = true): string {
  const d = new Date(Date.parse(`${iso}T00:00:00Z`));
  const wd = WEEKDAYS[d.getUTCDay()];
  const mon = MONTHS[d.getUTCMonth()];
  const date = locale === 'en-GB' ? `${d.getUTCDate()} ${mon}` : `${mon} ${d.getUTCDate()}`;
  return withWeekday ? (locale === 'en-GB' ? `${wd} ${date}` : `${wd}, ${date}`) : date;
}

/** The heading of a day: Dec 31 by its own name (Hogmanay / New Year's Eve), Jan 1 "New Year’s Day", any other day its weekday. */
export function newYearHeading(iso: string, eve: string): string {
  if (iso.endsWith('-12-31')) return eve;
  if (iso.endsWith('-01-01')) return 'New Year’s Day';
  return WEEKDAYS[new Date(Date.parse(`${iso}T00:00:00Z`)).getUTCDay()];
}

/** The days' sections, in order; a day without rows has count 0 (the page leaves it out). */
export async function newYearEveningDays(isos: string[], eve: string): Promise<NewYearDay[]> {
  const layer = siteConfig.eveningLayer;
  if (!layer) return [];
  const now = buildNow();
  const tz = siteConfig.timezone;
  const [stories, arts, facilities] = await Promise.all([getUpcomingStories(['event'], STORY_LIMIT), getUpcomingArtsEvents(ARTS_LIMIT), getFacilities()]);
  const { items } = buildEventFeed(stories, arts, tz);
  const tm = siteConfig.hasWhatsOn ? await getTicketmasterEventsForTown(siteConfig, { includeSports: layer.includeTicketmasterSports }) : [];
  const register = layer.register ? await getEveningRegister() : [];
  const checked = new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
  const areaData = neighborhoodsFor(siteConfig.townId);
  const entries = await withSeasonEntries(withNeighborhoods(buildEveningEntries({
    feed: items, ticketmaster: tm, register, now, timezone: tz, checked, cityName: siteConfig.cityName, townId: siteConfig.townId, venueMiles: areaData?.venueMiles,
    isFree: (i) => isFreeEvent(i, facilities),
    ticketmasterMaxMiles: layer.maxMiles,
    includeTicketmasterSports: layer.includeTicketmasterSports,
    sport: await eveningSportGamesForTown(),
  }), areaData, siteConfig.cityName), now, tz);
  const locale = siteConfig.country === 'gb' ? 'en-GB' : 'en-US';
  const days = isos.map((iso) => ({
    ...daySection(entries, Date.parse(`${iso}T00:00:00Z`) / DAY, tz, 0, undefined, layer.nearMiles ?? IN_TOWN_THRESHOLD_MILES),
    iso, heading: newYearHeading(iso, eve), dateLabel: newYearDateLabel(iso, locale, WEEKDAYS.includes(newYearHeading(iso, eve)) === false),
  }));
  console.log(`[new-year] ${siteConfig.townId}: ${days.map((d) => `${d.iso} ${d.count}`).join(', ')}`);
  return days;
}
