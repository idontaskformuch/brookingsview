/** /school-holidays/ (owner 2026-12-08): "When are the school holidays in <town>, and when do schools close early or go back?" from the
 *  council's own term dates, pasted by the owner into config/school-holidays/<town>.json (Glasgow: the council's site challenges our
 *  requests; permission in sources/). Each school year keeps the pasted text verbatim (`source_text`) and the rows structured from it.
 *  Pure functions; the page renders what they return. A town without a file, or with no dates, has no page and no nav entry. */
import { DAY_MS as DAY } from './units';
import { BUILD_CHECK_TITLE_MAX_LENGTH as TITLE_MAX, META_DESCRIPTION_MAX as META_MAX } from './constants';

import { usRange, usSchoolMeta } from './school-calendar-us';

/** last_day, info: US files only (lib/school-calendar-us.ts). */
export type HolidayKind = 'holiday' | 'inservice' | 'return' | 'early_close' | 'teachers_return' | 'last_day' | 'info';
export interface HolidayEntry {
  kind: HolidayKind; name: string; start: string; end: string; source_lines: string[];
  /** early_close: the closing time as the council gives it ("2.30pm"). */
  time?: string;
  /** As the council marks it: "may change", "proposed". */
  flag?: string;
  /** The last day of the school year (an early close). */
  last_day?: boolean;
  /** US: a named break with its last school day and first day back. */
  break?: boolean;
  /** US: how a date without a text line was read from the PDF's month grid. */
  from_grid?: string;
}
export interface SchoolYear { schoolYear: string; read_on: string; source_text: string; entries: HolidayEntry[] }
export interface SchoolHolidaysData {
  townId: string; authority: string; source: { name: string; url: string }; permission: string; checkedOn: string | null; years: SchoolYear[];
  /** The council's own closures page as a plain link (owner 2026-12-09, Glasgow: never read, the site challenges us). */
  closures?: { label: string; url: string };
  /** US district calendars (Chicago, owner 23 Dec 2026): US words and dates, at /school-calendar/. */
  locale?: 'en-US'; short?: string;
  /** A file with this key is published only once it holds the day the owner approved every date; null = no page, nav entry or table. */
  approvedOn?: string | null;
}

const FILES = import.meta.glob<SchoolHolidaysData>('../config/school-holidays/*.json', { eager: true, import: 'default' });
const BY_TOWN: Record<string, SchoolHolidaysData> = Object.fromEntries(Object.values(FILES).map((d) => [d.townId, d]));

/** The town's data when it has dates to show, else null (no page, no nav). */
export function schoolHolidaysFor(townId: string, files: Record<string, SchoolHolidaysData> = BY_TOWN): SchoolHolidaysData | null {
  const d = files[townId];
  return d && d.checkedOn && d.approvedOn !== null && d.years.some((y) => y.entries.length > 0) ? d : null;
}
export const townHasSchoolHolidays = (townId: string): boolean => schoolHolidaysFor(townId) !== null;
/** The page's path segment: "school-calendar" is what US searchers type (and Brookings' page is called), "school-holidays" elsewhere. */
export const schoolPageSlug = (data: SchoolHolidaysData): string => (data.locale === 'en-US' ? 'school-calendar' : 'school-holidays');
export const schoolPageHref = (townId: string): string | null => { const d = schoolHolidaysFor(townId); return d && `/${schoolPageSlug(d)}/`; };

const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const WD = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const ms = (iso: string) => Date.parse(`${iso}T00:00:00Z`);
const p = (iso: string) => { const d = new Date(ms(iso)); return `${WD[d.getUTCDay()]} ${d.getUTCDate()} ${MON[d.getUTCMonth()]}`; };
/** "18 Dec" (no weekday) and "Fri 18 Dec 2026" (with the year), for the page's meta. */
const dm = (iso: string) => { const d = new Date(ms(iso)); return `${d.getUTCDate()} ${MON[d.getUTCMonth()]}`; };
const py = (iso: string) => `${p(iso)} ${iso.slice(0, 4)}`;
/** "15–17 Feb" within a month, "18 Dec–5 Jan" across months, "26 Mar" for one day. */
const span = (a: string, b: string) => (a === b ? dm(a) : a.slice(0, 7) === b.slice(0, 7) ? `${Number(a.slice(8))}–${dm(b)}` : `${dm(a)}–${dm(b)}`);
/** "Mon 15 Feb to Wed 17 Feb 2027" (the year once when both days share it), "Fri 26 Mar 2027" for one day. */
const pyRange = (a: string, b: string) => (a === b ? py(a) : `${a.slice(0, 4) === b.slice(0, 4) ? p(a) : py(a)} to ${py(b)}`);

/** "Mon 21 Dec" / "Mon 21 Dec – Mon 4 Jan" (en-GB, inclusive end). */
export const ukRange = (start: string, end: string): string => (start === end ? p(start) : `${p(start)} – ${p(end)}`);

/** A row's dates in the page's own country. */
export const rowRange = (data: SchoolHolidaysData, start: string, end: string): string => (data.locale === 'en-US' ? usRange : ukRange)(start, end);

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

/** One break for pupils, built only from data rows (owner 2026-12-15). `first`/`last`: the days off (a holiday row plus any holiday or
 *  in-service rows on the following days: February 15-16 + the in-service 17th). `close`: the early close within 4 days before it (the
 *  last school day). `back`: the return within 4 days after it (the first day back). The summer break has no holiday row: it is the
 *  "Last day of term" early close up to the next return row, with no days-off span of its own. */
export interface SchoolBreak { label: string; schoolYear: string; first: string | null; last: string | null; close: HolidayEntry | null; back: HolidayEntry | null }

/** The break's name for titles: the data's name without a "(...)" note, "holidays" read as "break" (Christmas holidays -> Christmas break). */
const breakLabel = (name: string): string => name.replace(/\s*\(.*\)\s*$/, '').replace(/\bholidays$/i, 'break');
const yearOf = (data: SchoolHolidaysData, e: HolidayEntry): string => data.years.find((y) => y.entries.includes(e))?.schoolYear ?? '';

/** Every break in date order (see SchoolBreak). */
export function schoolBreaks(data: SchoolHolidaysData): SchoolBreak[] {
  const all = allEntries(data);
  const used = new Set<HolidayEntry>();
  const out: SchoolBreak[] = [];
  for (const h of all) {
    if (h.kind !== 'holiday' || used.has(h)) continue;
    let last = h.end;
    for (const e of all) {
      if ((e.kind === 'holiday' || e.kind === 'inservice') && ms(e.start) === ms(last) + DAY) { last = e.end; used.add(e); }
    }
    const { close } = aroundHoliday(data, h);
    const { back } = aroundHoliday(data, { ...h, end: last });
    out.push({ label: breakLabel(h.name), schoolYear: yearOf(data, h), first: h.start, last, close, back });
  }
  const closesUsed = new Set(out.map((b) => b.close).filter(Boolean));
  for (const c of all) {
    if (c.kind !== 'early_close' || closesUsed.has(c)) continue;
    const back = all.find((e) => e.kind === 'return' && ms(e.start) > ms(c.start)) ?? null;
    if (back) out.push({ label: 'Summer break', schoolYear: yearOf(data, c), first: null, last: null, close: c, back });
  }
  const anchor = (b: SchoolBreak) => (b.close?.start ?? b.first)!;
  return out.sort((a, b) => anchor(a).localeCompare(anchor(b)));
}

/** The break the page leads with: the first one whose first day back (or, without one, its last day off) is today or later. */
export function nextBreak(data: SchoolHolidaysData, todayIso: string, breaks: SchoolBreak[] = schoolBreaks(data)): SchoolBreak | null {
  return breaks.find((b) => (b.back?.start ?? b.last)! >= todayIso) ?? null;
}

/** The page's head and top (owner 2026-12-15, replacing the 14 Dec phases; an exception, for this page only, to the owner's
 *  2026-12-05 rule of no day dates in meta). Title, H1 and first line all name the next break, which rolls on by itself:
 *  - title, a break with both a last-school-day and a first-day-back row (Christmas, Spring, Summer): "<city> school holidays:
 *    Christmas, break up Fri 18 Dec, back Tue 5 Jan" (owner 2026-12-15, the searchers' own words); over BUILD_CHECK_TITLE_MAX_LENGTH
 *    without weekdays ("..., break up 18 Dec, back 5 Jan"), then the standing term-dates title. A break with neither row (October Week,
 *    February, Good Friday...) has no break-up day in the data, so it keeps its days off: "<city> school holidays 2026–27: October Week
 *    Mon 12 Oct to Fri 16 Oct", then weekdays dropped, then "15–17 Feb", then without the school year, then the standing title.
 *  - description: last school day (with the early-closing time), first day back, then the next breaks while it fits
 *    META_DESCRIPTION_MAX; the standing description if even the first part does not fit.
 *  - h1: the title's words with weekdays; firstLine: the description's first part. No break left: the standing title and a plain h1.
 *  - during a break with a return row, title and H1 start with the return: "Glasgow schools go back Tue 5 Jan 2027" (owner 23 Dec 2026).
 *  Every date comes from a data row; nothing is derived from a calendar. */
export function schoolHolidaysMeta(data: SchoolHolidaysData, city: string, todayIso: string): { title: string; description: string; h1: string; firstLine: string | null } {
  if (data.locale === 'en-US') return usSchoolMeta(data, todayIso);
  const label = yearsLabel(currentYears(data, todayIso));
  const next = nextHoliday(data, todayIso);
  const standing = {
    title: `${city} school holidays ${label}: term dates`,
    description: `${next ? `Next: ${next.name}. ` : ''}${city} school term dates, holidays and early closures for ${label}, from ${data.authority}.`,
    h1: `${city} school holidays`,
    firstLine: null,
  };
  const breaks = schoolBreaks(data);
  const b = nextBreak(data, todayIso, breaks);
  if (!b) return standing;
  // During the break (the day after the last school day, through the first day back) the question is when they go back (owner 23 Dec 2026).
  const goBack = b.back && todayIso <= b.back.start && (b.close ? todayIso > b.close.start : b.first !== null && todayIso >= b.first) ? b.back : null;
  const from = (b.close && b.back ? b.close.start : b.first ?? b.close!.start);
  const to = (b.close && b.back ? b.back.start : b.last ?? b.back!.start);
  const range = (f: (iso: string) => string) => (from === to ? f(from) : `${f(from)} to ${f(to)}`);
  const head = `${city} school holidays ${b.schoolYear.replace('/', '–')}: ${b.label}`;
  const time = b.close?.time ? ` (schools close ${b.close.time})` : '';
  const firstLine = b.close && b.back
    ? `Last school day ${py(b.close.start)}${time}. First day back ${py(b.back.start)}.`
    : `${b.label}: no school ${pyRange(from, to)}.${b.close ? ` Last school day ${py(b.close.start)}${time}.` : ''}`;
  // Later breaks by their days off; the summer break (no days-off rows) by its last school day and first day back.
  const later = breaks.slice(breaks.indexOf(b) + 1)
    .map((x) => `${x.label} ${x.first && x.last ? span(x.first, x.last) : span(x.close!.start, x.back!.start)}`);
  const lead = goBack ? `Schools in ${city} go back ${py(goBack.start)}.` : firstLine;
  let description = lead;
  for (let i = later.length; i > 0; i--) {
    const d = `${lead} Next: ${later.slice(0, i).join(', ')}.`;
    if (d.length <= META_MAX) { description = d; break; }
  }
  if (goBack) {
    return {
      title: `${city} schools go back ${py(goBack.start)}: school holidays`,
      description, h1: `${city} schools go back ${py(goBack.start)}`,
      firstLine: b.first && b.last ? `${b.label}: no school ${pyRange(b.first, b.last)}.` : null,
    };
  }
  const short = `${city} school holidays: ${b.label} ${span(from, to)}`;
  const name = b.label.replace(/\s+break$/i, '');
  const candidates = b.close && b.back
    ? [p, dm].map((f) => `${city} school holidays: ${name}, break up ${f(b.close!.start)}, back ${f(b.back!.start)}`)
    : [`${head} ${range(p)}`, `${head} ${range(dm)}`, `${head} ${span(from, to)}`, short];
  const title = candidates.find((s) => s.length <= TITLE_MAX) ?? standing.title;
  return { title, description: description.length <= META_MAX ? description : standing.description, h1: `${head} ${range(p)}`, firstLine };
}

/** The closures link for a town with school-holiday data (owner 2026-12-09): /school-holidays/ and /today/ show it as a plain link. */
export const schoolClosuresLink = (townId: string): { label: string; url: string } | null => {
  const c = schoolHolidaysFor(townId)?.closures;
  return c && /^https:\/\//.test(c.url) ? { label: c.label, url: c.url } : null;
};
