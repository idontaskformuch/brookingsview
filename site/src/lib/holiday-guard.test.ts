/** Holiday badge safeguard (owner 13 Dec 2026, lib/holiday-guard.ts). Real rows, read from the live DB on 13 Dec 2026 (read-only):
 *  - place_hours of paul-derda-recreation-center (places.id 147, Broomfield): Sun 08:00-18:00, Mon-Thu 05:00-22:00, Fri 05:00-18:30,
 *    Sat 07:00-20:00, no exception rows. Before the guard its page said "Open now" on Fri 25 Dec 2026, while broomfield.org/1452 and
 *    /christmas/ said closed.
 *  - place_hours_exceptions id 11 (broomfield-fish, 2026-12-25, closed, "Christmas Day", https://www.broomfieldfish.org/): a verified
 *    row still speaks for its day.
 *  - places.hours_structured of city-hall (brookings_sd): Mon-Thu 08:00-17:00, Fri 08:00-12:00, weekend null.
 *  Holiday dates: OPM's list (config/holiday-pages/us/federal-holidays.json), as /holidays/ shows them. */
import { describe, expect, it } from 'vitest';
import { computePlaceOpenStatus, hoursOnDate } from './place-hours';
import { computeOpenStatus } from './facility-hours';
import { guardDatesFrom } from './holiday-guard';
import { holidayGuardDates, realHolidayDate } from './public-holidays';
import { rowState } from './client/facilities-week';
import type { PlaceHoursException, PlaceHoursRow } from './db';
import type { StoredHours } from './hours-spec';

const TZ = 'America/Denver';
const PAUL_DERDA: PlaceHoursRow[] = [
  [0, '08:00:00', '18:00:00'], [1, '05:00:00', '22:00:00'], [2, '05:00:00', '22:00:00'], [3, '05:00:00', '22:00:00'],
  [4, '05:00:00', '22:00:00'], [5, '05:00:00', '18:30:00'], [6, '07:00:00', '20:00:00'],
].map(([d, opens, closes]) => ({ day_of_week: d as number, opens: opens as string, closes: closes as string, valid_from: null, valid_to: null }));
const FISH_DEC25: PlaceHoursException = {
  date: '2026-12-25', opens: null, closes: null, reason: 'Christmas Day', source_url: 'https://www.broomfieldfish.org/', last_verified_at: '2026-12-08T19:49:49Z',
};
const BROOKINGS_CITY_HALL: StoredHours = {
  sunday: null, monday: ['08:00', '17:00'], tuesday: ['08:00', '17:00'], wednesday: ['08:00', '17:00'], thursday: ['08:00', '17:00'],
  friday: ['08:00', '12:00'], saturday: null,
};
/** Denver is UTC-7 in December (MST). */
const denver = (month: number, day: number, hour: number, minute = 0, year = 2026) => new Date(Date.UTC(year, month - 1, day, hour + 7, minute));
const GUARD = holidayGuardDates('broomfield_co', 'us', undefined, '2026-12-13');

describe('holidayGuardDates: the /holidays/ list plus the day before each', () => {
  it('covers Christmas Eve and Day, New Year\'s Eve and Day for Broomfield (OPM)', () => {
    for (const d of ['2026-12-24', '2026-12-25', '2026-12-31', '2027-01-01']) expect(GUARD).toContain(d);
    expect(GUARD).not.toContain('2026-12-23');
    expect(GUARD).not.toContain('2026-12-26');
  });
  it('Glasgow reads GOV.UK Scotland: the substitute days Dec 28 and Jan 4 and the day before each are guarded', () => {
    const glasgow = holidayGuardDates('glasgow', 'gb', 'scotland', '2026-12-13');
    for (const d of ['2026-12-24', '2026-12-25', '2026-12-27', '2026-12-28', '2027-01-03', '2027-01-04']) expect(glasgow).toContain(d);
  });
  it('Glasgow: the real days too, 26 Dec and 2 Jan, when GOV.UK gives the substitute 28 Dec and 4 Jan (owner 25 Dec 2026)', () => {
    const glasgow = holidayGuardDates('glasgow', 'gb', 'scotland', '2026-12-25');
    for (const d of ['2026-12-26', '2027-01-02', '2027-01-01']) expect(glasgow, d).toContain(d);
    expect(glasgow).not.toContain('2026-12-29');
  });
  it('an observed day keeps its own year: OPM 31 Dec 2027 is New Year\'s Day 2028, 3 Jul 2026 is Independence Day', () => {
    expect(realHolidayDate({ date: '2027-12-31', name: 'New Year’s Day' })).toBe('2028-01-01');
    expect(realHolidayDate({ date: '2026-07-03', name: 'Independence Day' })).toBe('2026-07-04');
    expect(realHolidayDate({ date: '2027-03-26', name: 'Good Friday' })).toBe('2027-03-26');
  });
  it('guardDatesFrom adds the day before across a year boundary', () => {
    expect(guardDatesFrom(['2027-01-01'])).toEqual(['2026-12-31', '2027-01-01']);
  });
});

describe('computePlaceOpenStatus with the guard: Paul Derda, Christmas 2026', () => {
  it('REGRESSION: on Dec 25 at noon there is no badge (was "Open now — closes 6:30 PM")', () => {
    expect(computePlaceOpenStatus(PAUL_DERDA, [], denver(12, 25, 12), TZ)).toEqual({ known: true, isOpen: true, closesAt: '6:30 PM' });
    expect(computePlaceOpenStatus(PAUL_DERDA, [], denver(12, 25, 12), TZ, false, null, GUARD)).toEqual({ known: false });
  });
  it('the day before (Dec 24) has no badge either', () => {
    expect(computePlaceOpenStatus(PAUL_DERDA, [], denver(12, 24, 12), TZ, false, null, GUARD)).toEqual({ known: false });
  });
  it('Dec 23 after closing: closed, with no next opening claimed on the guarded day', () => {
    expect(computePlaceOpenStatus(PAUL_DERDA, [], denver(12, 23, 22, 30), TZ, false, null, GUARD))
      .toEqual({ known: true, isOpen: false, opensAt: null, opensLabel: null });
  });
  it('an ordinary day is unchanged (Dec 28)', () => {
    expect(computePlaceOpenStatus(PAUL_DERDA, [], denver(12, 28, 12), TZ, false, null, GUARD)).toEqual({ known: true, isOpen: true, closesAt: '10:00 PM' });
  });
  it('a verified exception row still speaks for its day (FISH, Dec 25: closed)', () => {
    const s = computePlaceOpenStatus(PAUL_DERDA, [FISH_DEC25], denver(12, 25, 12), TZ, false, null, GUARD);
    expect(s.known && !s.isOpen).toBe(true);
  });
  it('hoursOnDate (/today/) says nothing on Dec 24 without an exception, "closed" with one', () => {
    expect(hoursOnDate('2026-12-24', 4, PAUL_DERDA, [])).toEqual([{ opens: '05:00:00', closes: '22:00:00' }]);
    expect(hoursOnDate('2026-12-24', 4, PAUL_DERDA, [], GUARD)).toBeNull();
    expect(hoursOnDate('2026-12-25', 5, PAUL_DERDA, [FISH_DEC25], GUARD)).toBe('closed');
  });
  it('/facilities/ matrix row: no pill on Dec 25', () => {
    expect(rowState(PAUL_DERDA, denver(12, 25, 12), TZ, null, GUARD)).toBeNull();
  });
});

describe('computeOpenStatus (hours_structured, City Hall line) with the guard', () => {
  const guard = holidayGuardDates('brookings_sd', 'us', undefined, '2026-12-13');
  it('Thu Dec 24 at 10:00: no line (was "open")', () => {
    expect(computeOpenStatus(BROOKINGS_CITY_HALL, denver(12, 24, 10), 'America/Denver').known).toBe(true);
    expect(computeOpenStatus(BROOKINGS_CITY_HALL, denver(12, 24, 10), 'America/Denver', false, guard)).toEqual({ known: false });
  });
  it('Wed Dec 23 after closing: no line, because the next opening would be on a guarded day', () => {
    expect(computeOpenStatus(BROOKINGS_CITY_HALL, denver(12, 23, 18), 'America/Denver', false, guard)).toEqual({ known: false });
  });
  it('Mon Dec 28 at 10:00 is unchanged', () => {
    expect(computeOpenStatus(BROOKINGS_CITY_HALL, denver(12, 28, 10), 'America/Denver', false, guard)).toMatchObject({ known: true, isOpen: true });
  });
});
