/** /school-holidays/ (owner 2026-12-08): "When are the school holidays in <town>, and when do schools close early or go back?" from the
 *  council's own term dates, pasted by the owner into config/school-holidays/<town>.json (Glasgow: the council's site challenges our
 *  requests; permission in sources/). Each school year keeps the pasted text verbatim (`source_text`) and the rows structured from it.
 *  Pure functions; the page renders what they return. A town without a file, or with no dates, has no page and no nav entry. */
import { DAY_MS as DAY } from './units';
import { BUILD_CHECK_TITLE_MAX_LENGTH as TITLE_MAX, META_DESCRIPTION_MAX as META_MAX, SCHOOL_BREAK_META_LEAD_DAYS } from './constants';

export type HolidayKind = 'holiday' | 'inservice' | 'return' | 'early_close' | 'teachers_return';
export interface HolidayEntry {
  kind: HolidayKind; name: string; start: string; end: string; source_lines: string[];
  /** early_close: the closing time as the council gives it ("2.30pm"). */
  time?: string;
  /** As the council marks it: "may change", "proposed". */
  flag?: string;
  /** The last day of the school year (an early close). */
  last_day?: boolean;
}
export interface SchoolYear { schoolYear: string; read_on: string; source_text: string; entries: HolidayEntry[] }
export interface SchoolHolidaysData {
  townId: string; authority: string; source: { name: string; url: string }; permission: string; checkedOn: string | null; years: SchoolYear[];
  /** The council's own closures page as a plain link (owner 2026-12-09, Glasgow: never read, the site challenges us). */
  closures?: { label: string; url: string };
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
const ms = (iso: string) => Date.parse(`${iso}T00:00:00Z`);
const p = (iso: string) => { const d = new Date(ms(iso)); return `${WD[d.getUTCDay()]} ${d.getUTCDate()} ${MON[d.getUTCMonth()]}`; };
/** "18 Dec" (no weekday) and "Fri 18 Dec 2026" (with the year), for the page's meta. */
const dm = (iso: string) => { const d = new Date(ms(iso)); return `${d.getUTCDate()} ${MON[d.getUTCMonth()]}`; };
const py = (iso: string) => `${p(iso)} ${iso.slice(0, 4)}`;

/** "Mon 21 Dec" / "Mon 21 Dec – Mon 4 Jan" (en-GB, inclusive end). */
export const ukRange = (start: string, end: string): string => (start === end ? p(start) : `${p(start)} – ${p(end)}`);

const allEntries = (data: SchoolHolidaysData) => data.years.flatMap((y) => y.entries).sort((a, b) => a.start.localeCompare(b.start));

/** The next day(s) off for pupils not yet over: a holiday or an in-service day. Null when none is left. */
export function nextHoliday(data: SchoolHolidaysData, todayIso: string): HolidayEntry | null {
  return allEntries(data).find((e) => (e.kind === 'holiday' || e.kind === 'inservice') && e.end >= todayIso) ?? null;
}

/** The early close on the last school day before a holiday (up to 4 days before it) and the return after it (up to 4 days after). */
export function aroundHoliday(data: SchoolHolidaysData, h: HolidayEntry): { close: HolidayEntry | null; back: HolidayEntry | null } {
  const all = allEntries(data);
  const close = all.find((e) => e.kind === 'early_close' && ms(e.start) < ms(h.start) && ms(h.start) - ms(e.start) <= 4 * DAY) ?? null;
  const back = all.find((e) => e.kind === 'return' && ms(e.start) > ms(h.end) && ms(e.start) - ms(h.end) <= 4 * DAY) ?? null;
  return { close, back };
}

/** The status sentence under the H1: "Christmas holidays: Mon 21 Dec – Mon 4 Jan. Schools close 2.30pm Fri 18 Dec, return Tue 5 Jan". */
export function nextHolidayLine(data: SchoolHolidaysData, todayIso: string): string | null {
  const h = nextHoliday(data, todayIso);
  if (!h) return null;
  const { close, back } = aroundHoliday(data, h);
  const parts = [close?.time ? `Schools close ${close.time} ${p(close.start)}` : null, back ? `return ${p(back.start)}` : null].filter(Boolean);
  return `${h.name}: ${ukRange(h.start, h.end)}${h.flag ? ` (${h.flag})` : ''}${parts.length ? `. ${parts.join(', ')}` : ''}`;
}

/** Years still running or to come, entries in date order; past years drop out. */
export function currentYears(data: SchoolHolidaysData, todayIso: string): SchoolYear[] {
  return data.years
    .filter((y) => y.entries.some((e) => e.end >= todayIso))
    .map((y) => ({ ...y, entries: [...y.entries].sort((a, b) => a.start.localeCompare(b.start)) }));
}

/** "2026/27 and 2027/28": the school years on the page (the title follows the data, never the build date). */
export const yearsLabel = (years: SchoolYear[]): string => years.map((y) => y.schoolYear).join(' and ');

/** The row's text after the name: the closing time of an early close, the council's own flag. */
export const rowNote = (e: HolidayEntry): string | null => [e.kind === 'early_close' && e.time ? `closes ${e.time}` : null, e.flag ?? null].filter(Boolean).join(' · ') || null;

/** The page's title and description (owner 2026-12-14; an exception, for this page only, to the owner's 2026-12-05 rule of no day
 *  dates in meta). A break with both an early close and a return in the data has two phases:
 *  - 'before', from SCHOOL_BREAK_META_LEAD_DAYS days before the close until the day before it: break-up day and return day;
 *  - 'during', from the close day to the return day, both inclusive: the return day first.
 *  Otherwise ('standing') the term-dates title. A title over BUILD_CHECK_TITLE_MAX_LENGTH drops its weekdays, then falls back to the
 *  standing one; a description over META_DESCRIPTION_MAX falls back to the standing one. The breaks are walked in date order with
 *  aroundHoliday() rather than read from nextHoliday(): that would give February on the return day (5 Jan 2027) and Good Friday /
 *  Easter Monday in the three weeks before the 2 Apr 2027 close. */
export type SchoolMetaPhase = 'before' | 'during' | 'standing';
export function schoolHolidaysMeta(data: SchoolHolidaysData, city: string, todayIso: string): { phase: SchoolMetaPhase; title: string; description: string } {
  const label = yearsLabel(currentYears(data, todayIso));
  const next = nextHoliday(data, todayIso);
  const standing = {
    phase: 'standing' as const,
    title: `${city} school holidays ${label}: term dates`,
    description: `${next ? `Next: ${next.name}. ` : ''}${city} school term dates, holidays and early closures for ${label}, from ${data.authority}.`,
  };
  const t = ms(todayIso);
  const hit = allEntries(data).filter((e) => e.kind === 'holiday').map((h) => ({ h, ...aroundHoliday(data, h) }))
    .find(({ close, back }) => close && back && t >= ms(close.start) - SCHOOL_BREAK_META_LEAD_DAYS * DAY && t <= ms(back.start));
  if (!hit) return standing;
  const { h, close, back } = hit as { h: HolidayEntry; close: HolidayEntry; back: HolidayEntry };
  const tail = `${data.authority} term dates for ${label}.`;
  const fit = (titles: string[], description: string, phase: SchoolMetaPhase) => {
    const title = titles.find((s) => s.length <= TITLE_MAX);
    return title && description.length <= META_MAX ? { phase, title, description } : standing;
  };
  if (t < ms(close.start)) {
    return fit(
      [`${h.name}: ${city} schools break up ${p(close.start)}, back ${p(back.start)}`, `${h.name}: ${city} schools break up ${dm(close.start)}, back ${dm(back.start)}`],
      `${city} schools close ${close.time ? `${close.time} ` : ''}${py(close.start)} for the ${h.name}, back ${py(back.start)}. ${tail}`,
      'before',
    );
  }
  return fit(
    [`${h.name}: ${city} schools back ${p(back.start)}`, `${h.name}: ${city} schools back ${dm(back.start)}`],
    `${city} schools return ${py(back.start)} after the ${h.name}. ${tail}`,
    'during',
  );
}

/** The closures link for a town with school-holiday data (owner 2026-12-09): /school-holidays/ and /today/ show it as a plain link. */
export const schoolClosuresLink = (townId: string): { label: string; url: string } | null => {
  const c = schoolHolidaysFor(townId)?.closures;
  return c && /^https:\/\//.test(c.url) ? { label: c.label, url: c.url } : null;
};
