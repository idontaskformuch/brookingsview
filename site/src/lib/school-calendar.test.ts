import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  dayRange, displayTitle, nextDayOffLine, schoolCalendarFor, schoolCalendarView, timeRange, townHasSchoolCalendar,
} from './school-calendar';

// The committed snapshot read 2026-12-05 (scripts/refresh_school_calendar.py): Brookings School District 05-1, Thrillshare
// section 256683, and SDSU's academic calendar. Rows quoted by id/title below are from it verbatim.
const data = schoolCalendarFor('brookings_sd')!;

describe('/school-calendar/ (owner 2026-12-05 p2b)', () => {
  it('only Brookings has a snapshot; other towns get no page and no nav entry', () => {
    expect(townHasSchoolCalendar('brookings_sd')).toBe(true);
    for (const t of ['moreno_valley_ca', 'broomfield_co', 'glasgow']) expect(townHasSchoolCalendar(t)).toBe(false);
  });

  it('5 Dec: next day off is 39356468 Winter Break, inclusive end (district shows "DEC 23 - JAN 4")', () => {
    const v = schoolCalendarView(data, '2026-12-05');
    expect(nextDayOffLine(v)).toBe('Next day off: Winter Break, Wed, Dec 23 – Mon, Jan 4');
    expect(v.noSchool.map((e) => displayTitle(e.title))).toEqual([
      'Winter Break', 'Martin Luther King Jr. Day', 'Comp. Day for Evening Conferences (ECE-5th Grade)', "Presidents' Day",
      'March Spring Break', 'April Spring Break',
    ]);
    expect(v.earlyDismissal.map((e) => e.title)).toEqual([
      'Noon Dismissal - Hosting the Bell Debate', 'End of 2nd Quarter - Noon Dismissal', 'Last Day of School - Noon Dismissal',
    ]);
  });

  it('past dates drop out: on Jan 5 the next day off is MLK Day; still inside a break, the break itself is next', () => {
    expect(nextDayOffLine(schoolCalendarView(data, '2027-01-05'))).toBe('Next day off: Martin Luther King Jr. Day, Mon, Jan 18');
    expect(nextDayOffLine(schoolCalendarView(data, '2026-12-28'))).toBe('Next day off: Winter Break, Wed, Dec 23 – Mon, Jan 4');
    expect(nextDayOffLine(schoolCalendarView(data, '2027-06-01'))).toBeNull();
  });

  it('SDSU: Thanksgiving recess (Nov 25-29) is past on Dec 5; finals, spring term start and breaks remain', () => {
    const u = schoolCalendarView(data, '2026-12-05').university;
    expect(u.find((d) => d.text === 'Thanksgiving recess')).toBeUndefined();
    expect(u.slice(0, 3).map((d) => [d.text, dayRange(d.start, d.end)])).toEqual([
      ['No classes; final exam preparation', 'Wed, Dec 9'],
      ['Final exams', 'Thu, Dec 10 – Wed, Dec 16'],
      ['Start date/instruction begins', 'Mon, Jan 11'],
    ]);
  });

  it('times only for timed rows: 39356496 conferences 4–7:30 p.m.', () => {
    const conf = data.district.events.find((e) => e.id === 39356496)!;
    expect(timeRange(conf)).toBe('4–7:30 p.m.');
    expect(timeRange(data.district.events.find((e) => e.id === 39356468)!)).toBeNull();
  });

  it('the page: built only with a snapshot, owner title, status line under the H1, no empty sections, no template comments', () => {
    const page = readFileSync(fileURLToPath(new URL('../pages/[schoolcal].astro', import.meta.url)), 'utf8');
    expect(page).toMatch(/townHasSchoolCalendar\(siteConfig\.townId\) \? \[\{ params: \{ schoolcal: 'school-calendar' \} \}\] : \[\]/);
    expect(page).toContain('School District calendar ${schoolYear}: breaks and no-school days');
    expect(page).toMatch(/<h1>When is there no school in \{siteConfig\.cityName\}\?<\/h1>\s*\{statusLine && <h2 class="sc-status"/);
    for (const k of ['noSchool', 'earlyDismissal', 'otherDates', 'university']) expect(page).toContain(`{view.${k}.length > 0 && (`);
    const template = page.split('---')[2];
    expect(template).not.toMatch(/\{\/\*|<!--/);
  });
});
