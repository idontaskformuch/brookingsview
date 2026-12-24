/** lib/public-holidays.ts against the real data files: OPM's federal schedule (config/holiday-pages/us/federal-holidays.json,
 *  read 2026-12-10), GOV.UK Scotland (gb/bank-holidays-scotland.json), the towns' holiday pages (registry.ts) and school files. */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import {
  DATASETS, easterSunday, holidayPageChanges, localHolidaysFor, localRuleDate, nextPublicHoliday, publicHolidayRows, publicHolidaysMeta, rangeLabel, rowDate, schoolBreaks,
  schoolDistrictsFor, yearsInOrder, yearsShown,
} from './public-holidays';
import { holidayPagesForTown } from '../config/holiday-pages/registry';
import { publicHolidayProfile } from './country-profile';
import { schoolHolidaysFor } from './school-holidays';
import { schoolCalendarFor } from './school-calendar';
import { collectionHolidayMovingPickup } from './trash-schedule';

const TODAY = '2026-12-10';
const YEARS = yearsShown(TODAY);
const day = (iso: string) => Date.parse(`${iso}T00:00:00Z`);
const rowsFor = (townId: string, dataset: string) => publicHolidayRows(DATASETS[dataset], YEARS, TODAY, townId, holidayPagesForTown(townId));

describe('datasets and years', () => {
  it('covers this year and next', () => {
    expect(YEARS).toEqual([2026, 2027]);
  });
  it('US towns get OPM, Glasgow gets GOV.UK Scotland, from the country profile', () => {
    expect(publicHolidayProfile('us')?.dataset).toBe('us-federal');
    expect(publicHolidayProfile('gb', 'scotland')?.dataset).toBe('gb-scotland');
    expect(publicHolidayProfile('gb', 'england')).toBeNull();
  });
  it('federal rows are the observed days OPM lists', () => {
    const us = rowsFor('moreno_valley_ca', 'us-federal');
    expect(us.filter((r) => r.date.startsWith('2026-'))).toHaveLength(11);
    expect(us.find((r) => r.date === '2026-07-03')).toMatchObject({ name: 'Independence Day', note: 'Observed day (the holiday falls on a weekend)' });
    // New Year's Day 2028 (a Saturday) is observed Friday December 31, 2027: a 2027 row.
    expect(us.find((r) => r.date === '2027-12-31')?.name).toBe('New Year’s Day');
  });
  it('Scotland rows carry GOV.UK substitute days', () => {
    const gb = rowsFor('glasgow', 'gb-scotland');
    expect(gb.find((r) => r.date === '2026-12-28')).toMatchObject({ name: 'Boxing Day', note: 'Substitute day' });
    expect(gb.find((r) => r.date === '2027-01-04')).toMatchObject({ name: '2nd January', note: 'Substitute day' });
    expect(gb.some((r) => r.name === 'St Andrew’s Day' && r.date === '2027-11-30')).toBe(true);
  });
  it('past rows are marked, the next one is the first on or after today', () => {
    const gb = rowsFor('glasgow', 'gb-scotland');
    expect(gb.find((r) => r.date === '2026-11-30')?.past).toBe(true);
    expect(nextPublicHoliday(gb, TODAY)).toMatchObject({ date: '2026-12-25', name: 'Christmas Day' });
    expect(nextPublicHoliday(gb, '2026-12-25')?.date).toBe('2026-12-25');
  });
});

describe('what changes', () => {
  it('Brookings Christmas Day: the Christmas page closures for that day, and the trash rule (a Friday holiday)', () => {
    const r = rowsFor('brookings_sd', 'us-federal').find((x) => x.date === '2026-12-25')!;
    expect(r.changes).toEqual([
      { label: 'Christmas page', href: '/christmas/', line: 'Closed: City offices, Landfill and McCrory Gardens.' },
      { label: 'Trash pickup moves', href: '/trash-recycling/#holidays', line: null },
    ]);
  });
  it('a Wednesday holiday moves no Brookings pickup (Veterans Day 2026)', () => {
    expect(collectionHolidayMovingPickup(day('2026-11-11'))).toBeNull();
    const r = rowsFor('brookings_sd', 'us-federal').find((x) => x.date === '2026-11-11')!;
    expect(r.changes.some((c) => c.label === 'Trash pickup moves')).toBe(false);
  });
  it('an observed federal day finds the city holiday in the same pickup week (Juneteenth: Fri June 18, 2027 / Sat June 19)', () => {
    expect(collectionHolidayMovingPickup(day('2027-06-18'))?.name).toBe('Juneteenth');
    expect(collectionHolidayMovingPickup(day('2027-07-05'))?.name).toBe('Independence Day'); // Sunday July 4 -> Monday
  });
  it('a later season shows the page with its "Closed in <year>" line only on the holiday or the day next to it', () => {
    const entries = holidayPagesForTown('brookings_sd');
    // Christmas 2027 is a Saturday: OPM observes Friday Dec 24.
    expect(holidayPageChanges(entries, '2027-12-24')).toEqual([
      { label: 'Christmas page', href: '/christmas/', line: 'Closed in 2026: City offices, Landfill and McCrory Gardens.' },
    ]);
    // New Year's Day observed Dec 31, 2027 sits in the 2027 window but is not Christmas: link only.
    expect(holidayPageChanges(entries, '2027-12-31')).toEqual([{ label: 'Christmas page', href: '/christmas/', line: null }]);
  });
  it('a day inside a window but before the holiday has no page link (Glasgow St Andrew’s Day 2026, Christmas window open)', () => {
    expect(rowsFor('glasgow', 'gb-scotland').find((x) => x.date === '2026-11-30')).toMatchObject({ name: 'St Andrew’s Day', changes: [] });
    expect(rowsFor('glasgow', 'gb-scotland').find((x) => x.date === '2027-01-04')?.changes.map((c) => c.href)).toEqual(['/christmas/']);
  });
  it('a town with no rule and no page that day has nothing (Moreno Valley, Labor Day 2027)', () => {
    expect(rowsFor('moreno_valley_ca', 'us-federal').find((x) => x.date === '2027-09-06')?.changes).toEqual([]);
  });
  it('every holiday page of every town is linked from some row', () => {
    for (const [town, ds] of [['brookings_sd', 'us-federal'], ['moreno_valley_ca', 'us-federal'], ['broomfield_co', 'us-federal'], ['glasgow', 'gb-scotland']] as const) {
      const hrefs = new Set(rowsFor(town, ds).flatMap((r) => r.changes.map((c) => c.href)));
      for (const e of holidayPagesForTown(town)) expect(hrefs.has(`/${e.def.slug}/`), `${town} ${e.def.slug}`).toBe(true);
    }
  });
});

describe('school breaks', () => {
  const lastIso = `${YEARS[1]}-12-31`;
  it('Glasgow: the council term dates, holidays only', () => {
    const [s] = schoolBreaks({ holidays: schoolHolidaysFor('glasgow'), calendar: null, districts: null }, TODAY, lastIso, { holidays: '/school-holidays/', calendar: null });
    expect(s.authority).toBe('Glasgow City Council');
    expect(s.rows[0]).toEqual({ name: 'Christmas holidays', start: '2026-12-21', end: '2027-01-04' });
    expect(s.rows.some((r) => r.name === 'September weekend holiday' && r.start === '2026-09-25')).toBe(false); // over
  });
  it('Brookings: whole-district "No School - " days, not some-grades ones', () => {
    const [s] = schoolBreaks({ holidays: null, calendar: schoolCalendarFor('brookings_sd'), districts: null }, TODAY, lastIso, { holidays: null, calendar: '/school-calendar/' });
    expect(s.rows[0]).toEqual({ name: 'Winter Break', start: '2026-12-23', end: '2027-01-04' });
    expect(s.rows.some((r) => r.name.includes('Comp. Day'))).toBe(false);
  });
  it('Broomfield: each district\'s breaks', () => {
    const out = schoolBreaks({ holidays: null, calendar: null, districts: schoolDistrictsFor('broomfield_co') }, TODAY, lastIso, { holidays: null, calendar: null });
    expect(out[0].rows[0]).toEqual({ name: 'Winter break', start: '2026-12-21', end: '2027-01-01' });
  });
  it('Moreno Valley has no school file: no section', () => {
    expect(schoolBreaks({ holidays: schoolHolidaysFor('moreno_valley_ca'), calendar: schoolCalendarFor('moreno_valley_ca'), districts: schoolDistrictsFor('moreno_valley_ca') }, TODAY, lastIso, { holidays: null, calendar: null })).toEqual([]);
  });
});

describe('formatting and meta', () => {
  it('row dates and ranges per locale', () => {
    expect(rowDate('2026-12-25', 'en-US')).toBe('Fri, Dec 25');
    expect(rowDate('2026-12-25', 'en-GB')).toBe('Fri 25 Dec');
    expect(rangeLabel('2026-12-21', '2027-01-04', 'en-GB')).toBe('21 Dec – 4 Jan 2027');
    expect(rangeLabel('2027-01-18', '2027-01-18', 'en-US')).toBe('Jan 18, 2027');
  });
  it('title and H1 from the country profile, years rolling', () => {
    const gb = rowsFor('glasgow', 'gb-scotland');
    const m = publicHolidaysMeta(publicHolidayProfile('gb', 'scotland')!, 'Glasgow', YEARS, nextPublicHoliday(gb, TODAY), 'en-GB');
    expect(m.title).toBe('Glasgow public holidays 2026 & 2027: bank holidays and closures');
    expect(m.h1).toBe('Glasgow public holidays 2026 & 2027');
    expect(m.description).toBe('Scottish bank holidays 2026 and 2027, with what closes or changes in Glasgow. Next: Christmas Day, Friday 25 Dec 2026.');
    const us = publicHolidaysMeta(publicHolidayProfile('us')!, 'Broomfield', yearsShown('2027-01-02'), null, 'en-US');
    expect(us.title).toBe('Broomfield public holidays & closures 2027 and 2028');
  });
  it('the page has no town or country branch and keeps holiday pages indexable', () => {
    const page = readFileSync(new URL('../pages/[holidays].astro', import.meta.url), 'utf8');
    expect(page).not.toMatch(/\b(townId|country)\s*(===|!==)/);
    expect(page).not.toMatch(/noindex\s*=/);
  });
});

describe('Glasgow local holidays (configs/glasgow.json rules, owner 2026-12-10)', () => {
  const local = localHolidaysFor('glasgow')!;
  const rows = publicHolidayRows(DATASETS['gb-scotland'], YEARS, TODAY, 'glasgow', holidayPagesForTown('glasgow'), { local });
  const rule = (name: string) => local.rules.find((r) => r.name === name)!;
  it('rules live in the town config, credited to the council page; other towns have none', () => {
    expect(local.source.url).toBe('https://glasgow.gov.uk/article/20989/Public-Holidays');
    expect(localHolidaysFor('brookings_sd')).toBeNull();
    expect(localHolidaysFor('moreno_valley_ca')).toBeNull();
  });
  it('Easter Monday from Easter: 29 March 2027, as the Glasgow school term file lists it ("Monday, 29 March 2027 (Easter Monday)")', () => {
    expect(new Date(easterSunday(2027)).toISOString().slice(0, 10)).toBe('2027-03-28');
    expect(rows.find((r) => r.date === '2027-03-29')).toMatchObject({ name: 'Easter Monday', local: 'Glasgow local holiday' });
    expect(rows.find((r) => r.date === '2026-04-06')?.name).toBe('Easter Monday');
  });
  it('September weekend = last Monday in September: 28 Sep 2026 and 27 Sep 2027, as the school term file lists them', () => {
    expect(localRuleDate(rule('Autumn holiday (September weekend)'), 2026)).toBe('2026-09-28');
    expect(localRuleDate(rule('Autumn holiday (September weekend)'), 2027)).toBe('2027-09-27');
    // The Friday before (school file "Friday, 25 September ... 2026") is school-only: not a row here.
    expect(rows.some((r) => r.date === '2026-09-25')).toBe(false);
  });
  it('Glasgow Fair = Saturday before the 3rd Monday in July', () => {
    expect(localRuleDate(rule('Glasgow Fair'), 2026)).toBe('2026-07-18');
    expect(localRuleDate(rule('Glasgow Fair'), 2027)).toBe('2027-07-17');
  });
  it('Chicago: Lincoln’s Birthday 12 Feb and Pulaski Day 1 Mar 2027, the days the library’s closure records name; 2027 first (owner 24 Dec 2026)', () => {
    const chicago = localHolidaysFor('chicago_il')!;
    const ds = DATASETS['us-federal'];
    const own = publicHolidayRows(ds, [2026, 2027], '2026-12-24', 'chicago_il', [], { local: chicago }).filter((r) => r.local);
    expect(own.map((r) => [r.date, r.name, r.local])).toEqual([
      ['2026-02-12', 'Lincoln’s Birthday', 'City of Chicago holiday'], ['2026-03-02', 'Pulaski Day', 'City of Chicago holiday'],
      ['2027-02-12', 'Lincoln’s Birthday', 'City of Chicago holiday'], ['2027-03-01', 'Pulaski Day', 'City of Chicago holiday'],
    ]);
    expect(yearsInOrder([2026, 2027], '2026-12-24', chicago, ds)).toEqual([2027, 2026]);
  });
  it('Fair Monday, 19 July 2027, is its own row and is marked as not on the council’s list', () => {
    expect(rows.find((r) => r.date === '2027-07-17')).toMatchObject({ name: 'Glasgow Fair', local: 'Glasgow local holiday' });
    const fair = rows.find((r) => r.date === '2027-07-19')!;
    expect(fair.name).toBe('Fair Monday');
    expect(fair.local).toBe('Not on the council’s list, which has the Saturday before');
  });
  it('2027 is shown before 2026 from 1 October 2026, and only when GOV.UK has next year’s dates', () => {
    const ds = DATASETS['gb-scotland'];
    expect(yearsInOrder([2026, 2027], '2026-09-30', local, ds)).toEqual([2026, 2027]);
    expect(yearsInOrder([2026, 2027], '2026-12-23', local, ds)).toEqual([2027, 2026]);
    expect(yearsInOrder([2027, 2028], '2027-01-01', local, ds)).toEqual([2027, 2028]);
    expect(yearsInOrder([2026, 2027], '2026-12-23', local, { ...ds, rows: ds.rows.filter((r) => r.date < '2027') })).toEqual([2026, 2027]);
    expect(yearsInOrder([2026, 2027], '2026-12-23', null, DATASETS['us-federal'])).toEqual([2026, 2027]);
    expect(local.title!.replace('{city}', 'Glasgow').replace('{y}', '2027')).toBe('Glasgow public holidays 2027: Fair Monday, September weekend');
  });
  it('spring holiday on GOV.UK’s "Spring bank holiday" (2026-05-25, 2027-05-31): one row, marked as both', () => {
    for (const date of ['2026-05-25', '2027-05-31']) {
      const same = rows.filter((r) => r.date === date);
      expect(same).toHaveLength(1);
      expect(same[0]).toMatchObject({ name: 'Spring bank holiday', local: 'Also a Glasgow local holiday (Spring holiday)' });
    }
  });
  it('rows stay in date order; Christmas, Boxing Day, New Year and 2 January only as GOV.UK lists them (no own in-lieu days)', () => {
    expect(rows.map((r) => r.date)).toEqual([...rows.map((r) => r.date)].sort());
    const gov = DATASETS['gb-scotland'].rows.filter((r) => /Christmas|Boxing|New Year|2nd January/.test(r.name) && r.date >= '2026' && r.date < '2028');
    expect(rows.filter((r) => /Christmas|Boxing|New Year|2nd January/.test(r.name)).map((r) => r.date)).toEqual(gov.map((r) => r.date));
    expect(rows.every((r) => r.official === null)).toBe(true);
  });
});

describe('US common names (country profile commonNames, owner 2026-12-10)', () => {
  const profile = publicHolidayProfile('us')!;
  const rows = publicHolidayRows(DATASETS['us-federal'], YEARS, TODAY, 'broomfield_co', holidayPagesForTown('broomfield_co'), { commonNames: profile.commonNames });
  it('common name first, OPM name kept as official', () => {
    expect(rows.find((r) => r.date === '2027-01-18')).toMatchObject({ name: 'Martin Luther King Jr. Day', official: 'Birthday of Martin Luther King, Jr.' });
    expect(rows.find((r) => r.date === '2027-02-15')).toMatchObject({ name: 'Presidents’ Day', official: 'Washington’s Birthday' });
  });
  it('a name with no common form has no official line', () => {
    expect(rows.find((r) => r.date === '2026-12-25')).toMatchObject({ name: 'Christmas Day', official: null, local: null });
  });
});
