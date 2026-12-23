/** /school-calendar/ for a US town whose district dates are in config/school-holidays/<town>.json with locale "en-US" (Chicago Public
 *  Schools, owner 23 Dec 2026): Glasgow's /school-holidays/ page (lib/school-holidays.ts, pages/[schoolholidays].astro) in US words and
 *  US dates. What differs from Glasgow: "last day" and "back" instead of "break up"; a day without students (professional development,
 *  parent-teacher conferences) is a day off of its own, because it is one for families; days off that touch each other, also across a
 *  weekend, are one (Mon Nov 2 + Tue Nov 3, 2026). Every date is a row of the data; nothing is computed from a calendar. */
import { DAY_MS as DAY } from './units';
import { BUILD_CHECK_TITLE_MAX_LENGTH as TITLE_MAX, META_DESCRIPTION_MAX as META_MAX } from './constants';
import type { HolidayEntry, SchoolHolidaysData } from './school-holidays';

const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const WD = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const ms = (iso: string) => Date.parse(`${iso}T00:00:00Z`);
const md = (iso: string) => { const d = new Date(ms(iso)); return `${MON[d.getUTCMonth()]} ${d.getUTCDate()}`; };
const wd = (iso: string) => `${WD[new Date(ms(iso)).getUTCDay()]}, ${md(iso)}`;
/** "Wed, Dec 23, 2026". */
export const usDate = (iso: string): string => `${wd(iso)}, ${iso.slice(0, 4)}`;
const wdy = (iso: string) => `${wd(iso)}, ${iso.slice(0, 4)}`;
/** "Nov 2–3", "Dec 21–Jan 4", "Jan 18". */
const span = (a: string, b: string) => (a === b ? md(a) : a.slice(0, 7) === b.slice(0, 7) ? `${md(a)}–${Number(b.slice(8))}` : `${md(a)}–${md(b)}`);
const wdSpan = (a: string, b: string) => (a === b ? wd(a) : `${wd(a)} to ${wd(b)}`);

/** "Mon, Dec 21 – Fri, Jan 1" (a row's dates). */
export const usRange = (start: string, end: string): string => (start === end ? wd(start) : `${wd(start)} – ${wd(end)}`);

/** One stretch without school. `named`: Thanksgiving, winter, spring or summer break, with its last school day and first day back. */
export interface UsBreak { label: string; named: boolean; first: string; last: string; close: HolidayEntry | null; back: HolidayEntry | null }

/** The next school day after `iso` when only a weekend lies between. */
const touches = (end: string, start: string) => {
  const gap = (ms(start) - ms(end)) / DAY;
  return gap <= 1 || (gap <= 3 && new Date(ms(end)).getUTCDay() === 5);
};

export function usBreaks(data: SchoolHolidaysData): UsBreak[] {
  const all = data.years.flatMap((y) => y.entries).sort((a, b) => a.start.localeCompare(b.start));
  const groups: HolidayEntry[][] = [];
  for (const e of all.filter((x) => x.kind === 'holiday' || x.kind === 'inservice')) {
    const g = groups[groups.length - 1];
    if (g && touches(g[g.length - 1].end, e.start)) g.push(e); else groups.push([e]);
  }
  const out = groups.map((g): UsBreak => {
    const main = g.find((e) => e.break) ?? g.find((e) => e.kind === 'holiday') ?? g[0];
    const first = g[0].start, last = g[g.length - 1].end, named = !!main.break;
    return {
      label: main.name, named, first, last,
      close: named ? all.find((e) => e.kind === 'last_day' && ms(e.start) < ms(first) && ms(first) - ms(e.start) <= 4 * DAY) ?? null : null,
      back: named ? all.find((e) => e.kind === 'return' && ms(e.start) > ms(last) && ms(e.start) - ms(last) <= 4 * DAY) ?? null : null,
    };
  });
  for (const c of all.filter((e) => e.kind === 'last_day' && e.last_day)) {
    const back = all.find((e) => e.kind === 'return' && e.start > c.start);
    if (back) out.push({ label: 'Summer break', named: true, first: c.start, last: back.start, close: c, back });
  }
  return out.sort((a, b) => a.first.localeCompare(b.first));
}

/** Our own words start in lower case inside a sentence; a holiday's name keeps its capitals. */
const lower = (s: string) => s.replace(/^(Winter break|Spring break|Summer break|Professional|Parent)/, (m) => m.toLowerCase());
const yearLabel = (b: UsBreak) => {
  const y = b.close!.start.slice(0, 4), z = b.back!.start.slice(0, 4);
  return y === z ? y : `${y}-${z.slice(2)}`;
};

/** Title, description, H1 and first line, all naming the next stretch without school and rolling on by themselves; a break stays
 *  through its first day back. Up to and including the last school day: last day and back; from the day after it: the return date first. */
export function usSchoolMeta(data: SchoolHolidaysData, todayIso: string): { title: string; description: string; h1: string; firstLine: string | null } {
  const name = data.authority, short = data.short ?? name;
  const years = data.years.filter((y) => y.entries.some((e) => e.end >= todayIso)).map((y) => y.schoolYear).join(' and ');
  const standing = {
    title: `${name} calendar ${years}`,
    description: `${name} calendar ${years}: breaks, holidays, days without school and quarter dates.`,
    h1: `${name} calendar`,
    firstLine: null,
  };
  const breaks = usBreaks(data);
  const b = breaks.find((x) => (x.back?.start ?? x.last) >= todayIso);
  if (!b) return standing;
  const label = lower(b.label);
  let titles: string[], h1: string, firstLine: string, lead: string;
  if (b.close && b.back && todayIso > b.close.start) {
    // During the break, first day back included (owner 23 Dec 2026): the return date leads.
    const back = (f: (iso: string) => string) => `back ${f(b.back!.start)}`;
    titles = [`${name} (${short}) ${label}: ${back(wd)}`, `${name} (${short}) ${label}: ${back(md)}`, `${short} ${label}: ${back(wd)}`];
    h1 = titles[0];
    firstLine = `First day back ${wdy(b.back.start)}. Last school day was ${wdy(b.close.start)}.`;
    lead = `${short} ${label}: first day back ${wdy(b.back.start)}, last school day was ${wdy(b.close.start)}.`;
  } else if (b.close && b.back) {
    const days = (f: (iso: string) => string) => `last day ${f(b.close!.start)}, back ${f(b.back!.start)}`;
    titles = [`${name} ${label}: ${days(wd)}`, `${name} ${label}: ${days(md)}`, `${short} ${label} ${yearLabel(b)}: ${days(wd)}`, `${short} ${label} ${yearLabel(b)}: ${days(md)}`];
    h1 = `${name} ${label}: ${days(wd)}`;
    firstLine = `Last school day ${wdy(b.close.start)}. First day back ${wdy(b.back.start)}.`;
    lead = `${short} ${label}: last school day ${wdy(b.close.start)}, first day back ${wdy(b.back.start)}.`;
  } else {
    const off = wdSpan(b.first, b.last);
    titles = [`${name}: no school ${off}, ${label}`, `${short}: no school ${off}, ${label}`, `${short}: no school ${span(b.first, b.last)}, ${label}`, `${name}: no school ${off}`];
    h1 = `${name}: no school ${off}, ${label}`;
    firstLine = `No school ${off}, ${b.last.slice(0, 4)}: ${label}.`;
    lead = `${short}: no school ${off}, ${b.last.slice(0, 4)} (${label}).`;
  }
  const later = breaks.slice(breaks.indexOf(b) + 1).map((x) => (x.named ? `${lower(x.label)} ${span(x.close?.start ?? x.first, x.back?.start ?? x.last)}` : span(x.first, x.last)));
  let description = lead;
  for (let i = later.length; i > 0; i--) {
    const d = `${lead} Then no school: ${later.slice(0, i).join(', ')}.`;
    if (d.length <= META_MAX) { description = d; break; }
  }
  return {
    title: titles.find((t) => t.length <= TITLE_MAX) ?? standing.title,
    description: description.length <= META_MAX ? description : standing.description,
    h1, firstLine,
  };
}
