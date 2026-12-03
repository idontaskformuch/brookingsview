/** Week matrix for /facilities/ (designrunda c, 2026-12-02). Every row below is a real row, read from the database 2 Dec 2026:
 *  place_hours for brookings_sd public-library (id 1), glasgow gorbals-library (265), broomfield_co broomfield-court-services (177),
 *  brookings_sd briggs-library (106, dated LibCal rows 30 Nov-16 Dec), glasgow kelvingrove-art-gallery-and-museum (257), and
 *  hours_structured for brookings_sd arrowhead-park (92). */
import { describe, expect, it } from 'vitest';
import { cellClock, dailyWindow, memberLabel, showAsMatrix, weekCells, weekMatrixRows, mergedSlugs, statusRowsJson, MERGE_MIN, type MatrixPlace } from './facilities-week';
import { effectiveHours, rowsFromWeek } from './hours-spec';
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

describe('weekCells (Monday first, compact clock)', () => {
  it('one window per day: Brookings Public Library', () => {
    expect(lines(PUBLIC_LIBRARY)).toEqual(['9:30a–8p', '9:30a–8p', '9:30a–8p', '9:30a–8p', '9:30a–5:30p', '9:30a–5:30p', '1p–5p']);
  });
  it('a sourced closed day is "closed": Gorbals Library on Sunday', () => {
    expect(lines(GORBALS)[6]).toBe('closed');
  });
  it('split hours keep both windows and a weekday with no row is unknown, never closed: Broomfield court', () => {
    expect(lines(COURT)).toEqual([...Array(5).fill('7:30a–11:30a / 12:30p–4:30p'), 'unknown', 'unknown']);
  });
  it('sunrise opens a cell with a capital: Arrowhead Park', () => {
    expect(lines(ARROWHEAD)[0]).toBe('Sunrise–11p');
  });
  it('dated rows give the seven days from the build date; midnight is 12a, noon 12p: Briggs Library built Wed 2 Dec', () => {
    const eff = effectiveHours({ hours_structured: null }, BRIGGS, '2026-12-02')!;
    expect(eff.dated).toBe(true);
    // Mon 7 Dec, Tue 8 Dec, Wed 2 Dec, Thu 3 Dec, Fri 4, Sat 5, Sun 6.
    expect(lines(eff.rows)).toEqual(['7:45a–12a', '7:45a–12a', '7:45a–12a', '7:45a–12a', '7:45a–9p', '10a–9p', '12p–12a']);
  });
  it('cellClock', () => {
    expect(['09:30', '20:00', '00:00', '12:00', '24:00', 'sunrise'].map(cellClock)).toEqual(['9:30a', '8p', '12a', '12p', '12a', 'Sunrise']);
  });
  it('every half of a cell fits a 375 px day column (at most 6 characters, "Sunrise" only in a daily row)', () => {
    for (const rows of [PUBLIC_LIBRARY, GORBALS, COURT, KELVINGROVE]) {
      for (const c of weekCells(rows)) if (c.kind === 'hours') for (const l of c.lines) for (const h of l.split('–')) expect(h.length).toBeLessThanOrEqual(6);
    }
  });
});

describe('dailyWindow: one cell over the week', () => {
  it('the same window every day, in the full clock: Arrowhead Park', () => {
    expect(dailyWindow(ARROWHEAD)).toBe('Sunrise–11pm');
  });
  it('null when any day differs or is closed: Kelvingrove, Gorbals; null for split hours: court', () => {
    expect(dailyWindow(KELVINGROVE)).toBeNull();
    expect(dailyWindow(GORBALS)).toBeNull();
    expect(dailyWindow(COURT)).toBeNull();
  });
});

describe('memberLabel: a few names on a merged row', () => {
  // Real Brookings park names, in the hub's order (the 19 parks with sunrise–11pm, first nine).
  const PARKS = ['Arrowhead Park', 'Camelot Park', 'Central Park', 'Dwiggins Medary Park', 'HillCrest Park', 'Indian Hills Park',
    'Larson Park', 'Lions Park', 'McClemans Park'];
  it('three names, the shared last word left off, then +N', () => {
    expect(memberLabel(PARKS)).toBe('Arrowhead, Camelot, Central +6');
  });
  it('names that share no last word stay whole: Glasgow museums', () => {
    expect(memberLabel(['Gallery of Modern Art (GoMA)', 'Kelvingrove Art Gallery and Museum', "Provand's Lordship", 'Riverside Museum']))
      .toBe("Gallery of Modern Art (GoMA), Kelvingrove Art Gallery and Museum, Provand's Lordship +1");
  });
});

const place = (slug: string, rows: PlaceHoursRow[], note: string | null = null, name = slug): MatrixPlace =>
  ({ slug, name, rows, statusJson: JSON.stringify(rows), note });

describe('weekMatrixRows: repetition said once', () => {
  it(`${MERGE_MIN} places with the same week are one row, where the first one stood, labelled with their names`, () => {
    const rows = weekMatrixRows([place('gorbals-library', GORBALS, null, 'Gorbals Library'),
      place('gallery-of-modern-art-goma', KELVINGROVE, null, 'Gallery of Modern Art (GoMA)'),
      place('kelvingrove-art-gallery-and-museum', KELVINGROVE, null, 'Kelvingrove Art Gallery and Museum'),
      place('riverside-museum', KELVINGROVE, null, 'Riverside Museum')]);
    expect(rows.map((x) => x.label)).toEqual(['Gorbals Library', 'Gallery of Modern Art (GoMA), Kelvingrove Art Gallery and Museum, Riverside Museum']);
    expect(rows[1].href).toBeNull();
    expect(rows[1].count).toBe(3);
    expect(rows[0].closedDays).toEqual([0]);
    expect([...mergedSlugs(rows)]).toEqual(['gallery-of-modern-art-goma', 'kelvingrove-art-gallery-and-museum', 'riverside-museum']);
  });
  it('rows read from the database carry place_id: the same week in two places is still the same week', () => {
    const withId = (id: number) => KELVINGROVE.map((x) => ({ ...x, place_id: id }));
    const mk = (slug: string, id: number) => ({ slug, name: slug, rows: withId(id), statusJson: statusRowsJson(withId(id)), note: null });
    // GoMA 256 / Kelvingrove 257 / Riverside 258 stand in for the real ids; only place_id differs, as in the build.
    const rows = weekMatrixRows([mk('gallery-of-modern-art-goma', 256), mk('kelvingrove-art-gallery-and-museum', 257), mk('riverside-museum', 258)]);
    expect(rows).toHaveLength(1);
    expect(rows[0].count).toBe(3);
    expect(rows[0].statusJson).not.toContain('place_id');
  });
  it('two places with the same week stay two rows, with their own links', () => {
    const rows = weekMatrixRows([place('kelvin-hall', KELVINGROVE), place('riverside-museum', KELVINGROVE)]);
    expect(rows.map((x) => x.href)).toEqual(['/facilities/kelvin-hall/', '/facilities/riverside-museum/']);
  });
  it('grouped by the times shown, whatever the source (owner 3 Dec (2)): Dakota Nature Park joins the park-rule parks', () => {
    // dakota-nature-park's own place_hours ("06:00:00"–"23:00:00", 7 rows) and the town's rule ("06:00"–"23:00") for bark-park and
    // fishback-soccer-park (names as on the hub): the same cells, so one row; the note is dropped as not all of them have it.
    const rule: [string, string] = ['06:00', '23:00'];
    const ruleRows = rowsFromWeek({ monday: rule, tuesday: rule, wednesday: rule, thursday: rule, friday: rule, saturday: rule, sunday: rule });
    const dakota = [0, 1, 2, 3, 4, 5, 6].map((d) => r(d, '06:00:00', '23:00:00'));
    const rows = weekMatrixRows([place('bark-park', ruleRows, 'City park hours', 'Bark Park'),
      place('dakota-nature-park', dakota, null, 'Dakota Nature Park'), place('fishback-soccer-park', ruleRows, 'City park hours', 'Fishback Soccer Park')]);
    expect(rows).toHaveLength(1);
    expect(rows[0].count).toBe(3);
    expect(rows[0].note).toBeNull();
    expect(rows[0].label).toBe('Bark, Dakota Nature, Fishback Soccer');
  });
  it('a note shared by every place in the row stays', () => {
    const rows = weekMatrixRows(['a', 'b', 'c'].map((s) => place(s, ARROWHEAD, 'City park hours')));
    expect(rows[0].note).toBe('City park hours');
  });
});

describe('showAsMatrix: a matrix only when it compares something', () => {
  it('every row daily (Brookings parks): lines, no matrix', () => {
    expect(showAsMatrix(weekMatrixRows([place('a', ARROWHEAD), place('b', ARROWHEAD, 'City park hours')]))).toBe(false);
  });
  it('one row (Glasgow museums after merging): a line', () => {
    expect(showAsMatrix(weekMatrixRows(['a', 'b', 'c'].map((s) => place(s, KELVINGROVE))))).toBe(false);
  });
  it('two rows with different weeks (Brookings libraries): a matrix', () => {
    expect(showAsMatrix(weekMatrixRows([place('public-library', PUBLIC_LIBRARY), place('a', ARROWHEAD)]))).toBe(true);
  });
});

describe('browser half', () => {
  const TZ = 'Europe/London';
  it('townWeekday is the town\'s day, not the reader\'s', () => {
    // 2026-12-06 23:30 UTC is still Sunday in London and already Monday in Auckland.
    expect(townWeekday(new Date('2026-12-06T23:30:00Z'), TZ)).toBe(0);
    expect(townWeekday(new Date('2026-12-06T23:30:00Z'), 'Pacific/Auckland')).toBe(1);
  });
  it('rowState: Gorbals Library says when it opens next', () => {
    expect(rowState(GORBALS, new Date('2026-12-08T12:00:00Z'), TZ, null)).toEqual({ state: 'open', text: 'Open now' });
    expect(rowState(GORBALS, new Date('2026-12-08T08:00:00Z'), TZ, null)).toEqual({ state: 'opens', text: 'Closed · opens 10am' });
    // Sunday (closed): tomorrow is named by its weekday. Saturday evening: Sunday is skipped.
    expect(rowState(GORBALS, new Date('2026-12-06T12:00:00Z'), TZ, null)).toEqual({ state: 'closed', text: 'Closed · opens Mon 10am' });
    expect(rowState(GORBALS, new Date('2026-12-05T18:00:00Z'), TZ, null)).toEqual({ state: 'closed', text: 'Closed · opens Mon 10am' });
    expect(rowState([], new Date('2026-12-06T12:00:00Z'), TZ, null)).toBeNull();
  });
  it('rowState: Brookings Public Library on Wednesday 2 Dec at 9pm (owner\'s example)', () => {
    expect(rowState(PUBLIC_LIBRARY, new Date('2026-12-03T03:00:00Z'), 'America/Chicago', null)).toEqual({ state: 'closed', text: 'Closed · opens Thu 9:30am' });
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
