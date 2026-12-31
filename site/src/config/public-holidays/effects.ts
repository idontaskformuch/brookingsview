/** What a public holiday changes in a town, beyond its holiday pages (/holidays/, search-fixes spec Phase 1, owner 2026-12-10).
 *  One rule per service whose OWN official source says which holidays change it; a town without such a source has no entry,
 *  and its /holidays/ rows show only what the holiday pages' confirmed rows say. Nothing here is written by a model.
 *
 *  `label` is shown in the row's "What changes" cell, linked to `href` (the town's own page that explains it); `matches` says
 *  whether the rule changes anything on that day (a day number, UTC midnight of the local date). */
import type { Source } from '../../lib/holiday-page';
import { BROOKINGS_TRASH_SOURCES } from '../city-answers/brookings_sd';
import { collectionHolidayMovingPickup } from '../../lib/trash-schedule';
import { seasonalErrandsFor } from '../../lib/seasonal-errands';
import federal from '../holiday-pages/us/federal-holidays.json';

export interface HolidayEffectRule {
  label: string;
  href: string;
  source: Source;
  matches: (day: number) => boolean;
  /** What the source says of the day, before the link ("Closed: City offices."). */
  line?: string;
}

/** The federal holiday a day is, by OPM's list (observed dates), or null. */
const federalOn = (day: number): string | null => {
  const iso = new Date(day).toISOString().slice(0, 10);
  return federal.events.find((e) => e.date === iso)?.title ?? null;
};
/** Holidays without a page of their own here; New Year, Veterans Day, Thanksgiving and Christmas have one that says what closes. */
const PLAIN_HOLIDAYS = ['Birthday of Martin Luther King, Jr.', 'Washington’s Birthday', 'Memorial Day', 'Juneteenth National Independence Day', 'Independence Day', 'Labor Day', 'Columbus Day'];
const isPlain = (day: number): boolean => PLAIN_HOLIDAYS.includes(federalOn(day) ?? '');
const BK_HOLIDAYS: Source = { name: 'City of Brookings: City Holidays', url: 'https://www.cityofbrookings-sd.gov/89/City-Holidays' };
const MV_WASTE: Source = { name: 'City of Moreno Valley: Holiday schedule (waste)', url: 'https://moval.org/resident_services/waste/trash-holiday.html' };
/** Memorial Day, July 4 and Labor Day have no collection, and "if a holiday falls on a Saturday or Sunday, there will be no delays". */
const mvNoPickup = (day: number): boolean => {
  const t = federalOn(day);
  return t === 'Memorial Day' || t === 'Labor Day' || (t === 'Independence Day' && new Date(day).toISOString().slice(5, 10) === '07-04');
};

export const HOLIDAY_EFFECT_RULES: Record<string, HolidayEffectRule[]> = {
  // City of Brookings: "These holidays change pickup" (config/city-answers/brookings_sd.ts, section `holidays`), with the
  // weekday rules in lib/trash-schedule.ts. A Wednesday holiday moves nothing, so it has no cell.
  brookings_sd: [
    { label: 'Trash pickup moves', href: '/trash-recycling/#holidays', source: BROOKINGS_TRASH_SOURCES[0], matches: (day) => collectionHolidayMovingPickup(day) !== null },
    // "In most cases, City administrative offices will be closed on the holiday" (read 31 Dec 2026): all seven are on the city's list,
    // the second Monday of October as Native American Day.
    { label: 'City offices', href: '/facilities/city-hall/', source: BK_HOLIDAYS, matches: isPlain, line: 'City offices are usually closed.' },
  ],
  // The city's six days without collection, read 31 Dec 2026; every other holiday is an ordinary pickup day.
  moreno_valley_ca: [
    { label: 'Waste holiday schedule', href: MV_WASTE.url, source: MV_WASTE, matches: mvNoPickup, line: 'No trash pickup; the rest of the week is one day later.' },
    { label: 'Waste holiday schedule', href: MV_WASTE.url, source: MV_WASTE, matches: (day) => isPlain(day) && !mvNoPickup(day), line: 'Trash is picked up on the usual day.' },
  ],
};

/** The town's rules, plus one per seasonal errand page (owner 13 Dec 2026): a holiday inside the program links to it ("Christmas tree
 *  recycling: drop-off sites" on Dec 25 and Jan 1 in Broomfield), from the page's own verified dates and source. */
export function holidayEffectRules(townId: string): HolidayEffectRule[] {
  const seasonal = seasonalErrandsFor(townId).map((e) => ({
    label: e.label, href: e.href, source: e.errand.source,
    matches: (day: number) => { const iso = new Date(day).toISOString().slice(0, 10); return iso >= e.start && iso <= e.end; },
  }));
  return [...(HOLIDAY_EFFECT_RULES[townId] ?? []), ...seasonal];
}
