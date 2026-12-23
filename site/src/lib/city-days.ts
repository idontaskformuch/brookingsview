/** /tonight/ and /this-weekend/ in a big city (Chicago, owner 23 Dec 2026, .claude/specs/chicago-tonight-23dec.md). Resident question: what
 *  can I go to in the city this evening, and this weekend?
 *
 *  Built on the /events/ pipeline day by day (lib/new-year-days.ts dayRowBuilder), not on the evening layer, because that pipeline already
 *  lets the city boundary decide what is in the city, folds a show's slots, says "New date" and credits each City Data Portal row.
 *
 *  - A day is built from that day's own slots (perSlot): a run shown once, on its next date, would be missing on every later evening.
 *  - Shows (Ticketmaster) are the list. Library and park programs are their own list under them, never counted with the shows: on Mon 28 Dec
 *    2026 the city has 5 shows and 22 programs after 5 PM.
 *  - A show that plays on several dates is marked `recurring`, so the day's featured card is something that is on that day only.
 *  - Ticketmaster gives no end: a show with several start times stays in the list until the last of them is over.
 *  - Neither list has a page of its own on this site, so the pages carry no Event JSON-LD (owner's rule, 19 and 23 Dec 2026). */
import { getFacilities, getPortalEventStories, type Story } from './db';
import { dayRowBuilder } from './new-year-days';
import { getTicketmasterEventsForTown, groupRepeatSlots, tmSeriesKey, type TicketmasterFeedItem } from './ticketmaster';
import { groupForTicketmaster, type EveningGroup } from './evening-items';
import type { EveningItem } from './evening-threshold';
import { siteConfig } from './site-config';
import { DEFAULT_EVENT_MS, localHourOf, TONIGHT_FROM_HOUR } from './local-day';
import type { EventRowData } from './event-row';
import { inTownVerdict, townGeo } from './place-locality';
import { areaOfPlace } from './areas';
import { DAY_MS } from './units';
import { buildNow } from './build-clock.mjs';

export interface CityDay {
  iso: string;
  shows: EventRowData[];
  nearby: EventRowData[];
  programs: EventRowData[];
}

/** Sport listings that are not an event to go and watch: stadium tours ("Vip Stadium Tour", Wrigley Field), and a game that may never be
 *  played ("Chicago Bears v TBD - NFC Championship Game"). */
const NOT_A_GAME = /\bstadium tour\b|\bTBD\b/i;
/** A hotel package for a show that is listed on its own ("Dru Hill | Official Caesars Ticket + Hotel Packages"). */
const HOTEL_PACKAGE = /\bticket \+ hotel packages?\b/i;

/** An age limit after the title: "3BallMTY (18+ Event)". */
const AGE_NOTE = /\s*\(\d{2}\+[^)]*\)\s*$/;
/** The same night sold twice, once with an age limit in the title ("3BallMTY" and "3BallMTY (18+ Event)", Navy Pier, 2 Jan 2027, 7 PM): the
 *  one without it stays. */
export function withoutAgeTwins(items: TicketmasterFeedItem[]): TicketmasterFeedItem[] {
  const key = (i: TicketmasterFeedItem, title: string) => `${title.trim().toLowerCase()}|${i.ticketmasterEvent.venueName}|${i.occurs_at}`;
  const plain = new Set(items.map((i) => key(i, i.ticketmasterEvent.title)));
  return items.filter((i) => {
    const base = i.ticketmasterEvent.title.replace(AGE_NOTE, '');
    return base === i.ticketmasterEvent.title || !plain.has(key(i, base));
  });
}

/** A drive-in's film without a segment is a film ("ChiTown Drive-In Presents - The Odyssey"), not a band that "presents". */
const DRIVE_IN = /\bdrive-in\b/i;

/** The listings an evening may show. */
export function goingOut(items: TicketmasterFeedItem[]): TicketmasterFeedItem[] {
  return withoutAgeTwins(items).filter((i) => {
    const e = i.ticketmasterEvent;
    return !HOTEL_PACKAGE.test(e.title) && !(e.segment === 'Sports' && NOT_A_GAME.test(e.title));
  });
}

/** The day's slots from `fromHour` on (town clock), by the venue's own date; a listing without a clock time only on a whole day. */
export function slotsOn(items: TicketmasterFeedItem[], iso: string, fromHour: number, tz: string): TicketmasterFeedItem[] {
  return items.filter((i) => i.ticketmasterEvent.localDate === iso
    && (fromHour === 0 || (!!i.occurs_at && localHourOf(new Date(i.occurs_at), tz) >= fromHour)));
}

/** The series (title + venue) that play on more than one date. */
export function repeatingSeries(items: TicketmasterFeedItem[]): Set<string> {
  const days = new Map<string, Set<string>>();
  for (const i of items) {
    const key = tmSeriesKey(i.ticketmasterEvent);
    const day = i.ticketmasterEvent.localDate;
    if (day) (days.get(key) ?? days.set(key, new Set()).get(key)!).add(day);
  }
  return new Set([...days].filter(([, d]) => d.size > 1).map(([k]) => k));
}

/** The community area a show in the city is in, from its own point ("Near North Side"); null without a point or outside the city. */
export function neighborhoodOf(i: TicketmasterFeedItem): string | null {
  const e = i.ticketmasterEvent;
  return siteConfig.areas ? areaOfPlace({ town: e.venueCity, lat: e.venueLatitude, lon: e.venueLongitude }, siteConfig.areas, townGeo(siteConfig))?.name ?? null : null;
}

/** The folded listings of a day, by ticket link: when the last start time is over, whether the show plays on other dates too, and where it is. */
function facts(folded: TicketmasterFeedItem[], repeating: Set<string>): Map<string, { end: string | null; recurring: boolean; area: string | null }> {
  return new Map(folded.map((i) => {
    const e = i.ticketmasterEvent;
    const last = e.run && e.run.slots > 1 ? e.run.lastOccursAt : null;
    return [e.ticketUrl, { end: last ? new Date(Date.parse(last) + DEFAULT_EVENT_MS).toISOString() : null, recurring: repeating.has(tmSeriesKey(e)), area: neighborhoodOf(i) }];
  }));
}

export interface CityDaysInput { ticketmaster: TicketmasterFeedItem[]; programs: Story[]; rowsFor: ReturnType<typeof dayRowBuilder>; tz: string }

/** One day: shows in the city, shows in other towns, and the libraries' and parks' own programs. */
export function cityDay(iso: string, fromHour: number, d: CityDaysInput, repeating = repeatingSeries(d.ticketmaster)): CityDay {
  const folded = groupRepeatSlots(slotsOn(d.ticketmaster, iso, fromHour, d.tz));
  const extra = facts(folded, repeating);
  const mark = (r: EventRowData): EventRowData => {
    const f = r.href ? extra.get(r.href) : undefined;
    return f ? { ...r, place: f.area ? [...r.place, f.area] : r.place, end: r.end ?? f.end, ...(f.recurring ? { recurring: true } : {}) } : r;
  };
  const shows = d.rowsFor(iso, [], folded);
  const dayOf = new Intl.DateTimeFormat('en-CA', { timeZone: d.tz, year: 'numeric', month: '2-digit', day: '2-digit' });
  const own = d.programs.filter((s) => s.occurs_at && dayOf.format(new Date(s.occurs_at)) === iso && localHourOf(new Date(s.occurs_at), d.tz) >= fromHour);
  return { iso, shows: shows.here.map(mark), nearby: shows.nearby.map(mark), programs: d.rowsFor(iso, own, []).here };
}

/** "YYYY-MM-DD" of a local day number. */
export const isoOfDay = (day: number): string => new Date(day * DAY_MS).toISOString().slice(0, 10);

/** The rows the index threshold counts: each evening's shows in the city, one per show, with their evening group. Programs never count. */
export function cityThresholdItems(d: Pick<CityDaysInput, 'ticketmaster' | 'tz'>, firstDay: number, nights: number): (EveningItem & { venue: string | null; group: EveningGroup | null })[] {
  const geo = townGeo(siteConfig);
  const out: (EveningItem & { venue: string | null; group: EveningGroup | null })[] = [];
  for (let day = firstDay; day < firstDay + nights; day++) {
    for (const i of groupRepeatSlots(slotsOn(d.ticketmaster, isoOfDay(day), TONIGHT_FROM_HOUR, d.tz))) {
      const e = i.ticketmasterEvent;
      if (!inTownVerdict({ town: e.venueCity, postal_code: e.venuePostalCode, lat: e.venueLatitude, lon: e.venueLongitude }, geo).inTown) continue;
      out.push({ start: i.occurs_at!, group: DRIVE_IN.test(e.title) ? 'Film' : groupForTicketmaster(e.segment, e.genre, e.title), venue: e.venueName ?? null });
    }
  }
  return out;
}

let memo: Promise<CityDaysInput & { now: Date }> | null = null;

/** The stored rows, read once per build for both pages. */
export function loadCityDays(): Promise<CityDaysInput & { now: Date }> {
  memo ??= (async () => {
    const now = buildNow();
    const [ticketmaster, programs, facilities] = await Promise.all([
      getTicketmasterEventsForTown(siteConfig, { includeSports: true, perSlot: true }), getPortalEventStories(), getFacilities(),
    ]);
    return { ticketmaster: goingOut(ticketmaster), programs, rowsFor: dayRowBuilder(facilities, now), tz: siteConfig.timezone, now };
  })();
  return memo;
}
