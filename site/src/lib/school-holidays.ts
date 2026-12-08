/** /school-holidays/ (owner 2026-12-08): "When are the school holidays in <town>?" from the council's own term dates, entered by hand into
 *  config/school-holidays/<town>.json (Glasgow: the council's site challenges our requests; permission in sources/). Pure functions; the page
 *  renders what they return. A town without a file, or with a file whose `years` is empty, has no page and no nav entry. */

export type HolidayKind = 'term' | 'holiday' | 'inservice' | 'public_holiday';
export interface HolidayEntry { kind: HolidayKind; name: string; start: string; end: string }
export interface SchoolYear { schoolYear: string; entries: HolidayEntry[] }
export interface SchoolHolidaysData {
  townId: string; authority: string; source: { name: string; url: string }; permission: string; checkedOn: string | null; years: SchoolYear[];
}

const FILES = import.meta.glob<SchoolHolidaysData>('../config/school-holidays/*.json', { eager: true, import: 'default' });
const BY_TOWN: Record<string, SchoolHolidaysData> = Object.fromEntries(Object.values(FILES).map((d) => [d.townId, d]));

/** The town's data when it has dates to show, else null (no page, no nav). */
export function schoolHolidaysFor(townId: string, files: Record<string, SchoolHolidaysData> = BY_TOWN): SchoolHolidaysData | null {
  const d = files[townId];
  return d && d.checkedOn && d.years.some((y) => y.entries.length > 0) ? d : null;
}
export const townHasSchoolHolidays = (townId: string): boolean => schoolHolidaysFor(townId) !== null;

const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const WD = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const p = (iso: string) => { const d = new Date(`${iso}T00:00:00Z`); return `${WD[d.getUTCDay()]} ${d.getUTCDate()} ${MON[d.getUTCMonth()]}`; };

/** "Mon 21 Dec" / "Mon 21 Dec – Tue 5 Jan" (en-GB, inclusive end). */
export const ukRange = (start: string, end: string): string => (start === end ? p(start) : `${p(start)} – ${p(end)}`);

/** The next holiday not yet over (today in the town's zone), across the years; null when none is left. */
export function nextHoliday(data: SchoolHolidaysData, todayIso: string): HolidayEntry | null {
  return data.years.flatMap((y) => y.entries).filter((e) => e.kind === 'holiday' && e.end >= todayIso)
    .sort((a, b) => a.start.localeCompare(b.start))[0] ?? null;
}

/** The status sentence under the H1. */
export const nextHolidayLine = (e: HolidayEntry | null): string | null => (e ? `Next holiday: ${e.name}, ${ukRange(e.start, e.end)}` : null);

/** Years still running or to come, entries in date order; past years drop out. */
export function currentYears(data: SchoolHolidaysData, todayIso: string): SchoolYear[] {
  return data.years
    .filter((y) => y.entries.some((e) => e.end >= todayIso))
    .map((y) => ({ ...y, entries: [...y.entries].sort((a, b) => a.start.localeCompare(b.start)) }));
}

/** "2026/27": the first school year still running (the title follows the data, never the build date). */
export const titleYear = (data: SchoolHolidaysData, todayIso: string): string | null => currentYears(data, todayIso)[0]?.schoolYear ?? null;
