/** /holidays/ (search-fixes spec Phase 1, owner 2026-12-10): the town's official public holidays for this year and next, what
 *  each one changes in the town, the next one first, and the school breaks. Pure functions; the page is pages/[holidays].astro.
 *
 *  - Which days are holidays comes only from the official list the country profile names (config/countries/*.json
 *    `publicHolidays.dataset`): OPM's federal schedule (US) or GOV.UK's Scotland division. Nothing is computed or hard-coded.
 *  - "What changes" on a day comes from (a) the town's holiday pages: their confirmed closure rows for that exact day, or for a
 *    later season the line /holidays/ always showed ("Closed in 2026: ..."), and (b) config/public-holidays/effects.ts rules,
 *    each from a service's own source. A day with neither has an empty cell; a table where no day has one has no such column.
 *  - School breaks come from the town's school data files (school-holidays, school-calendar, school-districts), as they are.
 *  - Local holidays (owner 2026-12-10, Glasgow): rules in the town's own config (configs/<town>.json `local_holidays`), credited to
 *    the council page. A rule landing on an official date marks that row instead of adding one. No in-lieu day is computed.
 *  - A row from Dec 24 to Jan 4 links to /new-year/ (Phase 2, owner 2026-12-10), with the places its confirmed rows close that day
 *    when no other link on the row already says what is closed (Glasgow and Broomfield, whose Christmas rows hold their count).
 *  - US rows show the common name first and the official one after it (country profile `commonNames`, owner 2026-12-10). */
import usFederal from '../config/holiday-pages/us/federal-holidays.json';
import { SCOTLAND_BANK_HOLIDAYS, BANK_HOLIDAYS_SOURCE, BANK_HOLIDAYS_CHECKED } from '../config/holiday-pages/gb/bank-holidays';
import { holidayEffectRules } from '../config/public-holidays/effects';
import type { HolidayPageEntry } from '../config/holiday-pages/registry';
import { publicHolidayProfile, type CountryId, type PublicHolidayProfile } from './country-profile';
import { listWords, type ConfirmedFact, type Source } from './holiday-page';
import { countHeld, holidayOverviewLine } from './holiday-view';
import { formatDayLong, occurrenceDay, pageWindow } from './holiday-calendar';
import type { SchoolHolidaysData } from './school-holidays';
import type { SchoolCalendarData } from './school-calendar';
import { closedNamesOnDay, NEW_YEAR_DAYS, seasonOf } from './new-year';
import { DAY_MS as DAY } from './units';
import { guardDatesFrom } from './holiday-guard';

const MONTHS_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const WEEKDAYS_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
export type Locale = 'en-US' | 'en-GB';

export interface OfficialHoliday { date: string; name: string; note: string }
export interface HolidayDataset { rows: OfficialHoliday[]; source: Source; checkedOn: string }

export const DATASETS: Record<string, HolidayDataset> = {
  'us-federal': {
    rows: usFederal.events.map((e) => ({ date: e.date, name: e.title, note: e.notes })),
    source: usFederal.source,
    checkedOn: usFederal.checkedOn,
  },
  'gb-scotland': {
    rows: SCOTLAND_BANK_HOLIDAYS.map((e) => ({ date: e.date, name: e.title, note: e.notes })),
    source: BANK_HOLIDAYS_SOURCE,
    checkedOn: BANK_HOLIDAYS_CHECKED,
  },
};

export const dayOf = (iso: string): number => Date.parse(`${iso}T00:00:00Z`);
const isoOf = (day: number): string => new Date(day).toISOString().slice(0, 10);

/** The day a holiday really is, where the list has only the day off for it: GOV.UK's 28 Dec 2026 is a substitute for Boxing Day, OPM's
 *  3 Jul 2026 the observed Independence Day. Places close on the real day too (owner 25 Dec 2026: 26 Dec and 2 Jan in Scotland). */
const FIXED_DATE: Record<string, string> = {
  'New Year’s Day': '01-01', '2nd January': '01-02', 'St Andrew’s Day': '11-30', 'Christmas Day': '12-25', 'Boxing Day': '12-26',
  'Juneteenth National Independence Day': '06-19', 'Independence Day': '07-04', 'Veterans Day': '11-11',
};
export function realHolidayDate(row: Pick<OfficialHoliday, 'date' | 'name'>): string {
  const mmdd = FIXED_DATE[row.name.replace(/'/g, '’')];
  if (!mmdd) return row.date;
  const y = Number(row.date.slice(0, 4));
  const gap = (iso: string) => Math.abs(dayOf(iso) - dayOf(row.date));
  return [y - 1, y, y + 1].map((n) => `${n}-${mmdd}`).reduce((a, b) => (gap(b) < gap(a) ? b : a));
}

/** The dates on which no open/closed status may come from weekly hours (lib/holiday-guard.ts, owner 13 Dec 2026): every public
 *  holiday /holidays/ lists for the town (its official dataset plus its local rules) from the build year to the next, the real day of
 *  one that has a substitute day off, and the day before each. A town whose country has no dataset gets []. */
export function holidayGuardDates(townId: string, country: CountryId | undefined, nation: string | undefined, todayIso: string): string[] {
  return guardDatesFrom(publicHolidayDays(townId, country, nation, todayIso)).filter((d) => d >= isoOf(dayOf(todayIso) - 2 * DAY));
}

/** Every public holiday /holidays/ lists for the town, last year's to next year's, with the real day of one that has a substitute day off. */
function publicHolidayDays(townId: string, country: CountryId | undefined, nation: string | undefined, todayIso: string): string[] {
  const profile = publicHolidayProfile(country, nation);
  const dataset = profile ? DATASETS[profile.dataset] ?? null : null;
  if (!dataset) return [];
  const [y1, y2] = yearsShown(todayIso);
  const years = [y1 - 1, y1, y2]; // the year before too, so Jan 1 guards Dec 31 when the build runs on Jan 1
  const inYears = (iso: string) => years.includes(Number(iso.slice(0, 4)));
  const days = dataset.rows.filter((r) => inYears(r.date)).flatMap((r) => [r.date, realHolidayDate(r)]);
  const local = localHolidaysFor(townId);
  if (local) for (const y of years) for (const rule of local.rules) days.push(localRuleDate(rule, y));
  return days;
}

/** The days /help/ does not trust weekly hours (owner 27 Dec 2026): the town's public holidays and December 31, sorted, from yesterday on. */
export function helpHolidayDates(townId: string, country: CountryId | undefined, nation: string | undefined, todayIso: string): string[] {
  const days = [...publicHolidayDays(townId, country, nation, todayIso), ...yearsShown(todayIso).map((y) => `${y}-12-31`), `${Number(todayIso.slice(0, 4)) - 1}-12-31`];
  return [...new Set(days)].filter((d) => d >= isoOf(dayOf(todayIso) - DAY)).sort();
}

/** The two calendar years the page covers: the town's current year and the next (the title's {y1} and {y2}). */
export function yearsShown(todayIso: string): [number, number] {
  const y = Number(todayIso.slice(0, 4));
  return [y, y + 1];
}

export interface ChangeLink { label: string; href: string; line: string | null }
export interface PublicHolidayRow {
  date: string;
  /** The name shown first: the common name where the profile has one, else the official name. */
  name: string;
  /** The official name when it differs from `name` (shown after it, smaller), else null. */
  official: string | null;
  note: string;
  /** "Glasgow local holiday" on a local-only row; "Also a Glasgow local holiday (Spring holiday)" on an official row it lands on. */
  local: string | null;
  past: boolean;
  changes: ChangeLink[];
}

/** A local holiday rule from the town's config. weekday 0 = Sunday; n 1-5 or -1 = last; offsetDays moves the result. */
export type LocalHolidayRule =
  | { name: string; kind: 'easter'; offsetDays?: number; note?: string }
  | { name: string; kind: 'fixed'; month: number; day: number; offsetDays?: number; note?: string }
  | { name: string; kind: 'nth_weekday'; month: number; weekday: number; n: number; offsetDays?: number;
    /** The row's own small line instead of `label`: a day that is not on the town's own list (Fair Monday, owner 23 Dec 2026). */
    note?: string };
export interface LocalHolidays {
  label: string; tableLabel: string; source: Source; rules: LocalHolidayRule[];
  /** The words between the label and the source link under the table ("are the council’s"). */
  credit: string;
  /** The page's <title> where the town has its own ({city}, {y} = the year shown first), else the country profile's. */
  title?: string;
  /** MM-DD from which next year's table comes before this year's (Glasgow: after the September weekend). None = always this year first. */
  nextYearFirstFrom?: string;
}

/** The years in the order the page shows them (owner 23 Dec 2026): next year first from `nextYearFirstFrom`, when its official dates are
 *  in the dataset. */
export function yearsInOrder(years: [number, number], todayIso: string, local: LocalHolidays | null, dataset: HolidayDataset | null): [number, number] {
  const from = local?.nextYearFirstFrom;
  const flip = !!from && todayIso.slice(5) >= from && !!dataset?.rows.some((r) => r.date.startsWith(`${years[1]}-`));
  return flip ? [years[1], years[0]] : years;
}

const TOWN_CONFIGS = import.meta.glob<{ town_id: string; local_holidays?: LocalHolidays }>('../../../configs/*.json', { eager: true, import: 'default' });

/** The town's local holiday rules (configs/<town>.json `local_holidays`), or null. */
export function localHolidaysFor(townId: string): LocalHolidays | null {
  return Object.values(TOWN_CONFIGS).find((c) => c.town_id === townId)?.local_holidays ?? null;
}

/** Easter Sunday (Gregorian, anonymous algorithm), as a day number. */
export function easterSunday(year: number): number {
  const a = year % 19, b = Math.floor(year / 100), c = year % 100, d = Math.floor(b / 4), e = b % 4;
  const f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3), h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4), k = c % 4, l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31), dayOfMonth = ((h + l - 7 * m + 114) % 31) + 1;
  return Date.UTC(year, month - 1, dayOfMonth);
}

/** The date a rule gives in a year (ISO). */
export function localRuleDate(rule: LocalHolidayRule, year: number): string {
  let day: number;
  if (rule.kind === 'easter') {
    day = easterSunday(year);
  } else if (rule.kind === 'fixed') {
    day = Date.UTC(year, rule.month - 1, rule.day);
  } else if (rule.n > 0) {
    const first = Date.UTC(year, rule.month - 1, 1);
    day = first + (((rule.weekday - new Date(first).getUTCDay() + 7) % 7) + (rule.n - 1) * 7) * DAY;
  } else {
    const last = Date.UTC(year, rule.month, 0);
    day = last - ((new Date(last).getUTCDay() - rule.weekday + 7) % 7) * DAY;
  }
  return isoOf(day + (rule.offsetDays ?? 0) * DAY);
}

/** A holiday page's confirmed closure rows that name this exact day; on the holiday's own day also a row with no day list
 *  (it speaks of the holiday itself). Stricter than holiday-view closedPlaceRows, which counts an undated row on every day. */
function closedOnDay(entry: HolidayPageEntry, dayIso: string): ConfirmedFact[] {
  const own = isoOf(occurrenceDay(entry.def, entry.page.year)) === dayIso;
  return entry.page.facts.filter((f): f is ConfirmedFact => f.status === 'confirmed' && f.change === 'closed'
    && (f.section === 'closures' || f.section === 'help') && (f.closedOn ? f.closedOn.includes(dayIso) : own));
}

/** What the town's holiday pages say about one day: a link to every page whose window holds the day (from the day before the
 *  holiday on). In the season the page's
 *  facts are for, the line lists what its confirmed rows close that day; in a later season only the holiday's own day (or the
 *  day next to it, an observed day) carries the page's "Closed in <year>: ..." line, the same line /holidays/ showed before. */
export function holidayPageChanges(entries: HolidayPageEntry[], dayIso: string): ChangeLink[] {
  const day = dayOf(dayIso);
  const y = new Date(day).getUTCFullYear();
  const out: ChangeLink[] = [];
  for (const e of entries) {
    const season = [y - 1, y].find((s) => { const w = pageWindow(e.def, s); return day >= w.start && day < w.endExclusive; });
    // Only from the day before the holiday (an observed Friday) to the end of the window: a window that opens weeks early for
    // the season's events (Glasgow's Christmas from early November) must not tie St Andrew's Day to the Christmas page.
    if (season === undefined || day < occurrenceDay(e.def, season) - DAY) continue;
    const href = `/${e.def.slug}/`;
    if (season === e.page.year) {
      const names = countHeld(e.page) ? [] : closedOnDay(e, dayIso).map((f) => f.label);
      out.push({ label: `${e.def.label} page`, href, line: names.length ? `Closed: ${listWords(names)}.` : null });
    } else if (season > e.page.year) {
      const near = Math.abs(day - occurrenceDay(e.def, season)) <= DAY;
      out.push({ label: `${e.def.label} page`, href, line: near ? holidayOverviewLine(e.page, e.def, day) : null });
    }
  }
  return out;
}

/** The official list for the two years plus the town's local holidays, by date, each row with what it changes in the town. */
export function publicHolidayRows(
  dataset: HolidayDataset, years: [number, number], todayIso: string, townId: string, entries: HolidayPageEntry[],
  opts: { local?: LocalHolidays | null; commonNames?: Record<string, string>; newYearLabel?: string; newYearOnly?: boolean } = {},
): PublicHolidayRow[] {
  const rules = holidayEffectRules(townId);
  const inYears = (iso: string) => { const y = Number(iso.slice(0, 4)); return y >= years[0] && y <= years[1]; };
  const base: Omit<PublicHolidayRow, 'past' | 'changes'>[] = dataset.rows.filter((r) => inYears(r.date)).map((r) => {
    const common = opts.commonNames?.[r.name];
    return { date: r.date, name: common ?? r.name, official: common && common !== r.name ? r.name : null, note: r.note, local: null };
  });
  const local = opts.local;
  if (local) {
    for (const y of years) {
      for (const rule of local.rules) {
        const date = localRuleDate(rule, y);
        const same = base.find((r) => r.date === date);
        if (same) same.local = `Also a ${local.label}${rule.name === same.name ? '' : ` (${rule.name})`}`;
        else base.push({ date, name: rule.name, official: null, note: '', local: rule.note ?? local.label });
      }
    }
  }
  return base.sort((a, b) => a.date.localeCompare(b.date)).map((r) => {
    // Scotland (owner 31 Dec 2026): January 1 to 4 link to /new-year/ only. Its Christmas window runs past New Year.
    const newYearOnly = !!opts.newYearOnly && !!opts.newYearLabel && r.date.slice(5) <= NEW_YEAR_DAYS.closuresTo;
    const changes = [
      ...holidayPageChanges(newYearOnly ? entries.filter((e) => e.def.slug !== 'christmas') : entries, r.date),
      ...rules.filter((rule) => rule.matches(dayOf(r.date))).map((rule) => ({ label: rule.label, href: rule.href, line: rule.line ?? null })),
    ];
    return { ...r, past: r.date < todayIso, changes: [...changes, ...newYearChanges(entries, r.date, opts.newYearLabel, changes)] };
  });
}

/** A day from Dec 24 to Jan 4: the link to /new-year/, with "Closed: ..." from the Christmas page's confirmed rows for that day when
 *  the data is for that season and no other link on the row already carries a line. No label (no /new-year/ words): nothing. */
export function newYearChanges(entries: HolidayPageEntry[], dayIso: string, label: string | undefined, others: ChangeLink[]): ChangeLink[] {
  const md = dayIso.slice(5);
  const late = md >= NEW_YEAR_DAYS.closuresFrom;
  if (!label || !(late || md <= NEW_YEAR_DAYS.closuresTo)) return [];
  const season = seasonOf(Number(dayIso.slice(0, 4)) - (late ? 0 : 1));
  const xmas = entries.find((e) => e.def.slug === 'christmas' && e.page.year === season.year);
  const names = xmas ? closedNamesOnDay(xmas.page, dayIso) : [];
  const line = names.length > 0 && !others.some((c) => c.line) ? `Closed: ${listWords(names)}.` : null;
  return [{ label: `${label} page`, href: '/new-year/', line }];
}

/** The first holiday on or after today (the block at the top). */
export function nextPublicHoliday(rows: PublicHolidayRow[], todayIso: string): PublicHolidayRow | null {
  return rows.find((r) => r.date >= todayIso) ?? null;
}

/** "Fri, Dec 25" (en-GB: "Fri 25 Dec"): a row in a table headed by its year. */
export function rowDate(iso: string, locale: Locale): string {
  const d = new Date(dayOf(iso));
  const wd = WEEKDAYS_SHORT[d.getUTCDay()];
  const mon = MONTHS_SHORT[d.getUTCMonth()];
  return locale === 'en-GB' ? `${wd} ${d.getUTCDate()} ${mon}` : `${wd}, ${mon} ${d.getUTCDate()}`;
}

/** "Dec 21 – Jan 4, 2027" (en-GB "21 Dec – 4 Jan 2027"); one day: "Jan 18, 2027". */
export function rangeLabel(start: string, end: string, locale: Locale): string {
  const fmt = (iso: string, withYear: boolean) => {
    const d = new Date(dayOf(iso));
    const md = locale === 'en-GB' ? `${d.getUTCDate()} ${MONTHS_SHORT[d.getUTCMonth()]}` : `${MONTHS_SHORT[d.getUTCMonth()]} ${d.getUTCDate()}`;
    return withYear ? (locale === 'en-GB' ? `${md} ${d.getUTCFullYear()}` : `${md}, ${d.getUTCFullYear()}`) : md;
  };
  return start === end ? fmt(end, true) : `${fmt(start, false)} – ${fmt(end, true)}`;
}

export interface SchoolBreak { name: string; start: string; end: string }
export interface SchoolBreaks { authority: string; source: Source; href: string | null; rows: SchoolBreak[] }

/** Broomfield's file (config/school-districts/*.json): breaks inside the school year, per district. */
export interface SchoolDistrictsData {
  townId: string;
  districts: { name: string; source: Source; breaks: { name: string; start: string; end: string }[] }[];
}

const DISTRICT_FILES = import.meta.glob<SchoolDistrictsData>('../config/school-districts/*.json', { eager: true, import: 'default' });

/** The town's school-districts file, or null. */
export function schoolDistrictsFor(townId: string): SchoolDistrictsData | null {
  return Object.values(DISTRICT_FILES).find((d) => d.townId === townId) ?? null;
}

const NO_SCHOOL = /^No School - /;

/** The school breaks that end today or later and start within the two years, from whichever school files the town has. A
 *  Brookings district row counts when the district titles it "No School - <name>" (a whole-district day off; "No School
 *  (ECE-5th Grade) - ..." is for some grades only and is left out). */
export function schoolBreaks(
  files: { holidays: SchoolHolidaysData | null; calendar: SchoolCalendarData | null; districts: SchoolDistrictsData | null },
  todayIso: string, lastIso: string, hrefs: { holidays: string | null; calendar: string | null },
): SchoolBreaks[] {
  const keep = (b: SchoolBreak) => b.end >= todayIso && b.start <= lastIso;
  const out: SchoolBreaks[] = [];
  if (files.holidays) {
    const rows = files.holidays.years.flatMap((y) => y.entries.filter((e) => e.kind === 'holiday'))
      .map((e) => ({ name: e.name, start: e.start, end: e.end })).filter(keep);
    out.push({ authority: files.holidays.authority, source: files.holidays.source, href: hrefs.holidays, rows });
  }
  if (files.calendar) {
    const d = files.calendar.district;
    const rows = d.events.filter((e) => e.kind === 'no_school' && NO_SCHOOL.test(e.title))
      .map((e) => ({ name: e.title.replace(NO_SCHOOL, ''), start: e.start, end: e.end })).filter(keep);
    out.push({ authority: d.name, source: d.source, href: hrefs.calendar, rows });
  }
  for (const d of files.districts?.districts ?? []) {
    out.push({ authority: d.name, source: d.source, href: null, rows: d.breaks.map((b) => ({ name: b.name, start: b.start, end: b.end })).filter(keep) });
  }
  return out.filter((s) => s.rows.length > 0).map((s) => ({ ...s, rows: [...s.rows].sort((a, b) => a.start.localeCompare(b.start)) }));
}

export interface PublicHolidaysMeta { title: string; h1: string; description: string }

const fill = (t: string, city: string, years: [number, number]) =>
  t.replaceAll('{city}', city).replaceAll('{y1}', String(years[0])).replaceAll('{y2}', String(years[1]));

/** Title and H1 from the country profile; the description names the list, the years and the next holiday. */
export function publicHolidaysMeta(profile: PublicHolidayProfile, city: string, years: [number, number], next: PublicHolidayRow | null, locale: Locale): PublicHolidaysMeta {
  const nextPart = next ? ` Next: ${next.name}, ${formatDayLong(dayOf(next.date), locale)}.` : '';
  return {
    title: fill(profile.title, city, years),
    h1: fill(profile.h1, city, years),
    description: `${profile.tableLabel} ${years[0]} and ${years[1]}, with what closes or changes in ${city}.${nextPart}`,
  };
}
