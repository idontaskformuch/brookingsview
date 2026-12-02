/** Week matrix for /facilities/ (designrunda c, 2026-12-02). Every row below is a real row, read from the database 2 Dec 2026:
 *  place_hours for brookings_sd public-library (id 1), glasgow gorbals-library (265), broomfield_co broomfield-court-services (177),
 *  brookings_sd briggs-library (106, dated LibCal rows 30 Nov-16 Dec), glasgow kelvingrove-art-gallery-and-museum (257), and
 *  hours_structured for brookings_sd arrowhead-park (92). */
import { describe, expect, it } from 'vitest';
import { weekCells, weekMatrixRows, mergedSlugs, statusRowsJson, MERGE_MIN, type MatrixPlace } from './facilities-week';
import { effectiveHours, rowsFromWeek } from './hours-spec';
import { MAX_CELL } from './holiday-festive';
import { digestText, rowState, townWeekday } from './client/facilities-week';
import type { PlaceHoursRow } from './db';

const r = (day_of_week: number, opens: string | null, closes: string | null, valid_from: string | null = null): PlaceHoursRow =>
  ({ day_of_week, opens, closes, valid_from, valid_to: valid_from });

const PUBLIC_LIBRARY = [r(0, '13:00:00', '17:00:00'), r(1, '09:30:00', '20:00:00'), r(2, '09:30:00', '20:00:00'), r(3, '09:30:00', '20:00:00'),
  r(4, '09:30:00', '20:00:00'), r(5, '09:30:00', '17:30:00'), r(6, '09:30:00', '17:30:00')];
const GORBALS = [r(0, null, null), r(1, '10:00:00', '17:00:00'), r(2, '10:00:00', '20:00:00'), r(3, '10:00:00', '17:00:00'),
  r(4, '10:00:00', '20:00:00'), r(5, '10:00:00', '17:00:00'), r(6, '10:00:00', '17:00:00')];
const COURT = [1, 2, 3, 4, 5].flatMap((d) => [r(d, '07:30:00', '11:30:00'), r(d, '12:30:00', '16:30:00')]);
const BRIGGS = [r(1, '07:45:00', '00:00:00', '2026-11-30'), r(2, '07:45:00', '00:00:00', '2026-12-01'), r(3, '07:45:00', '00:00:00', '2026-12-02'),
  r(4, '07:45:00', '00:00:00', '2026-12-03'), r(5, '07:45:00', '21:00:00', '2026-12-04'), r(6, '10:00:00', '21:00:00', '2026-12-05'),
  r(0, '12:00:00', '00:00:00', '2026-12-06'), r(1, '07:45:00', '00:00:00', '2026-12-07'), r(2, '07:45:00', '00:00:00', '2026-12-08'),
  r(3, '07:45:00', '00:00:00', '2026-12-09'), r(4, '07:45:00', '02:00:00', '2026-12-10')];
const KELVINGROVE = [r(0, '11:00:00', '17:00:00'), r(1, '10:00:00', '17:00:00'), r(2, '10:00:00', '17:00:00'), r(3, '10:00:00', '17:00:00'),
  r(4, '10:00:00', '17:00:00'), r(5, '11:00:00', '17:00:00'), r(6, '10:00:00', '17:00:00')];
const s: [string, string] = ['sunrise', '23:00'];
const ARROWHEAD = rowsFromWeek({ monday: s, tuesday: s, wednesday: s, thursday: s, friday: s, saturday: s, sunday: s });

const lines = (rows: PlaceHoursRow[]) => weekCells(rows).map((c) => (c.kind === 'hours' ? c.lines.join(' / ') : c.kind));

describe('weekCells (Monday first)', () => {
  it('one window per day: Brookings Public Library', () => {
    expect(lines(PUBLIC_LIBRARY)).toEqual(['9:30am–8pm', '9:30am–8pm', '9:30am–8pm', '9:30am–8pm', '9:30am–5:30pm', '9:30am–5:30pm', '1pm–5pm']);
  });
  it('a sourced closed day is "closed": Gorbals Library on Sunday', () => {
    expect(lines(GORBALS)[6]).toBe('closed');
  });
  it('split hours keep both windows and a weekday with no row is unknown, never closed: Broomfield court', () => {
    expect(lines(COURT)).toEqual([...Array(5).fill('7:30am–11:30am / 12:30pm–4:30pm'), 'unknown', 'unknown']);
  });
  it('sunrise opens a cell with a capital: Arrowhead Park', () => {
    expect(lines(ARROWHEAD)[0]).toBe('Sunrise–11pm');
  });
  it('dated rows give the seven days from the build date: Briggs Library built Wed 2 Dec', () => {
    const eff = effectiveHours({ hours_structured: null }, BRIGGS, '2026-12-02')!;
    expect(eff.dated).toBe(true);
    // Mon 7 Dec, Tue 8 Dec, Wed 2 Dec, Thu 3 Dec, Fri 4, Sat 5, Sun 6.
    expect(lines(eff.rows)).toEqual(['7:45am–midnight', '7:45am–midnight', '7:45am–midnight', '7:45am–midnight', '7:45am–9pm', '10am–9pm', 'Noon–midnight']);
  });
  it('every line fits the matrix cell (MAX_CELL)', () => {
    for (const rows of [PUBLIC_LIBRARY, GORBALS, COURT, KELVINGROVE, ARROWHEAD]) {
      for (const c of weekCells(rows)) if (c.kind === 'hours') for (const l of c.lines) expect(l.length).toBeLessThanOrEqual(MAX_CELL);
    }
  });
});

const place = (slug: string, rows: PlaceHoursRow[], note: string | null = null): MatrixPlace =>
  ({ slug, name: slug, rows, statusJson: JSON.stringify(rows), note });

describe('weekMatrixRows: repetition said once', () => {
  it(`${MERGE_MIN} places with the same week are one row, where the first one stood`, () => {
    const rows = weekMatrixRows([place('gorbals-library', GORBALS), place('gallery-of-modern-art-goma', KELVINGROVE),
      place('kelvingrove-art-gallery-and-museum', KELVINGROVE), place('riverside-museum', KELVINGROVE)]);
    expect(rows.map((x) => x.label)).toEqual(['gorbals-library', '3 places']);
    expect(rows[1].href).toBeNull();
    expect(rows[1].count).toBe(3);
    expect([...mergedSlugs(rows)]).toEqual(['gallery-of-modern-art-goma', 'kelvingrove-art-gallery-and-museum', 'riverside-museum']);
  });
  it('rows read from the database carry place_id: the same week in two places is still the same week', () => {
    const withId = (id: number) => KELVINGROVE.map((x) => ({ ...x, place_id: id }));
    const mk = (slug: string, id: number) => ({ slug, name: slug, rows: withId(id), statusJson: statusRowsJson(withId(id)), note: null });
    // GoMA 256 / Kelvingrove 257 / Riverside 258 stand in for the real ids; only place_id differs, as in the build.
    const rows = weekMatrixRows([mk('gallery-of-modern-art-goma', 256), mk('kelvingrove-art-gallery-and-museum', 257), mk('riverside-museum', 258)]);
    expect(rows.map((x) => x.label)).toEqual(['3 places']);
    expect(rows[0].statusJson).not.toContain('place_id');
  });
  it('two places with the same week stay two rows, with their own links', () => {
    const rows = weekMatrixRows([place('kelvin-hall', KELVINGROVE), place('riverside-museum', KELVINGROVE)]);
    expect(rows.map((x) => x.href)).toEqual(['/facilities/kelvin-hall/', '/facilities/riverside-museum/']);
  });
  it('the same cells with another note (the park rule) are not the same week', () => {
    const rows = weekMatrixRows([place('a', ARROWHEAD), place('b', ARROWHEAD), place('c', ARROWHEAD, 'City park hours')]);
    expect(rows).toHaveLength(3);
  });
});

describe('browser half', () => {
  const TZ = 'Europe/London';
  it('townWeekday is the town\'s day, not the reader\'s', () => {
    // 2026-12-06 23:30 UTC is still Sunday in London and already Monday in Auckland.
    expect(townWeekday(new Date('2026-12-06T23:30:00Z'), TZ)).toBe(0);
    expect(townWeekday(new Date('2026-12-06T23:30:00Z'), 'Pacific/Auckland')).toBe(1);
  });
  it('rowState: Gorbals Library', () => {
    expect(rowState(GORBALS, new Date('2026-12-08T12:00:00Z'), TZ, true, null)).toEqual({ state: 'open', text: 'Open now' });
    expect(rowState(GORBALS, new Date('2026-12-08T08:00:00Z'), TZ, true, null)).toEqual({ state: 'opens', text: 'Opens 10am' });
    expect(rowState(GORBALS, new Date('2026-12-06T12:00:00Z'), TZ, true, null)).toEqual({ state: 'closed', text: 'Closed' });
    expect(rowState([], new Date('2026-12-06T12:00:00Z'), TZ, true, null)).toBeNull();
  });
  it('digestText counts places and names what is closed all day', () => {
    expect(digestText([
      { label: 'Gorbals Library', count: 1, open: false, closedToday: true },
      { label: '6 places', count: 6, open: true, closedToday: false },
    ])).toBe('6 open now · Gorbals Library closed today');
    expect(digestText([
      { label: 'A', count: 1, open: false, closedToday: true }, { label: 'B', count: 1, open: false, closedToday: true },
      { label: 'C', count: 1, open: false, closedToday: true }, { label: 'D', count: 1, open: false, closedToday: true },
    ])).toBe('None open now · Closed today: A, B, C · +1 more');
  });
  it('no digest for a group of one place, or when no status is known', () => {
    expect(digestText([{ label: 'Gorbals Library', count: 1, open: true, closedToday: false }])).toBe('');
    expect(digestText([{ label: 'a', count: 1, open: null, closedToday: false }, { label: 'b', count: 1, open: null, closedToday: false }])).toBe('');
  });
});
