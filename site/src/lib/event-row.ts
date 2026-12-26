/** Designsystem Fas 1 (owner 2026-11-20): ONE event row and ONE day group for every list (components/ui/EventRow.astro, DayGroup.astro).
 *  This file turns each kind of listing into the same row data, so the components never branch on where a row came from:
 *   - a feed item (a town/library event story, or an SDSU arts event): lib/events.ts FeedItem. Title, venue and category come from
 *     lib/event-row-facts.ts makeRowFacts, the same facts /events/ uses (one venue rule, one category rule).
 *   - a Ticketmaster listing (What's On, Today's shows in Glasgow)
 *  A row is: time on the left, title, place. The day is never on the row; it is the DayGroup heading above it (dayKey/dayLabel). Category
 *  only when the caller's list mixes categories (mixedCategories). Data and template strings only, no prose. Country differences come
 *  from rowEnvFor (the country profile), never from a branch here. */
import { eventPriceAgeLine, type FeedItem } from './events';
import type { DayRow, RowFacts } from './event-day-view';
import { linkTarget } from './ai-text';
import { portalCredit } from './data-portal';
import { eventClock, seriesKicker } from './time';
import { distanceLabel, runTimes, stateNotes, type TicketmasterFeedItem } from './ticketmaster';
import { joinTimes, seriesLabel } from './event-entries';
import { ticketmasterHref, TICKET_LINK_REL } from './whats-on';
import { runLabel, showDate } from './whats-on-dates';
import { forCountry, type CountryId } from './country-profile';
import type { TodayShow } from './today-shows';
import type { Category } from './ui/ui-helpers';

export interface EventRowData {
  /** ISO instants (data-start / data-end: the browser's bucket and sweep scripts read them). */
  start: string | null;
  end: string | null;
  /** The row's own calendar day "YYYY-MM-DD" when the source states it (Ticketmaster localDate); else the town day of `start`. */
  day?: string | null;
  /** "7:30 PM" / "7pm" / "All day"; '' when no time is known (the time column stays, empty). */
  time: string;
  title: string;
  href: string | null;
  /** rel for an outside link (ticket pages: TICKET_LINK_REL; other sites: noopener); null for our own pages. */
  rel: string | null;
  /** Where: the venue, then (Ticketmaster) the distance label. Joined with " · ". */
  place: string[];
  /** Extra facts after the place: a run's dates ("6 dates, ..."), a series pattern ("Weekly"), a price/age line. */
  extra: string[];
  /** The library category (lib/event-category.ts); shown only when the list mixes categories. */
  category: Category | null;
  /** The source marks it as repeating while no extra says so (the /this-week/ rows); read by lib/day-digest.ts isRecurring. */
  recurring?: boolean;
  /** In another town within the nearby radius (owner 2026-11-26 (9)): listed in the day's own Nearby block, never featured, counted
   *  apart in the digest. `city`: the venue's town as its source states it; `ticket`: a Ticketmaster listing (its rest goes to What's On). */
  nearby?: { city: string | null; ticket: boolean };
  /** A City Data Portal listing (lib/data-portal.ts): the publisher, linked to the event's own page there (owner 18 Dec 2026). */
  credit?: { name: string; url: string } | null;
}

export interface RowEnv {
  tz: string;
  cityName: string;
  now: Date;
  /** The date style of dayLabel (us: "Sat, Nov 21", gb: "Sat 21 Nov"). */
  country: CountryId;
  /** The 7pm clock (gb) instead of 7 PM (us). */
  lowerClock: boolean;
  /** What an all-day item's time column says ('' = nothing claimed; db.ts allDayWord). */
  allDayLabel: string;
  /** A recurring series' stored start is only its next date (gb sources): show the pattern, never a claimed end. */
  seriesPattern: boolean;
}

export function rowEnvFor(c: { timezone: string; cityName: string; country?: CountryId }, now: Date): RowEnv {
  return {
    tz: c.timezone, cityName: c.cityName, now, country: c.country ?? 'us',
    lowerClock: forCountry(c.country, false, true), allDayLabel: forCountry(c.country, 'All day', ''), seriesPattern: forCountry(c.country, false, true),
  };
}

export { CATEGORY_LABEL } from './category-label';

const iso = (v: string | Date | null | undefined): string | null => (v == null ? null : new Date(v).toISOString());

/** The town's calendar day of an instant, "YYYY-MM-DD": the DayGroup a row belongs to. */
export function dayKey(start: string | Date, tz: string): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(start));
}

/** A DayGroup heading: "Sat, Nov 21" (us) / "Sat 21 Nov" (gb), with the year only outside the current year. An absolute date, never
 *  "Today"/"Tomorrow" (the page can be half a day old). */
export function dayLabel(start: string | Date, tz: string, now: Date, country: CountryId): string {
  return showDate(new Date(start).toISOString(), tz, now, true, country);
}

/** A DayGroup heading for a calendar day "YYYY-MM-DD" (noon UTC of that date, read as UTC: no zone can move it). The year rule is the
 *  town's current year. */
export function labelOfDay(ymd: string, now: Date, country: CountryId, tz: string): string {
  const thisYear = dayKey(now, tz).slice(0, 4);
  const label = showDate(`${ymd}T12:00:00Z`, 'UTC', new Date(`${thisYear}-07-01T12:00:00Z`), true, country);
  return label;
}

/** A feed item (lib/events.ts) as a row. `facts` is lib/event-row-facts.ts makeRowFacts (title without the venue prefix, the venue). */
export function rowFromFeedItem(item: FeedItem, env: RowEnv, facts: (item: FeedItem) => RowFacts): EventRowData {
  const f = facts(item);
  if (item.sourceKind === 'ticketmaster') {
    // Day and clock as Ticketmaster lists them (localDate/localTime, owner 2026-11-20); title, venue and category from the facts. No price:
    // every town hides prices in its lists (eveningLayer.cards.hidePrice).
    const tm = rowFromTicketmaster(item, env);
    // A grouped listing keeps its range (A9 C3); the price never shows in a list.
    const run = item.ticketmasterEvent.run ? tm.extra.filter((x) => x !== item.ticketmasterEvent.priceRangeText) : [];
    return { ...tm, title: f.title, place: f.venue ? [f.venue] : [], extra: [...new Set([...run, ...stateNotes(item.ticketmasterEvent)])], category: f.cat ?? null };
  }
  if (item.sourceKind === 'arts') {
    const href = item.event.event_url || null;
    return {
      start: iso(item.occurs_at), end: iso(item.event.ends_at), title: f.title,
      time: item.occurs_at ? eventClock(item.occurs_at, env.tz, item.event.ends_at, env.allDayLabel, env.lowerClock) : '',
      href, rel: href ? 'noopener' : null, place: f.venue ? [f.venue] : [], extra: [], category: f.cat ?? null,
    };
  }
  const s = item.story;
  const href = linkTarget(s);
  const series = env.seriesPattern && Boolean(s.is_recurring_series);
  const when = s.occurs_at;
  return {
    start: iso(when), end: iso(s.ends_at),
    time: when ? eventClock(when, env.tz, series ? null : s.ends_at, env.allDayLabel, env.lowerClock) : '',
    title: f.title, href, rel: href && !href.startsWith('/') ? 'noopener' : null,
    // A venue in another town says so on every list (owner 2026-11-26), not only where the row has an area slot.
    place: [f.venue, f.elsewhere ? `Nearby · ${f.elsewhere}` : null].filter((v): v is string => !!v),
    // Under a day heading the series' weekday is already said: "Weekly · Wed" -> "Weekly".
    extra: [series && when ? seriesKicker(s.meta?.recurrence, when, env.tz).replace(/ · \S+$/, '') : null, eventPriceAgeLine(s)]
      .filter((v): v is string => !!v),
    category: f.cat ?? null,
    credit: portalCredit(s.source_url),
  };
}

/** A /events/ day row (lib/event-day-view.ts DayRow: its occurrence, its times already joined "3 PM & 7 PM", a series' dates) as an
 *  EventRow (Fas 4, owner 2026-11-21). Link, category and price/age line from the feed item, as on Today; what the old card said as
 *  pills (Free, Kids & families, Teens) and its ↻ ("Repeats weekly") go after the place. `place` replaces the area (Nearby: "4 mi away"). */
export function rowFromDayRow(r: DayRow, env: RowEnv, facts: (item: FeedItem) => RowFacts, place?: string | null): EventRowData {
  const base = rowFromFeedItem(r.item, env, facts);
  const extra = [r.seriesLabel, ...base.extra];
  if (r.recurrence === 'weekly' || r.recurrence === 'monthly') {
    const word = r.recurrence === 'weekly' ? 'Weekly' : 'Monthly';
    if (!extra.includes(word)) extra.push(word);
  }
  if (r.free && !extra.some((x) => x && /\bfree\b/i.test(x))) extra.push('Free');
  if (r.kids && !extra.some((x) => x && /\bkids\b/i.test(x))) extra.push('Kids & families');
  if (r.teens && !extra.some((x) => x && /\bteens?\b/i.test(x))) extra.push('Teens');
  // A Ticketmaster row keeps the clock Ticketmaster lists (never re-derived from the UTC instant), unless the day joins several times.
  const tm = r.item.sourceKind === 'ticketmaster' && !r.timeLabel.includes('&');
  return {
    ...base, start: r.start, end: r.end, day: tm ? (base.day ?? r.dayKey) : r.dayKey, time: tm ? base.time : r.timeLabel, title: r.title,
    place: [r.venue, place ?? r.area].filter((v): v is string => !!v),
    extra: extra.filter((v): v is string => !!v),
  };
}

/** A Ticketmaster show on Today (lib/today-shows.ts: shows in the city itself). */
export function rowFromTodayShow(show: TodayShow, cityName: string): EventRowData {
  return {
    start: show.start, end: show.end, time: show.clock, title: show.title, href: show.href, rel: show.href ? TICKET_LINK_REL : null,
    place: [show.venue, `In ${cityName}`], extra: [], category: null,
  };
}

/** "20:00:00" -> "8 PM" (us) / "8pm" (gb): Ticketmaster's own local clock, no time-zone arithmetic. '' for none, and for 00:00 (how a
 *  date-only listing arrives: no time is claimed). */
export function clockFromLocalTime(localTime: string | null | undefined, lowerClock: boolean): string {
  const m = /^(\d{1,2}):(\d{2})/.exec(localTime ?? '');
  if (!m) return '';
  const hour = Number(m[1]), minute = Number(m[2]);
  if (hour === 0 && minute === 0) return '';
  const h12 = hour % 12 || 12;
  const mm = minute ? `:${String(minute).padStart(2, '0')}` : '';
  return lowerClock ? `${h12}${mm}${hour < 12 ? 'am' : 'pm'}` : `${h12}${mm} ${hour < 12 ? 'AM' : 'PM'}`;
}

/** A What's On listing, or a grouped one (`ticketmasterEvent.run`); a collapsed run (runSize > 1) keeps its first date as the row's day and says the run in `extra` (no single
 *  time is claimed for a run). The day and time are the venue's own localDate/localTime; only a listing without them falls back to the
 *  UTC instant in the town's zone. A listing with no real time (local midnight) shows none. */
export function rowFromTicketmaster(item: TicketmasterFeedItem, env: RowEnv, runSize = 1, lastOccursAt: string | null = null): EventRowData {
  const e = item.ticketmasterEvent;
  // A grouped listing (A9 C3, lib/ticketmaster.ts groupRepeatSlots) says its own range: "35 dates, Sat, Dec 19 – Tue, Jan 19", or
  // "6 shows on Sat, Dec 19" when every slot is on one day. No single time is claimed.
  // A date-only listing (no dateTime: "The Chicago Theatre Tour Experience", noSpecificTime) has its range in local dates; noon UTC of
  // a date is that same date in every US and UK zone.
  const noonOf = (ymd: string | null | undefined) => (ymd ? `${ymd}T12:00:00Z` : null);
  let firstAt = item.occurs_at;
  if (e.run && runSize <= 1) {
    runSize = e.run.days > 1 ? e.run.days : e.run.slots;
    lastOccursAt = e.run.lastOccursAt ?? noonOf(e.run.lastLocalDate);
    firstAt ??= noonOf(e.localDate);
    // Sets after midnight: the run's evenings ("Sat, Dec 26"), not the dates of the instants.
    if (e.sets?.late) { firstAt = noonOf(e.localDate); lastOccursAt = noonOf(e.run.lastLocalDate); }
  }
  const href = ticketmasterHref(e);
  // An evening's own start times (a club's sets), also when the listing stands for more dates: the times of the date it is listed under.
  const sets = e.sets ? joinTimes(e.sets.times.map((t) => clockFromLocalTime(t, env.lowerClock) || (env.lowerClock ? '12am' : '12 AM'))) : null;
  // A run says the clock times of the day it stands under, as on /whats-on/ (owner 26 Dec 2026: "10 AM & 12:30 PM").
  const dayTimes = sets ?? (e.run ? joinDayTimes(e.run.dayTimes ?? [], env) : '');
  const run = runSize > 1 && firstAt && lastOccursAt ? runLabel(runSize, firstAt, lastOccursAt, env.tz, env.now, env.country) : null;
  const oneDay = e.run?.days === 1 && !!dayTimes; // its times say it: no "2 shows on Sun, Dec 27"
  return {
    start: iso(item.occurs_at), end: e.sets?.endsAt ?? e.run?.dayEndsAt ?? null, day: e.localDate ?? null,
    time: sets ?? (run ? dayTimes : e.localTime ? clockFromLocalTime(e.localTime, env.lowerClock)
      : item.occurs_at && !e.localDate ? eventClock(item.occurs_at, env.tz, null, '', env.lowerClock) : ''),
    title: e.title, href, rel: href ? (e.club ? 'noopener' : TICKET_LINK_REL) : null,
    place: [e.venueName ?? 'Venue TBA', distanceLabel(e.venueDistanceMiles, env.cityName)].filter((v): v is string => !!v),
    extra: [oneDay ? null : run, e.priceRangeText, ...stateNotes(e)].filter((v): v is string => !!v),
    category: null,
  };
}

/** More starts than this on one day are entry slots (the Balloon Museum, Chicago: 32 a day), printed as the first and the last. */
const MAX_TIMES = 8;

const joinDayTimes = (times: string[], env: RowEnv): string => {
  const clocks = times.map((t) => clockFromLocalTime(t, env.lowerClock)).filter(Boolean);
  return clocks.length > MAX_TIMES ? `${clocks[0]} – ${clocks[clocks.length - 1]}` : joinTimes(clocks);
};

/** A folded /whats-on/ row in /events/' format (owner 26 Dec 2026): the clock times of the day it is listed under in the time column, "12pm & 2pm",
 *  and the run after the place, "6 dates, 26–31 Dec". Several shows on one day are just their times. */
export function rowFromRun(item: TicketmasterFeedItem, members: TicketmasterFeedItem[], env: RowEnv): EventRowData {
  const own = item.ticketmasterEvent.run;
  const last = members[members.length - 1]?.occurs_at ?? null;
  const row = rowFromTicketmaster(item, env, members.length, last);
  if (members.length < 2 && !own) return row;
  const { dates, dayTimes } = members.length > 1 ? runTimes(item, members) : { dates: own!.dates ?? [], dayTimes: own!.dayTimes ?? [] };
  const e = item.ticketmasterEvent;
  return {
    ...row, time: joinDayTimes(dayTimes, env),
    extra: [seriesLabel(dates, forCountry(env.country, false, true)), e.priceRangeText, ...stateNotes(e)].filter((v): v is string => !!v),
  };
}

/** A marquee card on /whats-on/, with the words of the rows under "Also on" (owner 25 Dec 2026: Joffrey Ballet w/ The Nutcracker, two shows on 26 Dec,
 *  had a date and no time): the day and its clock times on the date line, the run's dates among the facts. */
export function cardFromRun(item: TicketmasterFeedItem, members: TicketmasterFeedItem[], env: RowEnv): { row: EventRowData; when: string | null; facts: string[] } {
  // "Sold out" on a run's card only when every date of it is.
  const soldOut = members.every((m) => m.ticketmasterEvent.soldOut) ? true as const : undefined;
  const row = rowFromRun({ ...item, ticketmasterEvent: { ...item.ticketmasterEvent, soldOut } }, members, env);
  // The venue's own date (localDate); the instant in the town's zone only for a listing without one.
  const day = row.day ?? (row.start ? dayKey(row.start, env.tz) : null);
  return { row, when: [day && labelOfDay(day, env.now, env.country, env.tz), row.time].filter(Boolean).join(' · ') || null, facts: row.extra };
}

/** True when the rows carry more than one category: only then does a row print its category. */
export function mixedCategories(rows: Pick<EventRowData, 'category'>[]): boolean {
  return new Set(rows.map((r) => r.category).filter(Boolean)).size > 1;
}

/** `rows`: the town's own; `nearby`: the day's rows in other towns, shown last in their own block (owner 2026-11-26 (9)). */
export interface DayGroupData<T> { key: string; label: string; rows: T[]; nearby?: T[] }

/** Rows grouped under one heading per town day, in the order the rows come in (callers sort by date). Rows without a start go in a
 *  last group with an empty key and label (the caller decides how to head it). */
export function groupByDay<T extends { start: string | null; day?: string | null }>(rows: T[], env: Pick<RowEnv, 'tz' | 'now' | 'country'>): DayGroupData<T>[] {
  const groups: DayGroupData<T>[] = [];
  const byKey = new Map<string, DayGroupData<T>>();
  for (const r of rows) {
    const key = r.day ?? (r.start ? dayKey(r.start, env.tz) : '');
    let g = byKey.get(key);
    if (!g) {
      g = { key, label: key ? labelOfDay(key, env.now, env.country, env.tz) : '', rows: [] };
      byKey.set(key, g);
      groups.push(g);
    }
    g.rows.push(r);
  }
  return [...groups.filter((g) => g.key !== ''), ...groups.filter((g) => g.key === '')];
}
