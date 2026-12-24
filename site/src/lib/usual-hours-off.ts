/** Days on which nothing may be listed from a place's USUAL opening hours in OpenStreetMap: "Open tonight", its counter, "Open late" and the
 *  cafes "open now" (owner 24 Dec 2026: Broomfield said "24 places open late" on Christmas Eve). The page shows no text in its place.
 *
 *  The same dates as /facilities/ (lib/public-holidays.ts holidayGuardDates: every public holiday of the town and the day before it), plus the
 *  holiday pages' own days (isHolidayDay), plus Dec 24, 25, 31 and Jan 1 in every town, so a town without a holiday list has them too.
 *  It hides rows only. Whether a page is indexed is counted as on any other day (pages/today.astro, lib/evening-verdict.ts). */
import type { CountryId } from './country-profile';
import { isHolidayDay } from './open-tonight';
import { holidayGuardDates } from './public-holidays';
import { DAY_MS } from './units';

const EVERY_TOWN = new Set(['12-24', '12-25', '12-31', '01-01']);

/** `day`: the town's local day number (days since epoch). */
export function usualHoursOff(town: { townId: string; country: CountryId; nation?: string }, day: number): boolean {
  const iso = new Date(day * DAY_MS).toISOString().slice(0, 10);
  return EVERY_TOWN.has(iso.slice(5)) || isHolidayDay(town.country, day) || holidayGuardDates(town.townId, town.country, town.nation, iso).includes(iso);
}
