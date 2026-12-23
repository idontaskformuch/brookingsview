import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { rowRange, schoolHolidaysFor, schoolHolidaysMeta, schoolPageHref, schoolPageSlug, type SchoolHolidaysData } from './school-holidays';
import { usBreaks, usDate } from './school-calendar-us';
import { enabledSections } from './nav-sections';
import { ALL_CONFIGS } from './site-config';

// The real file: Chicago Public Schools' family calendars 2026-27 and 2027-28 (two PDFs read 23 Dec 2026).
type Year = SchoolHolidaysData['years'][number] & { grid: { no_students_or_teachers: string[]; non_attendance: string[]; marks: Record<string, string> }; student_days: number[] };
const data = JSON.parse(readFileSync(fileURLToPath(new URL('../config/school-holidays/chicago_il.json', import.meta.url)), 'utf8')) as Omit<SchoolHolidaysData, 'years'> & { years: Year[] };
const approved = { ...data, approvedOn: '2026-12-23' }; // the one changed field: the owner's yes
const DAY = 86_400_000;
const iso = (t: number) => new Date(t).toISOString().slice(0, 10);
const days = (a: string, b: string) => { const o: string[] = []; for (let t = Date.parse(a); t <= Date.parse(b); t += DAY) { const w = new Date(t).getUTCDay(); if (w && w < 6) o.push(iso(t)); } return o; };
const MONTH = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

describe('nothing is published before the owner has approved the dates (QA build.school-dates-approved)', () => {
  it('approvedOn null = no data for any page, link or nav entry; a file without the key (Glasgow) is not affected', () => {
    expect(schoolHolidaysFor('chicago_il', { chicago_il: { ...data, approvedOn: null } })).toBeNull();
    expect(schoolHolidaysFor('chicago_il', { chicago_il: approved })).not.toBeNull();
    expect(schoolHolidaysFor('glasgow')).not.toBeNull();
  });
  it('the site follows the file: page, nav entry and link exist exactly when approvedOn is set', () => {
    const on = !!data.approvedOn;
    expect(schoolPageHref('chicago_il')).toBe(on ? '/school-calendar/' : null);
    const chicago = ALL_CONFIGS.find((c) => c.townId === 'chicago_il')!;
    expect(enabledSections(chicago).some((s) => s.id === 'schoolcal')).toBe(on);
    expect(enabledSections(chicago).some((s) => s.id === 'schoolholidays')).toBe(false);
    expect(schoolPageSlug(approved)).toBe('school-calendar');
  });
});

describe.each(data.years.map((y) => [y.schoolYear, y] as const))('%s: every date is in the PDF', (_n, y) => {
  const grey = new Set(y.grid.no_students_or_teachers), green = new Set(y.grid.non_attendance);
  const row = (kind: string, last = false) => y.entries.find((e) => e.kind === kind && !!e.last_day === last)!;
  it("the white days of the month grid add up to the PDF's own student days per quarter (42, 45, 42, 47 = 176)", () => {
    const first = row('return').start;
    const ends = y.entries.filter((e) => /quarter ends/.test(e.name)).map((e) => e.start);
    expect(ends).toHaveLength(4);
    expect(ends.map((d) => y.grid.marks[d])).toEqual(['Q', 'Q', 'Q', 'Q']);
    const starts = [first, ...ends.slice(0, 3).map((d) => iso(Date.parse(d) + DAY))];
    expect(starts.map((s, i) => days(s, ends[i]).filter((d) => !grey.has(d) && !green.has(d)).length)).toEqual(y.student_days);
    expect(y.source_text).toContain(y.student_days.join(' '));
  });
  it('days off are shaded and school days are white, every one of them', () => {
    const school = days(row('return').start, row('last_day', true).start);
    const off = new Set(y.entries.filter((e) => e.kind === 'holiday' || e.kind === 'inservice').flatMap((e) => days(e.start, e.end)));
    expect(school.filter((d) => grey.has(d) || green.has(d))).toEqual(school.filter((d) => off.has(d)));
    for (const e of y.entries) {
      if (e.kind === 'holiday') for (const d of days(e.start, e.end)) expect(grey.has(d), `${e.name} ${d}`).toBe(true);
      if (e.kind === 'inservice') expect(green.has(e.start), `${e.name} ${e.start}`).toBe(true);
      if (e.kind === 'last_day' || e.kind === 'return') expect(grey.has(e.start) || green.has(e.start), `${e.name} ${e.start}`).toBe(false);
    }
  });
  it("each row's lines are lines of the PDF text and name its first day; a row without lines says how it was read", () => {
    const lines = new Set(y.source_text.split('\n'));
    for (const e of y.entries) {
      for (const l of e.source_lines) expect(lines.has(l), l).toBe(true);
      if (e.source_lines.length === 0) { expect(e.from_grid, e.name).toMatch(/month grid/); continue; }
      const d = new Date(`${e.start}T00:00:00Z`);
      const text = e.source_lines.join(' ');
      if (/Emergency/.test(e.name)) { for (const x of days(e.start, e.end)) expect(y.grid.marks[x], x).toBe('E'); continue; }
      // the PDF's text names only the holiday itself (Thu + Fri); the grey Mon-Wed come from the grid
      const day = e.name === 'Thanksgiving break' ? new Date(d.getTime() + 3 * DAY) : d;
      expect(text, `${e.name} ${e.start}`).toContain(MONTH[day.getUTCMonth()]);
      expect(text, `${e.name} ${e.start}`).toMatch(new RegExp(`(^|\\D)0?${day.getUTCDate()}(\\D|$)`));
    }
  });
});

describe('/school-calendar/ in US words (owner 23 Dec 2026)', () => {
  const meta = (day: string) => schoolHolidaysMeta(approved, 'Chicago', day);
  it('before the winter break, through the last school day: last day and first day back, Jan 4 counted as a day off', () => {
    for (const d of ['2026-12-17', '2026-12-18']) expect(meta(d), d).toEqual({
      title: 'Chicago Public Schools winter break: last day Dec 18, back Jan 5',
      description: 'CPS winter break: last school day Fri, Dec 18, 2026, first day back Tue, Jan 5, 2027. Then no school: Jan 18, Jan 29, Feb 15, Feb 23.',
      h1: 'Chicago Public Schools winter break: last day Fri, Dec 18, back Tue, Jan 5',
      firstLine: 'Last school day Fri, Dec 18, 2026. First day back Tue, Jan 5, 2027.',
    });
  });
  it('during the break and on the return day the return date leads (owner 23 Dec 2026); the day after it rolls on', () => {
    for (const d of ['2026-12-19', '2026-12-23', '2027-01-04', '2027-01-05']) {
      expect(meta(d), d).toEqual({
        title: 'Chicago Public Schools (CPS) winter break: back Tue, Jan 5',
        description: 'CPS winter break: first day back Tue, Jan 5, 2027, last school day was Fri, Dec 18, 2026. Then no school: Jan 18, Jan 29, Feb 15, Feb 23.',
        h1: 'Chicago Public Schools (CPS) winter break: back Tue, Jan 5',
        firstLine: 'First day back Tue, Jan 5, 2027. Last school day was Fri, Dec 18, 2026.',
      });
    }
    expect(meta('2027-01-06').title).not.toContain('winter break');
    expect(meta('2027-11-24').title).toBe('Chicago Public Schools (CPS) Thanksgiving break: back Mon, Nov 29');
    expect(meta('2027-07-01').title).toMatch(/summer break: back Mon, Aug 23$/);
  });
  it("owner's change: no report-card row on Jan 28, 2028, the professional development day stays", () => {
    expect(data.years[1].entries.filter((e) => e.start === '2028-01-28').map((e) => e.name)).toEqual(['Professional development day']);
  });
  it('the source line: the district, linked to its calendar, with the last check', () => {
    const page = readFileSync(fileURLToPath(new URL('../pages/[schoolholidays].astro', import.meta.url)), 'utf8');
    expect(page).toContain('Source: <a href={data.source.url} rel="noopener">{data.authority}</a>, last checked {checked}');
    expect(page).toContain('reread && reread > data.checkedOn!');
    expect([data.source.url, usDate(data.checkedOn!)]).toEqual(['https://www.cps.edu/calendar/', 'Wed, Dec 23, 2026']);
  });
  it('rolls on: a holiday, a professional development day, spring break, summer', () => {
    expect(meta('2027-01-06')).toMatchObject({ title: 'CPS: no school Mon, Jan 18, Martin Luther King Jr. Day', firstLine: 'No school Mon, Jan 18, 2027: Martin Luther King Jr. Day.' });
    expect(meta('2027-01-19').title).toBe('CPS: no school Fri, Jan 29, professional development day');
    expect(meta('2027-02-24').title).toBe('Chicago Public Schools spring break: last day Mar 19, back Mar 29');
    expect(meta('2027-06-01').title).toBe('Chicago Public Schools summer break: last day Jun 11, back Aug 23');
    expect(meta('2027-11-12').title).toMatch(/^CPS Thanksgiving break 2027: last day .*Nov 19, back .*Nov 29$/);
  });
  it('days off that touch are one: Nov 2-3 2026, Nov 1-2 2027, Feb 21-22 and Apr 13-14 2028', () => {
    const b = usBreaks(approved).map((x) => `${x.first}/${x.last}`);
    for (const x of ['2026-11-02/2026-11-03', '2027-11-01/2027-11-02', '2028-02-21/2028-02-22', '2028-04-13/2028-04-14', '2026-12-21/2027-01-04', '2027-12-20/2028-01-03']) expect(b).toContain(x);
  });
  it('every day of both school years: 65/155 characters, US words, every named break has both its days; no return after June 2028, none invented', () => {
    for (let t = Date.parse('2026-08-01'); t <= Date.parse('2028-07-01'); t += DAY) {
      const m = meta(iso(t));
      expect(m.title.length, m.title).toBeLessThanOrEqual(65);
      expect(m.description.length, m.description).toBeLessThanOrEqual(155);
      expect(`${m.title} ${m.description} ${m.h1}`).not.toMatch(/break up|term|undefined|holidays:/);
    }
    for (const b of usBreaks(approved).filter((x) => x.named)) expect([b.close, b.back], b.label).not.toContain(null);
    expect(meta('2028-06-01')).toMatchObject({ title: 'Chicago Public Schools calendar 2027-28', firstLine: null });
  });
  it('rows read as US dates', () => {
    expect(rowRange(approved, '2026-12-21', '2027-01-01')).toBe('Mon, Dec 21 – Fri, Jan 1');
  });
});
