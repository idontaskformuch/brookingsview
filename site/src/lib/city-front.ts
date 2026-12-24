/** The front page of a big city (config/home-sections.ts `cityFront`: Chicago, owner 23-24 Dec 2026, .claude/specs/chicago-front-page-23dec.md).
 *  Resident question: what can I go to tonight, this weekend and on New Year's Eve, and where is my neighborhood's page?
 *
 *  The same rows as /new-year/, /tonight/ and /this-weekend/ (lib/city-days.ts, loaded once per build; nothing is fetched here), a few of
 *  each: the largest venues first, and an event is on the page once (a run that plays tonight and on Saturday is under Tonight only).
 *  Only shows, never the library and park programs: those are the second list on the pages themselves. A block without rows is left out. */
import { cityDay, cityNewYear, isoOfDay, repeatingSeries, SOLD_OUT_LABEL, type CityDaysInput, type CityShow } from './city-days';
import { newYearFactsFor, type NewYearFacts } from '../config/new-year/facts';
import { newYearFrontDay } from './new-year';
import { newYearDateLabel, newYearHeading } from './new-year-events';
import { dayRange } from './evening-meta';
import { weekendFriday } from './evening-weekend';
import { hasEnded, localDayNumber, TONIGHT_FROM_HOUR } from './local-day';
import { isRecurring } from './day-digest';
import { dateBox, type BlockItem } from './home-blocks';
import type { AreaRecord } from './site-config';

export const FRONT_NEW_YEAR_MAX = 3;
export const FRONT_LIST_MAX = 5;

export interface CityFrontBlock {
  id: string;
  kicker: string;
  title: string;
  seeAllHref: string;
  /** The last town-local day the block may be seen ("YYYY-MM-DD"): the page can be hours old (lib/client/city-front.ts). */
  until: string;
  items: BlockItem[];
}
export interface CityFront { newYear: CityFrontBlock | null; tonight: CityFrontBlock | null; weekend: CityFrontBlock | null }

/** The largest venues first; of equals the ones on that day only, then the earliest. A sold-out show comes last. */
export function byVenueSize(shows: CityShow[]): CityShow[] {
  const gone = (r: CityShow) => Number(r.extra.includes(SOLD_OUT_LABEL));
  return [...shows].sort((a, b) => gone(a) - gone(b) || (b.size ?? 0) - (a.size ?? 0) || Number(isRecurring(a)) - Number(isRecurring(b))
    || (a.start ?? '').localeCompare(b.start ?? ''));
}

const showKey = (r: CityShow) => `${r.title.trim().toLowerCase()}|${r.place[0] ?? ''}`;

const itemOf = (r: CityShow, tz: string, withDay: boolean): BlockItem => ({
  href: r.href!, rel: r.rel ?? undefined, title: r.title, kicker: r.time || undefined, meta: [...r.place, ...r.extra].join(' · ') || undefined,
  start: r.start ?? undefined, end: r.end ?? undefined, ...(withDay && r.start ? { date: dateBox(r.start, tz, 'en-US') } : {}),
});

export function cityFront(d: CityDaysInput & { now: Date }, eveName: string, factsFor: (year: number) => NewYearFacts | null): CityFront {
  const { now, tz } = d;
  const today = localDayNumber(now, tz);
  const seen = new Set<string>();
  const pick = (shows: CityShow[], max: number, withDay = false): BlockItem[] => {
    const out: BlockItem[] = [];
    for (const r of byVenueSize(shows)) {
      if (out.length === max) break;
      if (!r.href || (r.start && hasEnded({ start: r.start, end: r.end }, now, tz)) || seen.has(showKey(r))) continue;
      seen.add(showKey(r));
      out.push(itemOf(r, tz, withDay));
    }
    return out;
  };
  const block = (b: CityFrontBlock): CityFrontBlock | null => (b.items.length > 0 ? b : null);

  const ny = newYearFrontDay(isoOfDay(today));
  const newYear = ny && (() => {
    const facts = factsFor(ny.year);
    const eve = ny.iso.endsWith('-12-31');
    const lists = cityNewYear([`${ny.year}-12-31`, `${ny.year + 1}-01-01`], d, facts?.soldOut, facts?.shows);
    const fireworks: BlockItem[] = eve ? (facts?.events ?? []).filter((f) => f.fireworks).map((f) => ({ href: '/new-year/', title: f.label, meta: f.text })) : [];
    return block({
      id: 'new-year', kicker: newYearDateLabel(ny.iso, 'en-US'), title: newYearHeading(ny.iso, eveName), seeAllHref: '/new-year/', until: ny.iso,
      items: [...fireworks, ...pick(eve ? lists.evening.shows : lists.after[0].shows, FRONT_NEW_YEAR_MAX)],
    });
  })();

  const repeating = repeatingSeries(d.ticketmaster);
  const tonight = block({
    id: 'tonight', kicker: newYearDateLabel(isoOfDay(today), 'en-US'), title: 'Tonight', seeAllHref: '/tonight/', until: isoOfDay(today),
    items: pick(cityDay(isoOfDay(today), TONIGHT_FROM_HOUR, d, repeating).shows, FRONT_LIST_MAX),
  });

  const friday = weekendFriday(now, tz);
  const weekend = block({
    id: 'this-weekend', kicker: dayRange(friday, friday + 2, 'us'), title: 'This weekend', seeAllHref: '/this-weekend/', until: isoOfDay(friday + 2),
    items: pick([0, 1, 2].flatMap((i) => cityDay(isoOfDay(friday + i), i === 0 ? TONIGHT_FROM_HOUR : 0, d, repeating).shows), FRONT_LIST_MAX, true),
  });
  return { newYear: newYear || null, tonight, weekend };
}

/** The facts of the town, as cityFront reads them. */
export const townFacts = (townId: string) => (year: number) => newYearFactsFor(townId, year);

/** The neighborhoods with an open page, A-Z, each with what residents call parts of it (at most three names, as in the page's title). */
export function openAreaItems(areas: AreaRecord[], aliases: Record<string, readonly { name: string }[]> | undefined, isOpen: (path: string) => boolean): BlockItem[] {
  return areas.filter((a) => isOpen(`/area/${a.slug}/`)).sort((a, b) => a.name.localeCompare(b.name, 'en'))
    .map((a) => ({ href: `/area/${a.slug}/`, title: a.name, meta: (aliases?.[a.slug] ?? []).slice(0, 3).map((x) => x.name).join(', ') || undefined }));
}
