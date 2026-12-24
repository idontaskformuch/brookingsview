/** /tonight/ and /this-weekend/ in a big city (Chicago, owner 23 Dec 2026, .claude/specs/chicago-tonight-23dec.md). Resident question: what
 *  can I go to in the city this evening, and this weekend?
 *
 *  Built on the /events/ pipeline day by day (lib/new-year-days.ts dayRowBuilder), not on the evening layer, because that pipeline already
 *  lets the city boundary decide what is in the city, folds a show's slots, says "New date" and credits each City Data Portal row.
 *
 *  - A day is built from that day's own slots (perSlot): a run shown once, on its next date, would be missing on every later evening.
 *  - Shows (Ticketmaster) are the list. Library and park programs are their own list under them, never counted with the shows: on Mon 28 Dec
 *    2026 the city has 5 shows and 22 programs after 5 PM.
 *  - A show that plays on several dates is marked `recurring`: at venues of one size it comes after the ones on that day only. A game is
 *    never a run: the Bulls meet the Pistons at home twice a season under one title.
 *  - Ticketmaster gives no end: a show with several start times stays in the list until the last of them is over.
 *  - Neither list has a page of its own on this site, so the pages carry no Event JSON-LD (owner's rule, 19 and 23 Dec 2026). */
import { getFacilities, getPortalEventStories, type Story } from './db';
import { dayRowBuilder, EVE_TITLE } from './new-year-days';
import { getTicketmasterEventsForTown, groupRepeatSlots, tmSeriesKey, type TicketmasterFeedItem } from './ticketmaster';
import { groupForTicketmaster, type EveningGroup } from './evening-items';
import type { EveningItem } from './evening-threshold';
import { siteConfig } from './site-config';
import { DEFAULT_EVENT_MS, localHourOf, localMidnightIso, TONIGHT_FROM_HOUR } from './local-day';
import { eventClock } from './time';
import type { EventRowData } from './event-row';
import { inTownVerdict, townGeo } from './place-locality';
import { areaOfPlace } from './areas';
import { DAY_MS } from './units';
import { buildNow } from './build-clock.mjs';
import { isRecurring } from './day-digest';
import { venueSizeFor } from './venue-tiers';
import type { SoldOut, VenueShow } from '../config/new-year/facts';

/** A show in the city with its venue's size (lib/venue-tiers.ts venueSizeFor: places, 0 = small or unknown). `game`: a sport listing. */
export type CityShow = EventRowData & { size?: number; game?: boolean };

export interface CityDay {
  iso: string;
  shows: CityShow[];
  nearby: EventRowData[];
  programs: EventRowData[];
}

/** Sport listings that are not an event to go and watch: stadium tours ("Vip Stadium Tour", Wrigley Field), and a game that may never be
 *  played ("Chicago Bears v TBD - NFC Championship Game"). */
const NOT_A_GAME = /\bstadium tour\b|\bTBD\b/i;
/** A hotel package for a show that is listed on its own ("Dru Hill | Official Caesars Ticket + Hotel Packages"). */
const HOTEL_PACKAGE = /\bticket \+ hotel packages?\b/i;

/** A kind of ticket sold as its own listing, not a show: "Greensky Bluegrass with Holly Bowling 2 Day Pass (Valid 12/30 - 12/31)", "Reggies
 *  Rooftop New Years Eve Package", "MVP Court Pass (Check In By 1:30PM)", "Ultimate Fan Pass: 30-min Exclusive On-court Access ...",
 *  "Limited Edition Rivals Replica Game Ball From Spalding" (owner 24 Dec 2026). */
const TICKET_TYPE = /\b(?:\d+|two|three)[- ]day\b.*\bpass\b|\b(?:court|fan|festival) pass\b|\bpackage\b|\breplica game ball\b/i;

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

/** One night sold on two sites under one title ("Whethan", Navy Pier, 31 Dec, 7 PM, on Ticketmaster and Tixr) is one show with one start
 *  time, not "2 start times": the first listing stays. */
function withoutSameNight(items: TicketmasterFeedItem[]): TicketmasterFeedItem[] {
  const seen = new Set<string>();
  return items.filter((i) => {
    const e = i.ticketmasterEvent;
    const key = `${e.title.trim().toLowerCase()}|${e.venueName}|${i.occurs_at ?? e.localDate}`;
    return !seen.has(key) && !!seen.add(key);
  });
}

/** The listings an evening may show. */
export function goingOut(items: TicketmasterFeedItem[]): TicketmasterFeedItem[] {
  return withoutSameNight(withoutAgeTwins(items)).filter((i) => {
    const e = i.ticketmasterEvent;
    return !HOTEL_PACKAGE.test(e.title) && !TICKET_TYPE.test(e.title) && !(e.segment === 'Sports' && NOT_A_GAME.test(e.title));
  });
}

/** The day's slots from `fromHour` to before `toHour` (town clock), by the venue's own date; a listing without a clock time only when the
 *  part of the day starts at midnight. */
export function slotsOn(items: TicketmasterFeedItem[], iso: string, fromHour: number, tz: string, toHour = 24): TicketmasterFeedItem[] {
  return items.filter((i) => i.ticketmasterEvent.localDate === iso && inHours(i.occurs_at, fromHour, toHour, tz));
}

function inHours(at: string | null, from: number, to: number, tz: string): boolean {
  if (!at) return from === 0;
  const h = localHourOf(new Date(at), tz);
  return h >= from && h < to;
}

export const SOLD_OUT_LABEL = 'Sold out';

/** The one ranking of a day's shows (owner 24 Dec 2026), for the front page's lists and the day's featured card: the largest venues first; at
 *  one size the shows on that day only, then the earliest. A sold-out show comes last. */
export function byVenueSize(shows: CityShow[]): CityShow[] {
  const gone = (r: CityShow) => Number(r.extra.includes(SOLD_OUT_LABEL));
  return [...shows].sort((a, b) => gone(a) - gone(b) || (b.size ?? 0) - (a.size ?? 0) || Number(isRecurring(a)) - Number(isRecurring(b))
    || (a.start ?? '').localeCompare(b.start ?? ''));
}

/** The show a day opens with: the first of byVenueSize; null when no show left to buy is at a medium or large venue (the day block then picks
 *  as everywhere else). */
export function topShow(shows: CityShow[]): CityShow | null {
  return byVenueSize(shows).find((r) => r.href && (r.size ?? 0) > 0 && !r.extra.includes(SOLD_OUT_LABEL)) ?? null;
}

/** The day's shows with the `open` that are seen without a click first: the largest venues (owner 24 Dec 2026: the Bulls lay under "10 more"
 *  because the list opened with the day's earliest), printed by time; the rest follow, by time too. */
export function largestOpen(shows: CityShow[], open: number): CityShow[] {
  if (shows.length <= open) return shows;
  const top = topShow(shows);
  const size = (r: CityShow) => (r === top ? Infinity : r.size ?? 0);
  const seen = new Set([...shows].sort((a, b) => (size(a) === size(b) ? 0 : size(b) - size(a))).slice(0, open));
  return [...shows.filter((r) => seen.has(r)), ...shows.filter((r) => !seen.has(r))];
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
function facts(folded: TicketmasterFeedItem[], repeating: Set<string>): Map<string, { end: string | null; recurring: boolean; area: string | null; size: number; game: boolean }> {
  return new Map(folded.map((i) => {
    const e = i.ticketmasterEvent;
    const last = e.run && e.run.slots > 1 ? e.run.lastOccursAt : null;
    return [e.ticketUrl, { end: last ? new Date(Date.parse(last) + DEFAULT_EVENT_MS).toISOString() : null, recurring: e.segment !== 'Sports' && repeating.has(tmSeriesKey(e)), area: neighborhoodOf(i),
      size: venueSizeFor(siteConfig.townId, e.venueName, e.venueId), game: e.segment === 'Sports' }];
  }));
}

export interface CityDaysInput { ticketmaster: TicketmasterFeedItem[]; programs: Story[]; rowsFor: ReturnType<typeof dayRowBuilder>; tz: string }

/** One day: shows in the city, shows in other towns, and the libraries' and parks' own programs. */
export function cityDay(iso: string, fromHour: number, d: CityDaysInput, repeating = repeatingSeries(d.ticketmaster), toHour = 24): CityDay {
  const folded = groupRepeatSlots(slotsOn(d.ticketmaster, iso, fromHour, d.tz, toHour));
  const extra = facts(folded, repeating);
  const mark = (r: EventRowData): CityShow => {
    const f = r.href ? extra.get(r.href) : undefined;
    return f ? { ...r, place: f.area ? [...r.place, f.area] : r.place, end: r.end ?? f.end, size: f.size, ...(f.game ? { game: true } : {}), ...(f.recurring ? { recurring: true } : {}) } : r;
  };
  const shows = d.rowsFor(iso, [], folded);
  const dayOf = new Intl.DateTimeFormat('en-CA', { timeZone: d.tz, year: 'numeric', month: '2-digit', day: '2-digit' });
  const own = d.programs.filter((s) => s.occurs_at && dayOf.format(new Date(s.occurs_at)) === iso && inHours(s.occurs_at, fromHour, toHour, d.tz));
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

export interface CityNewYear { evening: CityDay; daytime: CityDay; after: CityDay[] }

/** The programs that name the night ("Noon Year's Eve Party") before the day's others, each part in its own order. */
const namedFirst = (d: CityDay): CityDay => ({ ...d, programs: [...d.programs.filter((r) => EVE_TITLE.test(r.title)), ...d.programs.filter((r) => !EVE_TITLE.test(r.title))] });

/** The day with the shows whose times come from the venue itself: each one as a row in time order, and no ticket listing of the same show
 *  (owner 24 Dec 2026: Ticketmaster had the Second City at 8 PM, the theater at 7 and 10 PM). */
function withVenueShows(day: CityDay, venueShows: VenueShow[], fromHour: number, toHour: number, tz: string): CityDay {
  const [y, m, d] = day.iso.split('-').map(Number);
  const midnight = Date.parse(localMidnightIso({ y, m, d }, tz));
  const own = venueShows.flatMap((s): CityShow[] => {
    const starts = s.times.filter((t) => Number(t.slice(0, 2)) >= fromHour && Number(t.slice(0, 2)) < toHour)
      .map((t) => new Date(midnight + (Number(t.slice(0, 2)) * 60 + Number(t.slice(3))) * 60_000).toISOString());
    if (starts.length === 0) return [];
    return [{
      start: starts[0], end: new Date(Date.parse(starts[starts.length - 1]) + DEFAULT_EVENT_MS).toISOString(), day: day.iso,
      time: starts.map((x) => eventClock(x, tz)).join(' & '), title: s.title, href: s.source.url, rel: 'noopener', place: s.place, extra: [], category: 'arts',
    }];
  });
  const theirs = (r: CityShow) => venueShows.some((s) => r.title.toLowerCase().includes(s.title.toLowerCase()));
  const shows = [...day.shows.filter((r) => !theirs(r)), ...own].sort((a, b) => (a.start ?? '').localeCompare(b.start ?? ''));
  return { ...day, shows };
}

/** /new-year/ in a big city (owner 24 Dec 2026): New Year's Eve from 5 PM with every show, as /tonight/ has it, not only the ones with "New
 *  Year" in the title; the same day before 5 PM; then Jan 1 and 2. `soldOut`: shows the venue itself says are sold out. `venueShows`: that
 *  night's shows with the venue's own times. */
export function cityNewYear(isos: string[], d: CityDaysInput, soldOut: SoldOut[] = [], venueShows: VenueShow[] = []): CityNewYear {
  const repeating = repeatingSeries(d.ticketmaster);
  const [eve, ...later] = isos;
  const evening = withVenueShows(cityDay(eve, TONIGHT_FROM_HOUR, d, repeating), venueShows, TONIGHT_FROM_HOUR, 24, d.tz);
  const gone = (r: CityShow) => soldOut.some((s) => s.title === r.title && s.venue === r.place[0]);
  return {
    evening: { ...evening, shows: evening.shows.map((r) => (gone(r) ? { ...r, extra: [...r.extra, SOLD_OUT_LABEL] } : r)) },
    daytime: namedFirst(withVenueShows(cityDay(eve, 0, d, repeating, TONIGHT_FROM_HOUR), venueShows, 0, TONIGHT_FROM_HOUR, d.tz)),
    after: later.map((iso) => cityDay(iso, 0, d, repeating)),
  };
}
