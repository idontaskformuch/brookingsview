/** Exception dates reach the browser as "YYYY-MM-DD" (found 13 Dec 2026, owner's pinned-build check of the holiday rows). The Neon driver
 *  hands a DATE over as a Date at the build machine's local midnight; the facility page JSON-serializes its badge payload, so in a build
 *  east of UTC the real row place_hours_exceptions id 15 (paul-derda-recreation-center, 2026-12-26, 08:00-20:00, "Holiday hours",
 *  broomfield.org/1452) arrived as "2026-12-25T23:00:00.000Z" and the badge said "Open now — closes 8:00 PM today" on Christmas Day,
 *  when id 14 says closed. lib/db.ts now selects date::text (and valid_from/valid_to::text). */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { computePlaceOpenStatus } from './place-hours';
import { holidayGuardDates } from './public-holidays';
import type { PlaceHoursException, PlaceHoursRow } from './db';

const TZ = 'America/Denver';
// Real weekly rows of paul-derda-recreation-center (places.id 147), read 13 Dec 2026.
const PAUL_DERDA: PlaceHoursRow[] = [
  [0, '08:00:00', '18:00:00'], [1, '05:00:00', '22:00:00'], [2, '05:00:00', '22:00:00'], [3, '05:00:00', '22:00:00'],
  [4, '05:00:00', '22:00:00'], [5, '05:00:00', '18:30:00'], [6, '07:00:00', '20:00:00'],
].map(([d, opens, closes]) => ({ day_of_week: d as number, opens: opens as string, closes: closes as string, valid_from: null, valid_to: null }));
const ROW_15 = { opens: '08:00:00', closes: '20:00:00', reason: 'Holiday hours', source_url: 'https://www.broomfield.org/1452/Recreation-Facilities-Hours', last_verified_at: '2026-12-11T15:57:30+00:00' };
const GUARD = holidayGuardDates('broomfield_co', 'us', undefined, '2026-12-13');
const CHRISTMAS_NOON = new Date('2026-12-25T19:00:00Z');

describe('exception dates in the badge payload', () => {
  it('what a CET build sent before the fix: the Dec 26 row read as Dec 25 and the badge said open on Christmas', () => {
    // JSON of the driver's Date for 2026-12-26 at Stockholm midnight, exactly as it stood in the built page.
    const shifted = { ...ROW_15, date: '2026-12-25T23:00:00.000Z' } as PlaceHoursException;
    expect(computePlaceOpenStatus(PAUL_DERDA, [shifted], CHRISTMAS_NOON, TZ, false, null, GUARD)).toMatchObject({ known: true, isOpen: true });
  });
  it('with "YYYY-MM-DD" the Dec 26 row stays on Dec 26: no badge on Christmas from it', () => {
    const plain = { ...ROW_15, date: '2026-12-26' } as PlaceHoursException;
    expect(computePlaceOpenStatus(PAUL_DERDA, [plain], CHRISTMAS_NOON, TZ, false, null, GUARD)).toEqual({ known: false });
  });
  it('REGRESSION: lib/db.ts reads exception dates and season bounds as text, never as a driver Date', () => {
    const src = readFileSync(new URL('./db.ts', import.meta.url), 'utf8');
    const exceptions = src.slice(src.indexOf('const exceptionsByPlace'), src.indexOf('const exceptionsByPlace') + 600);
    expect(exceptions).toMatch(/SELECT place_id, date::text,/);
    const weekly = src.match(/SELECT ph\.place_id, ph\.day_of_week, ph\.opens, ph\.closes, ph\.valid_from[^\n]*/g) ?? [];
    expect(weekly.length).toBe(2);
    for (const line of weekly) expect(line).toContain('ph.valid_from::text, ph.valid_to::text');
  });
});
