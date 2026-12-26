/** Seasonal errand pages (Broomfield search-data Phase 2, owner 13 Dec 2026, specs/broomfield-search-data.md): an answer page whose facts
 *  hold for one season, such as Christmas tree recycling (Dec 18 - Jan 14). Everything seasonal about it comes from one data field, the
 *  page's `seasonal` (config/city-answers/types.ts): the verified program dates, the link label the other pages use, and the front-page
 *  dates.
 *
 *  - Title and H1: `{season}` is the season of the verified dates ("2026–27"), so it rolls the moment new verified dates are entered and
 *    never runs ahead of them (a year from the calendar alone would say "2027–28" from July over the 2026–27 dates).
 *  - Links in: /christmas/ and /new-year/ (their "More" list), /holidays/ (the holiday rows inside the program), and the page named in
 *    `nextUpFrom` (a "next up" line from `nextUpDays` before the start through the last day; nothing outside that, no empty state).
 *  - Front page: a secondary from `frontPage.secondaryFrom`, the lead from `frontPage.leadFrom`, both through the last day; gone after.
 *
 *  Resident question: when and where can I drop off my Christmas tree, and how do I find that page from the pages I already use? */
import type { SeasonalErrand } from '../config/city-answers/types';
export { fillSeason, seasonLabel, withSeason } from './season-label';
import { answerPagesFor } from '../config/city-answers';
import { DAY_MS } from './units';
import { TREE_PATH, treeErrandFor } from './tree-recycling';

const dayOf = (iso: string): number => Date.parse(`${iso}T00:00:00Z`);
const isoOf = (ms: number): string => new Date(ms).toISOString().slice(0, 10);

/** The first day on or after `start` whose month-day is `mmdd` ("01-02"). */
export function onOrAfter(start: string, mmdd: string): string {
  const y = Number(start.slice(0, 4));
  const same = `${y}-${mmdd}`;
  return same >= start ? same : `${y + 1}-${mmdd}`;
}

export interface SeasonalLink { href: string; label: string; start: string; end: string }

/** The town's seasonal errand pages, as links. */
export function seasonalErrandsFor(townId: string): (SeasonalLink & { errand: SeasonalErrand })[] {
  // A page of its own instead of an answer page: Chicago's /christmas-tree-recycling/ (owner 26 Dec 2026).
  const tree = treeErrandFor(townId);
  const own = tree ? [{ href: TREE_PATH, label: tree.linkLabel, start: tree.start, end: tree.end, errand: tree }] : [];
  return [...own, ...answerPagesFor(townId).flatMap((page) => (page.seasonal
    ? [{ href: `/${page.slug}/`, label: page.seasonal.linkLabel, start: page.seasonal.start, end: page.seasonal.end, errand: page.seasonal }]
    : []))];
}

/** Holiday rows (/holidays/) whose date falls inside the program link to the page. */
export function seasonalOnDay(townId: string, dayIso: string): SeasonalLink[] {
  return seasonalErrandsFor(townId).filter((e) => dayIso >= e.start && dayIso <= e.end);
}

/** The "next up" links for one page (by slug), on `today`: from `nextUpDays` before the start through the last day. */
export function nextUpFor(townId: string, fromSlug: string, today: string): SeasonalLink[] {
  return seasonalErrandsFor(townId).filter((e) => (e.errand.nextUpFrom ?? []).includes(fromSlug)
    && today <= e.end && today >= isoOf(dayOf(e.start) - (e.errand.nextUpDays ?? 30) * DAY_MS));
}

export interface SeasonalFrontPage { headline: string; deck: string; url: string; secondaryFrom: string; leadFrom: string; until: string }

/** The front-page entries: dates resolved inside the program, the deck a template over the last day. */
export function seasonalFrontPage(townId: string, dateLong: (iso: string) => string): SeasonalFrontPage[] {
  return seasonalErrandsFor(townId).flatMap((e) => (e.errand.frontPage ? [{
    headline: e.errand.frontPage.headline,
    deck: `${e.errand.frontPage.deckLead} until ${dateLong(e.end)}.`,
    url: e.href,
    secondaryFrom: onOrAfter(e.start, e.errand.frontPage.secondaryFrom),
    leadFrom: onOrAfter(e.start, e.errand.frontPage.leadFrom),
    until: e.end,
  }] : []));
}
