import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  currentYears, nextHoliday, nextHolidayLine, rowNote, schoolHolidaysFor, townHasSchoolHolidays, ukRange, yearsLabel, type SchoolHolidaysData,
} from './school-holidays';
import { enabledSections } from './nav-sections';
import { ALL_CONFIGS } from './site-config';

// The real file: Glasgow City Council's term dates 2026/27 and 2027/28, pasted by the owner 2026-12-08 from glasgow.gov.uk/article/4276.
const read = (f: string) => readFileSync(fileURLToPath(new URL(f, import.meta.url)), 'utf8');
const data = JSON.parse(read('../config/school-holidays/glasgow.json')) as SchoolHolidaysData;
const WEEKDAY = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const MONTH = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

describe('the pasted text is kept verbatim and every structured date is in it (owner 2026-12-08)', () => {
  it('two school years, read 2026-12-08, permission and source as recorded', () => {
    expect(data.years.map((y) => [y.schoolYear, y.read_on])).toEqual([['2026/27', '2026-12-08'], ['2027/28', '2026-12-08']]);
    expect(data.source.url).toBe('https://www.glasgow.gov.uk/article/4276/School-Term-Dates');
    expect(data.permission).toBe('sources/glasgow-city-council-2026-12-07.json');
    expect(data.years[0].source_text.split('\n')[2]).toBe('Tuesday ,11 August 2026 (In-Service Day)'); // the council's own comma, verbatim
  });
  for (const y of data.years) {
    it(`${y.schoolYear}: each row's lines are lines of source_text, and its start and end (weekday, day, month, year) are on one of them`, () => {
      const lines = new Set(y.source_text.split('\n'));
      for (const e of y.entries) {
        for (const l of e.source_lines) expect(lines.has(l), `${e.name}: "${l}"`).toBe(true);
        for (const iso of new Set([e.start, e.end])) {
          const d = new Date(`${iso}T00:00:00Z`);
          const wd = WEEKDAY[d.getUTCDay()], day = d.getUTCDate(), mon = MONTH[d.getUTCMonth()], yr = String(d.getUTCFullYear());
          const hit = e.source_lines.some((l) => new RegExp(`${wd}\\s*,\\s*${day}(?!\\d)`).test(l) && l.includes(mon) && l.includes(yr));
          expect(hit, `${e.name} ${iso} (${wd} ${day} ${mon} ${yr}) not in ${JSON.stringify(e.source_lines)}`).toBe(true);
        }
        if (e.time) expect(e.source_lines.some((l) => l.includes(e.time!.replace(/(am|pm)$/, ' $1'))), `${e.name} ${e.time}`).toBe(true);
        if (e.flag === 'may change') expect(e.source_lines.some((l) => l.includes('may be subject to change'))).toBe(true);
        if (e.flag === 'proposed') expect(e.source_lines.some((l) => l.includes('Proposed'))).toBe(true);
      }
    });
  }
});

describe('/school-holidays/ (owner 2026-12-08)', () => {
  it('the status line on 8 Dec: Christmas holidays, the 2.30pm close and the return', () => {
    expect(nextHolidayLine(data, '2026-12-08')).toBe('Christmas holidays: Mon 21 Dec – Mon 4 Jan. Schools close 2.30pm Fri 18 Dec, return Tue 5 Jan');
  });
  it('next breaks across the year: in-service days count, the elections day says "may change"', () => {
    expect(nextHolidayLine(data, '2027-01-05')).toBe('February mid-term break: Mon 15 Feb – Tue 16 Feb');
    expect(nextHolidayLine(data, '2027-04-01')).toBe('Spring Break: Mon 5 Apr – Fri 16 Apr. Schools close 2.30pm Fri 2 Apr, return Mon 19 Apr');
    expect(nextHolidayLine(data, '2027-05-04')).toBe('In-service day (elections): Thu 6 May (may change)');
    expect(nextHoliday(data, '2028-06-01')).toBeNull();
  });
  it('rows: early closes show their time, the two flags as the council writes them', () => {
    const all = data.years.flatMap((y) => y.entries);
    expect(all.filter((e) => e.kind === 'early_close').map((e) => [e.start, rowNote(e)])).toEqual([
      ['2026-12-18', 'closes 2.30pm'], ['2027-04-02', 'closes 2.30pm'], ['2027-06-25', 'closes 1.00pm'],
      ['2027-12-21', 'closes 2.30pm'], ['2028-03-31', 'closes 2.30pm'], ['2028-06-28', 'closes 1.00pm'],
    ]);
    expect(all.filter((e) => e.flag).map((e) => [e.start, rowNote(e)])).toEqual([['2027-05-06', 'may change'], ['2028-08-14', 'proposed']]);
  });
  it('two sections, 2026/27 first; the title names both years; a finished year drops out', () => {
    expect(currentYears(data, '2026-12-08').map((y) => y.schoolYear)).toEqual(['2026/27', '2027/28']);
    expect(yearsLabel(currentYears(data, '2026-12-08'))).toBe('2026/27 and 2027/28');
    expect(yearsLabel(currentYears(data, '2027-07-01'))).toBe('2027/28');
    expect(ukRange('2026-12-21', '2027-01-04')).toBe('Mon 21 Dec – Mon 4 Jan');
  });
  it('Glasgow has the page and the nav entry; the other towns neither', () => {
    expect(townHasSchoolHolidays('glasgow')).toBe(true);
    for (const c of ALL_CONFIGS) expect(enabledSections(c).some((s) => s.id === 'schoolholidays'), c.townId).toBe(c.townId === 'glasgow');
    expect(schoolHolidaysFor('glasgow', { glasgow: { ...data, checkedOn: null } })).toBeNull();
    expect(schoolHolidaysFor('glasgow', { glasgow: { ...data, years: [] } })).toBeNull();
  });
  it('the page: dynamic route, owner title, description without a day date, credit link; linked from /holidays/ and /christmas/', () => {
    const page = read('../pages/[schoolholidays].astro');
    expect(page).toContain("return schoolHolidaysFor(siteConfig.townId) ? [{ params: { schoolholidays: 'school-holidays' } }] : [];");
    expect(page).toContain('school holidays ${label}: term dates');
    expect(page).toContain("`${next ? `Next: ${next.name}. ` : ''}");
    expect(page).toContain('<a href={data.source.url} rel="noopener">{data.source.name}</a>');
    expect(page.split('---')[2]).not.toMatch(/\{\/\*|<!--/);
    // /holidays/ (search-fixes Phase 1, 2026-12-10): the school-breaks table links here in a town that has the page.
    expect(read('../pages/holidays.astro')).toContain("townHasSchoolHolidays(townId) ? '/school-holidays/' : null");
    expect(read('../config/holiday-pages/gb/christmas-glasgow.ts')).toContain("href: '/school-holidays/'");
  });
});

describe('5a option B (owner 2026-12-09): "Glasgow school closures" as a plain link, no /closures/ for Glasgow', () => {
  it('the link is data: the council\'s closures page, only where the town has school-holiday data', async () => {
    const { schoolClosuresLink } = await import('./school-holidays');
    expect(schoolClosuresLink('glasgow')).toEqual({ label: 'Glasgow school closures', url: 'https://www.glasgow.gov.uk/article/3263/School-Closures' });
    for (const t of ['brookings_sd', 'moreno_valley_ca', 'broomfield_co']) expect(schoolClosuresLink(t)).toBeNull();
  });
  it('on /school-holidays/ right under the status line, and in /today/\'s Right now list for a town without Closure Watch', () => {
    const page = read('../pages/[schoolholidays].astro');
    expect(page).toMatch(/\{statusLine && <h2 class="sh-status"[^\n]*\n\s*\{closures && <p class="sh-closures"><a href=\{closures\.url\} rel="noopener" data-school-closures>\{closures\.label\}<\/a><\/p>\}/);
    const today = read('../components/TodayBlock.astro');
    expect(today).toContain('const schoolClosures = closureStatus === null ? schoolClosuresLink(siteConfig.townId) : null;');
    expect(today).toContain('<a href={schoolClosures.url} rel="noopener" data-school-closures>{schoolClosures.label}</a>');
  });
  it('Glasgow still has no /closures/ (the Worker keeps sending it home)', async () => {
    const { resolveStaticGateRedirect } = await import('../../server/_shared');
    expect(resolveStaticGateRedirect('/closures/', 'glasgow')).toEqual({ to: '/', status: 302 });
  });
});
