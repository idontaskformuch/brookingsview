/** Days on which nothing may be listed from a restaurant's, bar's or cafe's USUAL opening hours in OpenStreetMap: "Open tonight", its counter,
 *  "Open late" and the cafes "open now" (owner 24 Dec 2026: Broomfield said "24 places open late" on Christmas Eve). No text in its place.
 *
 *  Only the days when many of them really close or keep other hours. On other public holidays (Martin Luther King Jr. Day) they are open
 *  as usual and the list shows; /facilities/ keeps its wider guard (lib/public-holidays.ts holidayGuardDates).
 *  It hides rows only. Whether a page is indexed is counted as on any other day (pages/today.astro, lib/evening-verdict.ts). */
import { HOLIDAY_PAGE_DEFS } from '../config/holiday-pages/calendar';
import type { CountryId } from './country-profile';
import { occurrenceDay } from './holiday-calendar';
import { DAY_MS } from './units';

const EVERY_TOWN = ['12-24', '12-25', '12-31', '01-01'];
const US = new Set([...EVERY_TOWN, '07-04']);
const UK = new Set([...EVERY_TOWN, '12-26']);
const SCOTLAND = new Set([...UK, '01-02']);
const THANKSGIVING = HOLIDAY_PAGE_DEFS.find((d) => d.slug === 'thanksgiving')!;

/** `day`: the town's local day number (days since epoch). */
export function usualHoursOff(town: { townId: string; country: CountryId; nation?: string }, day: number): boolean {
  const date = new Date(day * DAY_MS);
  const mmdd = date.toISOString().slice(5, 10);
  if (town.country === 'us') return US.has(mmdd) || occurrenceDay(THANKSGIVING, date.getUTCFullYear()) / DAY_MS === day;
  return (town.nation === 'scotland' ? SCOTLAND : UK).has(mmdd);
}
