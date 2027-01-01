/** /new-year/ (search-fixes spec Phase 2, owner 2026-12-10): events from Dec 31 to Jan 2 and what is open and closed from Dec 24 to
 *  Jan 4, in every town with holiday data. Pure functions; the page is pages/[newyear].astro.
 *
 *  - The URL is permanent (owner 2026-12-10): never deleted, redirected or noindexed out of season; the year is only in the title,
 *    and it rolls on Feb 1 (owner 1 Jan 2027; before: Jan 5). The closures table stays after Jan 4 under "New Year 2026/27", until the
 *    next season has its own (closuresSeasonOn, tableHeading). Events that are over drop out as on every page.
 *  - Closures are the town's Christmas page rows (config/holiday-pages), the same confirmed rows /christmas/ shows, cut to the
 *    closures window. Nothing is copied or re-entered: /christmas/ and /new-year/ cannot disagree. Rows still unconfirmed are listed
 *    with the official page to check. /holidays/ takes its Dec 24 - Jan 4 "Closed:" lines from here.
 *  - Events come from the event data (the evening layer's rows), per day; a day without rows does not render.
 *  - Words (H1, title, the name of Dec 31) come from the country profile `newYear` (Hogmanay in Scotland). */
import type { HolidayPageEntry } from '../config/holiday-pages/registry';
import type { ConfirmedFact, HolidayPageData, LinkOnly, UnconfirmedFact } from './holiday-page';
import type { MatrixView } from './holiday-festive';
import type { OfficialHoliday } from './public-holidays';
import { DAY_MS as DAY } from './units';


/** Month-days of the season, owner 2026-12-10: events Dec 31-Jan 2, closures Dec 24-Jan 4, front-page lead from Dec 26. */
export const NEW_YEAR_DAYS = { eventsFrom: '12-31', eventsTo: '01-02', closuresFrom: '12-24', closuresTo: '01-04', leadFrom: '12-26', titleTo: '01-31' } as const;

export interface NewYearProfile {
  /** Front-page post and the /holidays/ link label: "Hogmanay and New Year" / "New Year". */
  label: string;
  /** Dec 31's own name: "Hogmanay" / "New Year’s Eve". */
  eve: string;
  /** On /holidays/, January 1 to 4 link to /new-year/ and not to /christmas/ (Scotland, owner 31 Dec 2026). */
  ownsJanuaryDays?: boolean;
  /** {city}, {y1} (Dec 31's year), {y2} (Jan 1's year), {yy2} (its last two digits: "2026/27"). */
  title: string;
  h1: string;
}

export interface NewYearSeason {
  /** Dec 31's year. */
  year: number;
  events: { from: string; to: string };
  closures: { from: string; to: string };
  lead: { from: string; to: string };
}

/** The season in the page's title and H1: to Jan 31 the one that started the December before, then the coming one. */
export function newYearSeason(todayIso: string): NewYearSeason {
  const y = Number(todayIso.slice(0, 4));
  const year = todayIso.slice(5) <= NEW_YEAR_DAYS.titleTo ? y - 1 : y;
  return seasonOf(year);
}

export function seasonOf(year: number): NewYearSeason {
  const a = (md: string) => `${year}-${md}`;
  const b = (md: string) => `${year + 1}-${md}`;
  return {
    year,
    events: { from: a(NEW_YEAR_DAYS.eventsFrom), to: b(NEW_YEAR_DAYS.eventsTo) },
    closures: { from: a(NEW_YEAR_DAYS.closuresFrom), to: b(NEW_YEAR_DAYS.closuresTo) },
    lead: { from: a(NEW_YEAR_DAYS.leadFrom), to: b(NEW_YEAR_DAYS.closuresTo) },
  };
}

/** The season's days are over (from Jan 5): what only held for New Year's Eve (free trains, closed bridges) is not shown any more. */
export const seasonOver = (season: NewYearSeason, todayIso: string): boolean => todayIso > season.closures.to;

/** The heading of the closures table: "Open and closed, Dec 24 – Jan 4" in the season, "New Year 2026/27: open and closed, ..." after it. */
export const tableHeading = (season: NewYearSeason, todayIso: string, range: string): string =>
  seasonOver(season, todayIso) ? `New Year ${season.year}/${String(season.year + 1).slice(2)}: open and closed, ${range}` : `Open and closed, ${range}`;

/** A big city's front page (owner 24 Dec 2026: "till och med 1 jan"): the day its New Year block is about, from Dec 20 (the day /new-year/ must
 *  hold the evening's list, scripts/verify_city_evenings.mjs). Dec 31 until that day is over, then Jan 1; null outside. `year` = Dec 31's year. */
export function newYearFrontDay(todayIso: string): { iso: string; year: number } | null {
  const y = Number(todayIso.slice(0, 4)), md = todayIso.slice(5);
  if (md === '01-01') return { iso: todayIso, year: y - 1 };
  return md >= '12-20' ? { iso: `${y}-12-31`, year: y } : null;
}

const inRange = (iso: string, r: { from: string; to: string }) => iso >= r.from && iso <= r.to;

/** ISO days from `from` to `to`, inclusive. */
export function daysBetween(from: string, to: string): string[] {
  const out: string[] = [];
  for (let t = Date.parse(`${from}T00:00:00Z`); t <= Date.parse(`${to}T00:00:00Z`); t += DAY) out.push(new Date(t).toISOString().slice(0, 10));
  return out;
}

export const fillNewYear = (t: string, city: string, season: NewYearSeason) =>
  t.replaceAll('{city}', city).replaceAll('{y1}', String(season.year)).replaceAll('{y2}', String(season.year + 1)).replaceAll('{yy2}', String(season.year + 1).slice(2));

/** The Christmas matrix (lib/holiday-festive.ts holidayMatrix) cut to the closures window: its days inside the window, and the places
 *  that change on at least one of them. Null when nothing is left. */
export function newYearMatrix(matrix: MatrixView | null, closures: { from: string; to: string }): MatrixView | null {
  if (!matrix) return null;
  const keep = matrix.days.map((d, i) => (inRange(d.iso, closures) ? i : -1)).filter((i) => i >= 0);
  if (keep.length === 0) return null;
  const rows = matrix.rows
    .map((r) => ({ ...r, cells: keep.map((i) => r.cells[i]) }))
    .filter((r) => r.cells.some((c) => c.kind !== 'normal' && c.kind !== 'off'));
  if (rows.length === 0) return null;
  // Footnotes keep their numbers (a cell refers to one by number); a note no kept cell uses stays, harmless and rare.
  return { ...matrix, days: keep.map((i) => matrix.days[i]), rows };
}

/** The confirmed rows that close a place on one day: a day grid 'closed', or a season row (`on`) with change 'closed'. */
export function closedOnDay(page: HolidayPageData, iso: string): ConfirmedFact[] {
  return page.facts.filter((f): f is ConfirmedFact => f.status === 'confirmed' && f.section !== 'hours'
    && (f.days ? f.days[iso] === 'closed' : f.change === 'closed' && !!f.on?.includes(iso)));
}

/** Places closed on a day, each once, in data order. Transport rows ("No trains") are services, not places: left out here. */
export function closedNamesOnDay(page: HolidayPageData, iso: string): string[] {
  return [...new Set(closedOnDay(page, iso).filter((f) => f.section !== 'transit').map((f) => f.label))];
}

/** Rows not confirmed for the season that speak of closures, bins or transport: listed with the official page to check. */
export function toCheck(page: HolidayPageData): UnconfirmedFact[] {
  return page.facts.filter((f): f is UnconfirmedFact => f.status === 'unconfirmed' && (f.section === 'closures' || f.section === 'trash' || f.section === 'transit'));
}

/** Official timetable and service pages the Christmas page links to (rows with a group, e.g. "Trains, Subway and buses"). */
export function officialLinks(page: HolidayPageData): LinkOnly[] {
  return page.linkOnly.filter((l) => !!l.group);
}

/** The sources of what the page shows: the confirmed rows that change a day in the window, the rows to check, the timetable links. */
export function newYearSources(page: HolidayPageData, closures: { from: string; to: string }): { name: string; href: string }[] {
  const shown = page.facts.filter((f): f is ConfirmedFact => f.status === 'confirmed' && f.section !== 'hours'
    && [...Object.keys(f.days ?? {}), ...(f.on ?? [])].some((iso) => inRange(iso, closures)));
  const all = [
    ...shown.map((f) => ({ name: f.source.name, href: f.source.url })),
    ...toCheck(page).map((f) => ({ name: f.checkAt?.label ?? f.source.name, href: f.checkAt?.url ?? f.source.url })),
  ];
  return all.filter((s, i) => all.findIndex((o) => o.href === s.href) === i);
}

/** The town's Christmas page entry, when its data is for this season (the facts' year is Dec 31's year). */
export function seasonEntry(christmas: HolidayPageEntry | null, season: NewYearSeason): HolidayPageEntry | null {
  return christmas && christmas.page.year === season.year ? christmas : null;
}

/** The days the front-page post counts down to: Dec 31 by its own name, then the official holidays from Jan 1 to the last closures
 *  day (GOV.UK's 2nd January and its substitute days in Scotland; OPM's New Year's Day in the US). */
export function deckDays(season: NewYearSeason, eve: string, official: OfficialHoliday[]): { label: string; date: string }[] {
  const jan = official.filter((h) => h.date >= `${season.year + 1}-01-01` && h.date <= season.closures.to);
  return [{ label: eve, date: `${season.year}-12-31` }, ...jan.map((h) => ({ label: h.name, date: h.date }))];
}
