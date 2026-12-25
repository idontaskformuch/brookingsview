import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  currentYears, nextHoliday, nextHolidayLine, rowNote, schoolBreaks, schoolHolidaysFor, schoolHolidaysMeta, schoolPageHref, schoolPageSlug, townHasSchoolHolidays, ukRange, yearsLabel, type SchoolHolidaysData,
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
  it('the page: dynamic route, title and description from schoolHolidaysMeta on the build day, credit link; linked from /holidays/ and /christmas/', () => {
    const page = read('../pages/[schoolholidays].astro');
    expect(page).toContain('return d ? [{ params: { schoolholidays: schoolPageSlug(d) } }] : [];');
    expect([schoolPageSlug(data), schoolPageHref('glasgow')]).toEqual(['school-holidays', '/school-holidays/']);
    expect(page).toContain('const today = todayIn(siteConfig.timezone);');
    expect(page).toContain('const { title, description, h1, firstLine } = schoolHolidaysMeta(data, siteConfig.cityName, today);');
    expect(page).toContain('<h1>{h1}</h1>');
    expect(page).toContain('{firstLine && <h2 class="sh-status" data-school-next>{firstLine}</h2>}'); // an h2 like the old status line: content-first (owner 2026-11-11)
    expect(page).toContain('day dates in meta apply YEAR-ROUND');
    expect(page).toContain('exception for THIS page only');
    expect(page).toContain('2026-12-05 rule of no day dates in meta, which still holds everywhere');
    expect(page).toContain('<a href={data.source.url} rel="noopener">{data.source.name}</a>');
    expect(page.split('---')[2]).not.toMatch(/\{\/\*|<!--/);
    // /holidays/ (search-fixes Phase 1, 2026-12-10): the school-breaks table links here in a town that has the page.
    expect(read('../pages/[holidays].astro')).toContain('{ holidays: schoolPageHref(townId), calendar:');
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
    expect(page).toMatch(/\{firstLine && <h2 class="sh-status"[^\n]*\n\s*\{closures && <p class="sh-closures"><a href=\{closures\.url\} rel="noopener" data-school-closures>\{closures\.label\}<\/a><\/p>\}/);
    const today = read('../components/TodayBlock.astro');
    expect(today).toContain('const schoolClosures = closureStatus === null ? schoolClosuresLink(siteConfig.townId) : null;');
    expect(today).toContain('<a href={schoolClosures.url} rel="noopener" data-school-closures>{schoolClosures.label}</a>');
  });
  it('Glasgow still has no /closures/ (the Worker keeps sending it home)', async () => {
    const { resolveStaticGateRedirect } = await import('../../server/_shared');
    expect(resolveStaticGateRedirect('/closures/', 'glasgow')).toEqual({ to: '/', status: 302 });
  });
});

// Owner 2026-12-15 (Search Console: /school-holidays/ 140 impressions at position 8.5, 0 clicks, on "when do schools break up for
// christmas", "last school day before christmas", "when do schools go back after christmas"): title, description, H1 and first line
// all name the next break and roll on by themselves (qa/checks.json build.school-holidays-meta-phase; still an exception to the
// 2026-12-05 rule for this page only). Real rows, 2026/27: "Schools close at 2.30 pm on Friday, 18 December 2026", Christmas holidays
// Mon 21 Dec - Mon 4 Jan, "Schools return on Tuesday, 5 January 2027"; February mid-term break Mon 15 + Tue 16 Feb and the in-service
// Wed 17 Feb 2027; "Schools Close at 1.00 pm on Friday, 25 June 2027" and "Wednesday, 18 August 2027 (Return date for Pupils)".
describe('/school-holidays/ next break in title, description, H1 and first line (owner 2026-12-15)', () => {
  const meta = (day: string) => schoolHolidaysMeta(data, 'Glasgow', day);
  const CHRISTMAS = {
    title: 'Glasgow school holidays: Christmas, break up 18 Dec, back 5 Jan',
    description: 'Last school day Fri 18 Dec 2026 (schools close 2.30pm). First day back Tue 5 Jan 2027. Next: February mid-term break 15–17 Feb, Good Friday 26 Mar.',
    h1: 'Glasgow school holidays 2026–27: Christmas break Fri 18 Dec to Tue 5 Jan',
    firstLine: 'Last school day Fri 18 Dec 2026 (schools close 2.30pm). First day back Tue 5 Jan 2027.',
  };
  it('the GSC day (15 Dec 2026): last school day with the 2.30pm close, first day back, then the next breaks', () => {
    expect(meta('2026-12-15')).toEqual(CHRISTMAS);
  });
  it('the Christmas break stays from well before it up to and including the first day back (5 Jan 2027), then rolls on', () => {
    for (const d of ['2026-10-17', '2026-12-18']) {
      expect(meta(d).title, d).toBe(CHRISTMAS.title);
      expect(meta(d).h1, d).toBe(CHRISTMAS.h1);
    }
    // During the break title and H1 start with the return (owner 23 Dec 2026, Search Console: 1,542 impressions, 0 clicks).
    for (const d of ['2026-12-19', '2026-12-25', '2027-01-04', '2027-01-05']) {
      expect(meta(d), d).toEqual({
        title: 'Glasgow schools go back Tue 5 Jan 2027: school holidays',
        description: 'Schools in Glasgow go back Tue 5 Jan 2027. Next: February mid-term break 15–17 Feb, Good Friday 26 Mar, Easter Monday 29 Mar, Spring Break 5–16 Apr.',
        h1: 'Glasgow schools go back Tue 5 Jan 2027',
        firstLine: 'Christmas break: no school Mon 21 Dec 2026 to Mon 4 Jan 2027.',
      });
    }
    expect(meta('2027-01-06')).toEqual({
      title: 'Glasgow school holidays: February mid-term break 15–17 Feb',
      description: 'February mid-term break: no school Mon 15 Feb to Wed 17 Feb 2027. Next: Good Friday 26 Mar, Easter Monday 29 Mar, Spring Break 5–16 Apr, May Holiday 3 May.',
      h1: 'Glasgow school holidays 2026–27: February mid-term break Mon 15 Feb to Wed 17 Feb',
      firstLine: 'February mid-term break: no school Mon 15 Feb to Wed 17 Feb 2027.',
    });
  });
  it('the in-service day right after a holiday is part of the break (15-16 Feb + 17 Feb)', () => {
    const feb = schoolBreaks(data).find((b) => b.label === 'February mid-term break' && b.schoolYear === '2026/27')!;
    expect([feb.first, feb.last, feb.close, feb.back]).toEqual(['2027-02-15', '2027-02-17', null, null]);
  });
  it("the summer break comes from the last day of term and the next pupils' return, and is listed among the next breaks", () => {
    expect(meta('2027-06-01')).toMatchObject({
      title: 'Glasgow school holidays: Summer, break up 25 Jun, back 18 Aug',
      firstLine: 'Last school day Fri 25 Jun 2027 (schools close 1.00pm). First day back Wed 18 Aug 2027.',
    });
    expect(meta('2027-04-20').description).toContain('Summer break 25 Jun–18 Aug');
  });
  it('2027/28 rolls the same way (Christmas: Tue 21 Dec 2027 close, Wed 5 Jan 2028 return)', () => {
    expect(meta('2027-12-01').title).toBe('Glasgow school holidays: Christmas, break up 21 Dec, back 5 Jan');
  });
  it('break-up/back title (owner 2026-12-15 evening): weekdays when they fit, else without; a break without those rows keeps its days off', () => {
    // Weekday variant over 65: "Glasgow school holidays: Christmas, break up Fri 18 Dec, back Tue 5 Jan" is 70 characters.
    expect('Glasgow school holidays: Christmas, break up Fri 18 Dec, back Tue 5 Jan'.length).toBeGreaterThan(65);
    // Spring Break 2026/27: early close Fri 2 Apr 2027 2.30pm, return Mon 19 Apr 2027 (data rows); with weekdays over 65 characters.
    expect('Glasgow school holidays: Spring, break up Fri 2 Apr, back Mon 19 Apr'.length).toBeGreaterThan(65);
    expect(meta('2027-03-30').title).toBe('Glasgow school holidays: Spring, break up 2 Apr, back 19 Apr');
    expect(meta('2026-10-01').title).toBe('Glasgow school holidays 2026–27: October Week 12 Oct to 16 Oct');
    for (let t = Date.parse('2026-08-01T00:00:00Z'); t <= Date.parse('2028-07-01T00:00:00Z'); t += 86_400_000) {
      const d = new Date(t).toISOString().slice(0, 10);
      const m = meta(d);
      expect(m.title, d).not.toMatch(/ to .*(break up|back)|(break up|back).* to /);
      if (/Christmas|Spring|Summer/.test(m.title)) expect(m.title, d).toMatch(/^Glasgow school holidays: (Christmas|Spring|Summer), break up .+, back .+$/);
      if (/go back/.test(m.title)) expect(m.title, d).toMatch(/^Glasgow schools go back \w{3} \d+ \w{3} \d{4}: school holidays$/);
    }
  }); // loops every day of both school years: ~1.2 s alone, 5.5-6.5 s under the full battery; testTimeout 20 s in vitest.config.ts
  it('every title and description fits (65 / 155) on every day of both school years; no break left = the standing title and plain H1', () => {
    for (let t = Date.parse('2026-08-01T00:00:00Z'); t <= Date.parse('2028-07-01T00:00:00Z'); t += 86_400_000) {
      const d = new Date(t).toISOString().slice(0, 10);
      const m = meta(d);
      expect(m.title.length, `${d} ${m.title}`).toBeLessThanOrEqual(65);
      expect(m.description.length, `${d} ${m.description}`).toBeLessThanOrEqual(155);
    }
    // 2028: the data has no pupils' return after the 28 Jun close, so nothing is invented.
    expect(meta('2028-06-01')).toEqual({
      title: 'Glasgow school holidays 2027/28: term dates',
      description: 'Glasgow school term dates, holidays and early closures for 2027/28, from Glasgow City Council.',
      h1: 'Glasgow school holidays',
      firstLine: null,
    });
  });
  it('every date in title, description, H1 and first line is a row of the data (no calendar arithmetic)', () => {
    const rows = new Set(data.years.flatMap((y) => y.entries.flatMap((e) => [e.start, e.end])));
    for (const b of schoolBreaks(data)) for (const iso of [b.first, b.last, b.close?.start, b.back?.start]) if (iso) expect(rows.has(iso), iso).toBe(true);
  });
  it('the exception is this page only: no other page calls schoolHolidaysMeta', () => {
    expect(read('../pages/[holidays].astro')).not.toContain('schoolHolidaysMeta');
    expect(read('../pages/[holiday].astro')).not.toContain('schoolHolidaysMeta');
  });
});
