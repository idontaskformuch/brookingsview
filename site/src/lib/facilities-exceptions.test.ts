/** QA data.facilities-read-exceptions (owner 24 Dec 2026): /facilities/ said nothing on 31 Dec although the branches' 3 PM closing was stored.
 *  Real rows, read live 25 Dec 2026: Harold Washington Library Center (places 364) and Albany Park Branch (places 333), Chicago. */
import { describe, expect, it } from 'vitest';
import { closedToday, rowState } from './client/facilities-week';
import { exceptionsJson, statusRowsJson, weekMatrixRows, type DayException } from './facilities-week';
import { holidayGuardDates } from './public-holidays';
import type { PlaceHoursRow } from './db';

const TZ = 'America/Chicago';
const week = (w: [string, string][]): PlaceHoursRow[] => w.map(([opens, closes], day_of_week) => ({ day_of_week, opens, closes, valid_from: null, valid_to: null }));
const HAROLD = week([['13:00:00', '17:00:00'], ...Array(4).fill(['09:00:00', '20:00:00']), ['09:00:00', '17:00:00'], ['09:00:00', '17:00:00']] as [string, string][]);
const EXC: DayException[] = [
  { date: '2026-12-24', opens: '09:00:00', closes: '15:00:00' }, { date: '2026-12-25', opens: null, closes: null },
  { date: '2026-12-31', opens: '09:00:00', closes: '15:00:00' }, { date: '2027-01-01', opens: null, closes: null },
];
const GUARD = holidayGuardDates('chicago_il', 'us', undefined, '2026-12-25');
/** Chicago is UTC-6 in December. */
const chicago = (iso: string) => new Date(`${iso}:00-06:00`);
const state = (at: string, exc: DayException[]) => rowState(HAROLD, chicago(at), TZ, null, GUARD, exc);

describe('the row status on 31 Dec 2026', () => {
  it('open at 14:59, closed at 15:01, with no opening claimed for New Year\'s Day', () => {
    expect(state('2026-12-31T14:59', EXC)).toEqual({ state: 'open', text: 'Open now' });
    const after = state('2026-12-31T15:01', EXC);
    expect(after?.state).toBe('closed');
    expect(after?.text).not.toMatch(/Fri/);
  });
  it('without a stored exception nothing is said that day (the guard stays)', () => {
    expect(state('2026-12-31T14:59', [])).toBeNull();
  });
  it('1 Jan: closed', () => {
    expect(state('2027-01-01T12:00', EXC)?.state).toBe('closed');
  });
});

describe('"closed today" in the group line', () => {
  it('a dated exception decides; a guarded day without one says nothing; other days use the weekly hours', () => {
    expect(closedToday('2027-01-01', '5', '', true, EXC)).toBe(true);
    expect(closedToday('2026-12-31', '4', '4', true, EXC)).toBe(false);
    expect(closedToday('2026-12-31', '4', '4', true, [])).toBe(false);
    expect(closedToday('2026-12-29', '2', '2', false, EXC)).toBe(true);
  });
});

describe('the build side', () => {
  it('sends the exceptions the status can speak of', () => {
    expect(JSON.parse(exceptionsJson(EXC, '2026-12-25')).map((e: DayException) => e.date)).toEqual(['2026-12-24', '2026-12-25', '2026-12-31', '2027-01-01']);
    expect(exceptionsJson(EXC, '2027-01-03')).toBe('[]');
  });
  it('places with the same week but different exceptions never share a row', () => {
    const p = (slug: string, exceptions: string) => ({ slug, name: slug, rows: HAROLD, statusJson: statusRowsJson(HAROLD), exceptionsJson: exceptions, note: null });
    const all = JSON.stringify(EXC);
    expect(weekMatrixRows([p('a', all), p('b', all), p('c', all), p('d', '[]')]).map((r) => r.count)).toEqual([3, 1]);
  });
});
