/** /warming-centers/ (owner 25 Dec 2026). Rows: the city's own, fixtures/warming-centers-2026-12-25.json. QA build.warming-centers. */
import { describe, expect, it } from 'vitest';
import fixture from './fixtures/warming-centers-2026-12-25.json';
import { closedDates, dateWords, libraryName, warmingView, weekHours, type OwnLibrary, type WarmingRow } from './warming-centers';

const rows = fixture.rows as WarmingRow[];
const week = (pairs: [number, string, string][]) => pairs.map(([day_of_week, opens, closes]) => ({ day_of_week, opens, closes }));
/** places + place_hours + place_hours_exceptions, 25 Dec 2026: cpl-albany-park and Galewood-Mont Clare (no week on file). */
const LIBRARIES: OwnLibrary[] = [
  { name: 'Albany Park', href: '/facilities/cpl-albany-park/', street: '3401 W. Foster Ave.', hoursText: 'Mon. & Wed., 10-6; Tues. & Thurs., Noon-8; Fri. & Sat., 9-5; Sun., 1-5',
    hours: week([[1, '10:00', '18:00'], [3, '10:00', '18:00'], [2, '12:00', '20:00'], [4, '12:00', '20:00'], [5, '09:00', '17:00'], [6, '09:00', '17:00'], [0, '13:00', '17:00']]),
    exceptions: [{ date: '2026-12-25', opens: null, closes: null }, { date: '2026-12-31', opens: '12:00:00', closes: '15:00:00' }, { date: '2027-01-01', opens: null, closes: null }, { date: '2027-01-18', opens: null, closes: null }] },
  { name: 'Galewood-Mont Clare', href: '/facilities/cpl-galewood-mont-clare/', street: '6871 W. Belden Ave.', hoursText: 'Closed until further notice', hours: [], exceptions: [] },
];
const HOLIDAYS = [{ date: '2027-01-01', name: 'New Year’s Day' }, { date: '2027-01-18', name: 'Birthday of Martin Luther King, Jr.' }, { date: '2027-02-12', name: 'Lincoln’s Birthday' }, { date: '2027-05-31', name: 'Memorial Day' }];
const view = (today: string, list = rows) => warmingView({ sourceUpdatedAt: fixture.source_updated_at, fetchedAt: '', rows: list }, { today, areaName: (s) => s, libraries: LIBRARIES, holidays: HOLIDAYS });
const v = view('2026-12-26');
const section = (id: string, w = v) => w.sections.find((s) => s.id === id)!;
const find = (id: string, name: string, w = v) => section(id, w).places.find((p) => p.name === name)!;

describe('the six city service centers', () => {
  it('Mon–Fri 9 to 5, Garfield too; North Area says it is closed instead of its hours', () => {
    expect(v.centers.map((c) => [c.name, c.status ?? c.hours, c.phone])).toEqual([
      ['Auburn Gresham Center', 'Mon–Fri 9 AM–5 PM', '312-747-0200'], ['Garfield Center', 'Mon–Fri 9 AM–5 PM', '312-746-5400'], ['King Center', 'Mon–Fri 9 AM–5 PM', '312-747-2300'],
      ['North Area Center', 'Temporarily closed due to facility work', '312-744-2580'], ['South Chicago Center', 'Mon–Fri 9 AM–5 PM', '312-747-0500'], ['Trina Davila Center', 'Mon–Fri 9 AM–5 PM', '312-744-2014'],
    ]);
    expect(v.centerHours).toBe('Mon–Fri 9 AM–5 PM');
  });
  it('the city holidays the list does not name: Jan 1 and Jan 18, not Feb 12 (it is on every row)', () => {
    expect(v.holidays.map((h) => h.date)).toEqual(['2027-01-01', '2027-01-18']);
    expect(dateWords(v.holidays.map((h) => h.date), true)).toBe('Fri Jan 1 and Mon Jan 18');
    expect(view('2027-01-02').holidays.map((h) => h.date)).toEqual(['2027-01-18']);
  });
});

describe('closed days', () => {
  it('a college says its own, and a day that has passed goes', () => {
    expect(dateWords(find('colleges', 'Daley College').closed)).toBe('Dec 31, Jan 1, Jan 18 and Feb 15');
    expect(dateWords(find('colleges', 'Daley College', view('2027-01-02')).closed)).toBe('Jan 18 and Feb 15');
    expect(closedDates('M-F 8am-8pm; Closed Sun; closed 11/26-27/2026, 12/24-25/2026')).toEqual(['2026-11-26', '2026-11-27', '2026-12-24', '2026-12-25']);
  });
});

describe('hours', () => {
  it('parks: a whole week, or only the address', () => {
    const p = section('parks').places.map((x) => [x.name, x.hours]);
    expect(Object.fromEntries(p)).toEqual({
      White: null, Ada: null, Hermitage: null, Portage: null, Abbott: null, Winnemac: null, 'Russell Square': null, 'Ed White': null,
      Seward: 'Mon–Fri 8 AM–8 PM; Sat 9 AM–5 PM', Scottsdale: 'Mon–Sat 9 AM–5 PM', Ellis: 'Mon–Fri 9 AM–8 PM; Sat–Sun 9 AM–5 PM',
      Avondale: 'Mon, Sat 10 AM–4 PM; Tue, Thu 10 AM–8 PM; Wed, Fri 10 AM–7 PM', Rowan: 'Mon–Fri 10 AM–8 PM',
    });
  });
  it('words left over, one day said twice, a half not said: no hours', () => {
    for (const t of ['M-F 9am-5pm by appointment', 'M-F 9am-5pm; M 10am-4pm', 'Sun 1-5pm', 'call ahead']) expect(weekHours(t), t).toBeNull();
  });
  it('libraries: our own week, not the list’s; Galewood-Mont Clare is closed; the shared days once', () => {
    expect(find('libraries', 'Albany Park')).toMatchObject({ hours: 'Mon, Wed 10 AM–6 PM; Tue, Thu noon–8 PM; Fri–Sat 9 AM–5 PM; Sun 1–5 PM', href: '/facilities/cpl-albany-park/', closed: [] });
    expect(find('libraries', 'Galewood-Mont Clare')).toMatchObject({ hours: null, status: 'Closed until further notice' });
    expect(section('libraries').note).toBe('All closed Jan 1 and Jan 18. All close at 3 PM on Dec 31.');
  });
  it('police stations: address and phone, never hours', () => {
    expect(section('police').places.map((p) => [p.name, p.address, p.phone, p.hours])).toEqual([
      ['1st District', '1718 S State St.', '312-745-4290', null], ['6th District', '7808 S Halsted St.', '312-745-3610', null], ['10th District', '3315 W Ogden Ave.', '312-747-7511', null]]);
  });
});

describe('where', () => {
  it('the area is the address’s, and none is better than a guess', () => {
    expect([find('parks', 'Russell Square').area, find('parks', 'Rowan').area, find('seniors', 'Portage Park').area, find('parks', 'Winnemac').area, find('parks', 'White').area])
      .toEqual(['south-chicago', 'east-side', 'portage-park', 'lincoln-square', null]);
    expect(find('parks', 'Winnemac').address).toBe('5001 N Leavitt');
  });
  it('a place without an area is last', () => { expect(section('parks').places.at(-1)!.name).toBe('White'); });
  it('library names as people say them', () => {
    expect(['Albany Park Branch, Chicago Public Library', 'Sulzer Regional Library, Chicago Public Library', 'Daley, Richard J. Branch, Chicago Public Library'].map(libraryName))
      .toEqual(['Albany Park', 'Sulzer Regional Library', 'Richard J. Daley']);
  });
  it('senior centers say whom they are for', () => { expect(section('seniors').note).toBe('For seniors.'); });
});
