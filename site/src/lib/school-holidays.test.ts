import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { currentYears, nextHoliday, nextHolidayLine, schoolHolidaysFor, titleYear, townHasSchoolHolidays, ukRange, type SchoolHolidaysData } from './school-holidays';
import { enabledSections } from './nav-sections';
import { ALL_CONFIGS } from './site-config';

// No Glasgow dates exist yet (the owner pastes them; the council's site challenges our requests). The kantfall rows below are REAL rows
// from the Brookings snapshot (config/school-calendar/brookings_sd.json, read 2026-12-05) in this file's shape; the changed fields are
// marked: kind/name (from "No School - Winter Break" 39356468 and "No School - Martin Luther King Jr. Day" 39356474), townId/authority.
const fromBrookings: SchoolHolidaysData = {
  townId: 'glasgow', // changed field
  authority: 'Glasgow City Council', // changed field
  source: { name: 'Glasgow City Council: School Term Dates', url: 'https://www.glasgow.gov.uk/article/4276/School-Term-Dates' },
  permission: 'sources/glasgow-city-council-2026-12-07.json',
  checkedOn: '2026-12-05',
  years: [{ schoolYear: '2026/27', entries: [
    { kind: 'holiday', name: 'Winter Break', start: '2026-12-23', end: '2027-01-04' }, // 39356468, kind/name changed
    { kind: 'holiday', name: 'Martin Luther King Jr. Day', start: '2027-01-18', end: '2027-01-18' }, // 39356474, kind/name changed
  ] }],
};

describe('/school-holidays/ (owner 2026-12-08)', () => {
  it('today: the Glasgow file has no dates, so no page, no nav entry (the owner pastes them)', () => {
    const raw = JSON.parse(readFileSync(fileURLToPath(new URL('../config/school-holidays/glasgow.json', import.meta.url)), 'utf8'));
    expect(raw.years).toEqual([]);
    expect(raw.source.url).toBe('https://www.glasgow.gov.uk/article/4276/School-Term-Dates');
    expect(raw.permission).toBe('sources/glasgow-city-council-2026-12-07.json');
    expect(schoolHolidaysFor('glasgow')).toBeNull();
    expect(townHasSchoolHolidays('glasgow')).toBe(false);
    const glasgow = ALL_CONFIGS.find((c) => c.townId === 'glasgow')!;
    expect(enabledSections(glasgow).some((s) => s.id === 'schoolholidays')).toBe(false);
  });

  it('with dates: the next holiday first, past ones drop out, en-GB ranges', () => {
    expect(schoolHolidaysFor('glasgow', { glasgow: fromBrookings })).not.toBeNull();
    expect(nextHolidayLine(nextHoliday(fromBrookings, '2026-12-08'))).toBe('Next holiday: Winter Break, Wed 23 Dec – Mon 4 Jan');
    expect(nextHolidayLine(nextHoliday(fromBrookings, '2027-01-05'))).toBe('Next holiday: Martin Luther King Jr. Day, Mon 18 Jan');
    expect(nextHoliday(fromBrookings, '2027-01-19')).toBeNull();
    expect(currentYears(fromBrookings, '2027-01-19')).toEqual([]);
    expect(titleYear(fromBrookings, '2026-12-08')).toBe('2026/27');
    expect(ukRange('2027-01-18', '2027-01-18')).toBe('Mon 18 Jan');
  });

  it('a file with dates but no checkedOn is not published either', () => {
    expect(schoolHolidaysFor('glasgow', { glasgow: { ...fromBrookings, checkedOn: null } })).toBeNull();
  });

  it('the page: a dynamic route built only with dates, owner title, credit link, no template comments', () => {
    const page = readFileSync(fileURLToPath(new URL('../pages/[schoolholidays].astro', import.meta.url)), 'utf8');
    expect(page).toContain("return schoolHolidaysFor(siteConfig.townId) ? [{ params: { schoolholidays: 'school-holidays' } }] : [];");
    expect(page).toContain('school holidays ${year}: term dates');
    expect(page).toContain('<a href={data.source.url} rel="noopener">{data.source.name}</a>');
    expect(page.split('---')[2]).not.toMatch(/\{\/\*|<!--/);
  });
});
