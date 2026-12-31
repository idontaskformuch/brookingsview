/** /live-music/ in a big city (siteConfig.liveMusicPage, Chicago, owner 26 Dec 2026): what /gigs/ is in the other towns. Resident question: where can I
 *  hear live music tonight, this weekend and over the next two weeks?
 *
 *  The rows of /tonight/ and /this-weekend/ (lib/city-days.ts: Ticketmaster and the clubs' own calendars), today first, GIGS_DAYS days. A concert = the
 *  "Live music" group, by /gigs/'s own rule: a DJ or club night is out when its title says so or when it starts at CLUB_FROM_HOUR or later
 *  (lib/evening-items.ts settleGroup). At the clubs whose calendars we read, the reader has already said which rows are club nights.
 *  The town's config names the venues with a rule of their own (SiteConfig.liveMusicPage).
 *  Built and linked only with GIGS_MIN concerts, GIGS_MIN_IN_TOWN of them in the city: never an empty page. */
import { cityDay, DRIVE_IN, isoOfDay, loadCityDays, repeatingSeries, slotsOn, type CityDaysInput, type CityShow } from './city-days';
import { groupForTicketmaster, settleGroup, type EveningGroup } from './evening-items';
import type { EventRowData } from './event-row';
import { rowEnvFor, rowFromTicketmaster } from './event-row';
import { GIGS_AROUND_MILES, GIGS_DAYS, GIGS_MIN, GIGS_MIN_IN_TOWN } from './gigs';
import { categorize } from './event-category';
import { hasEnded, localDayNumber, localHourOf } from './local-day';
import { siteConfig } from './site-config';
import { groupRepeatSlots, type TicketmasterFeedItem } from './ticketmaster';

export interface LiveMusicDay { day: number; iso: string; here: CityShow[]; nearby: EventRowData[] }

export function musicGroup(i: TicketmasterFeedItem, tz: string, rules = siteConfig.liveMusicPage): EveningGroup | null {
  const e = i.ticketmasterEvent;
  if (DRIVE_IN.test(e.title)) return 'Film';
  const at = (venue: string) => `${(e.venueName ?? '').toLowerCase()} `.startsWith(`${venue.toLowerCase()} `);
  const hour = i.occurs_at ? localHourOf(new Date(i.occurs_at), tz) : null;
  if (hour !== null && rules?.clubNights.some((c) => at(c.venue) && (hour >= c.fromHour || hour < 5))) return 'Clubs & late';
  const group = groupForTicketmaster(e.segment, e.genre, e.title);
  // No genre at a music venue (PureSoul, City Winery): a concert when nothing else names what it is.
  const unnamed = [e.segment, e.genre].every((s) => !s || /^undefined$/i.test(s));
  if (!group && unnamed && rules?.concertVenues.some(at) && categorize({ source: [], title: e.title }) === null) return 'Live music';
  return e.club || !i.occurs_at ? group : settleGroup(group, e.title, i.occurs_at, tz);
}

/** The concerts day by day; days without one are left out. */
export function liveMusicDays(d: CityDaysInput, now: Date): LiveMusicDay[] {
  const repeating = repeatingSeries(d.ticketmaster);
  const first = localDayNumber(now, d.tz);
  const env = rowEnvFor(siteConfig, now);
  const music = { ...d, eve: d.eve && { ...d.eve, shows: [] }, programs: [], ticketmaster: d.ticketmaster.filter((i) => i.occurs_at && musicGroup(i, d.tz) === 'Live music') };
  const out: LiveMusicDay[] = [];
  for (let day = first; day < first + GIGS_DAYS; day++) {
    const iso = isoOfDay(day);
    const slots = groupRepeatSlots(slotsOn(music.ticketmaster, iso, 0, d.tz));
    // Two shows a day say both times ("7 PM & 10 PM"), not "2 start times".
    const times = new Map(slots.filter((i) => i.ticketmasterEvent.run).map((i) => [i.ticketmasterEvent.ticketUrl, rowFromTicketmaster(i, env).time]));
    const miles = new Map(slots.map((i) => [i.ticketmasterEvent.ticketUrl, i.ticketmasterEvent.venueDistanceMiles]));
    const plain = <T extends EventRowData>(r: T): T => (r.href && times.get(r.href) ? { ...r, time: times.get(r.href)!, extra: r.extra.filter((x) => !/^\d+ start times$/.test(x)) } : r);
    const on = (r: EventRowData) => !r.start || !hasEnded({ start: r.start, end: r.end }, now, d.tz);
    const rows = cityDay(iso, 0, music, repeating);
    const here = rows.shows.filter(on).map(plain);
    const nearby = rows.nearby.filter((r) => on(r) && (miles.get(r.href ?? '') ?? Infinity) <= GIGS_AROUND_MILES).map(plain);
    if (here.length + nearby.length > 0) out.push({ day, iso, here, nearby });
  }
  return out;
}

let memo: Promise<{ days: LiveMusicDay[]; now: Date; tz: string } | null> | null = null;

/** The page's days for this build, or null when it is not built. One answer for the page, the menu, the footer and the links. */
export function loadLiveMusic(): Promise<{ days: LiveMusicDay[]; now: Date; tz: string } | null> {
  memo ??= (async () => {
    if (!siteConfig.liveMusicPage || !siteConfig.cityEvenings) return null;
    const data = await loadCityDays();
    const days = liveMusicDays(data, data.now);
    const here = days.reduce((n, d) => n + d.here.length, 0), nearby = days.reduce((n, d) => n + d.nearby.length, 0);
    const built = here >= GIGS_MIN_IN_TOWN && here + nearby >= GIGS_MIN;
    console.log(`[live-music] ${siteConfig.townId}: ${here} in the city + ${nearby} nearby in the next ${GIGS_DAYS} days -> /live-music/ ${built ? 'built' : 'not built'}; per day ${days.map((d) => `${d.iso} ${d.here.length}`).join(', ')}`);
    return built ? { days, now: data.now, tz: data.tz } : null;
  })();
  return memo;
}
