import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { clientRows, effectiveHours, hoursTableCell, inSeason, seasonRangeLabel, weekOn, type SeasonalHours } from './hours-spec';
import { computePlaceOpenStatus } from './place-hours';
import { summarizeHours } from './facility-lede';
import type { PlaceHoursException, PlaceHoursRow } from './db';
import { PARK_HOURS } from '../config/park-hours';

// What ai_pipeline/facility_hours.py makes of brookings_sd/south-dakota-art-museum's hours_text (2026-11-25):
// "Mon-Fri 10 a.m.-5 p.m.; Sat 10 a.m.-4 p.m.; Sun noon-4 p.m. Closed Sundays January-March and on all state holidays."
const weekday: [string, string] = ['10:00', '17:00'];
const ART_MUSEUM: SeasonalHours = {
  seasons: [
    { from: '01-01', to: '03-31', label: 'January–March', week: {
      monday: weekday, tuesday: weekday, wednesday: weekday, thursday: weekday, friday: weekday, saturday: ['10:00', '16:00'], sunday: null } },
    { from: '04-01', to: '12-31', label: 'Rest of year', week: {
      monday: weekday, tuesday: weekday, wednesday: weekday, thursday: weekday, friday: weekday, saturday: ['10:00', '16:00'], sunday: ['12:00', '16:00'] } },
  ],
};
// brookings_sd/larson-nature-center: "Summer (June-mid-August): ... Rest of year: Sat 9am-5pm, Sun noon-5pm only."
const LARSON: SeasonalHours = {
  seasons: [
    { from: '06-01', to: '08-15', label: 'Summer (June–mid-August)', week: {
      monday: null, tuesday: null, wednesday: ['12:00', '20:00'], thursday: ['12:00', '20:00'], friday: ['12:00', '20:00'],
      saturday: ['09:00', '20:00'], sunday: ['12:00', '20:00'] } },
    { from: '08-16', to: '05-31', label: 'Rest of year', week: {
      monday: null, tuesday: null, wednesday: null, thursday: null, friday: null, saturday: ['09:00', '17:00'], sunday: ['12:00', '17:00'] } },
  ],
};
const TZ = 'America/Chicago';

describe('seasons: the week in force on a date', () => {
  it('an interval over New Year (Larson "Rest of year" 08-16..05-31)', () => {
    expect(inSeason('12-25', '08-16', '05-31')).toBe(true);
    expect(inSeason('07-04', '08-16', '05-31')).toBe(false);
  });
  it('the art museum is closed on Sundays in February, open on Sundays in November', () => {
    expect(weekOn(ART_MUSEUM, '2027-02-07')!.sunday).toBeNull();
    expect(weekOn(ART_MUSEUM, '2026-11-29')!.sunday).toEqual(['12:00', '16:00']);
  });
  it('Larson Nature Center in summer has Wednesdays', () => {
    expect(weekOn(LARSON, '2027-07-07')!.wednesday).toEqual(['12:00', '20:00']);
    expect(weekOn(LARSON, '2026-11-25')!.wednesday).toBeNull();
  });
  it('labels the interval', () => {
    expect(seasonRangeLabel(ART_MUSEUM.seasons[1])).toBe('Apr 1–Dec 31');
    expect(seasonRangeLabel(LARSON.seasons[1])).toBe('Aug 16–May 31');
  });
});

describe('effectiveHours: place_hours rows first, then hours_structured', () => {
  it('place_hours rows win (broomfield_co/broomfield-court-services, split hours)', () => {
    const rows: PlaceHoursRow[] = [
      { day_of_week: 1, opens: '07:30:00', closes: '11:30:00', valid_from: null, valid_to: null },
      { day_of_week: 1, opens: '12:30:00', closes: '16:30:00', valid_from: null, valid_to: null },
    ];
    const eff = effectiveHours({ hours_structured: null }, rows, '2026-11-25')!;
    expect(eff.rows).toBe(rows);
    expect(eff.season).toBeNull();
  });
  it('a seasonal row shows the week in force and names the season', () => {
    const eff = effectiveHours({ hours_structured: ART_MUSEUM }, [], '2026-11-25')!;
    expect(summarizeHours(eff.rows)).toBe('Mon–Fri 10am–5pm, Sat 10am–4pm, Sun noon–4pm');
    expect(eff.season!.from).toBe('04-01');
  });
  it('nothing known -> null', () => {
    expect(effectiveHours({ hours_structured: null }, [], '2026-11-25')).toBeNull();
  });
});

describe('pill rows cross a season boundary without a rebuild', () => {
  it('built Dec 31, the Sunday after is January: closed, opens Monday', () => {
    // 2027-01-03 is a Sunday. Build day 2026-12-31 (Thursday); "now" is Sunday 2027-01-03 13:00 Central.
    const rows = clientRows(ART_MUSEUM, '2026-12-31');
    const status = computePlaceOpenStatus(rows, [], new Date('2027-01-03T19:00:00Z'), TZ);
    expect(status).toEqual({ known: true, isOpen: false, opensAt: '10:00 AM', opensLabel: 'tomorrow' });
  });
  it('the same Sunday time in November is open', () => {
    const rows = clientRows(ART_MUSEUM, '2026-11-27');
    expect(computePlaceOpenStatus(rows, [], new Date('2026-11-29T19:00:00Z'), TZ)).toEqual({ known: true, isOpen: true, closesAt: '4:00 PM' });
  });
});

describe('city park rule (config/park-hours.ts, order D 2)', () => {
  const rule = PARK_HOURS.brookings_sd;
  it('a city park with nothing of its own gets the rule (brookings_sd/pioneer-park)', () => {
    const eff = effectiveHours({ hours_structured: null, hours_text: null, category: 'park', slug: 'pioneer-park' }, [], '2026-11-25', rule)!;
    expect(eff.source).toBe('city-park-rule');
    expect(summarizeHours(eff.rows)).toBe('Mon–Sun 6am–11pm');
  });
  it('an excepted park gets nothing (brookings_sd/mccrory-gardens is SDSU\'s)', () => {
    expect(effectiveHours({ hours_structured: null, hours_text: null, category: 'park', slug: 'mccrory-gardens' }, [], '2026-11-25', rule)).toBeNull();
  });
  it('own rows win (broomfield_co/broomfield-skate-park, 6am-10pm)', () => {
    const rows: PlaceHoursRow[] = [0, 1, 2, 3, 4, 5, 6].map((d) => ({ day_of_week: d, opens: '06:00:00', closes: '22:00:00', valid_from: null, valid_to: null }));
    const eff = effectiveHours({ hours_structured: null, category: 'park', slug: 'broomfield-skate-park' }, rows, '2026-11-25', PARK_HOURS.broomfield_co)!;
    expect(eff.source).toBe('own');
  });
  it('own text the parser could not read also wins (moreno_valley_ca/celebration-park before order D 5)', () => {
    expect(effectiveHours({ hours_structured: null, hours_text: 'Mon–Fri 10am–6pm, Sat 9am–9pm, Sun 10am onward', category: 'park',
      slug: 'celebration-park' }, [], '2026-11-25', PARK_HOURS.moreno_valley_ca)).toBeNull();
  });
  it('not a park: no rule (brookings_sd/downtown-main-avenue)', () => {
    expect(effectiveHours({ hours_structured: null, category: 'other', slug: 'downtown-main-avenue' }, [], '2026-11-25', rule)).toBeNull();
  });
});

describe('dated rows (brookings_sd/briggs-library from LibCal, order D 4)', () => {
  // The page's Thanksgiving week as scrapers/facility_hours.py writes it: one row per date, valid_from = valid_to.
  const row = (iso: string, dow: number, opens: string | null, closes: string | null): PlaceHoursRow =>
    ({ day_of_week: dow, opens, closes, valid_from: iso, valid_to: iso });
  const BRIGGS = [
    row('2026-11-25', 3, '08:00:00', '17:00:00'), row('2026-11-26', 4, null, null), row('2026-11-27', 5, null, null),
    row('2026-11-28', 6, null, null), row('2026-11-29', 0, '12:00:00', '00:00:00'), row('2026-11-30', 1, '07:45:00', '00:00:00'),
    row('2026-12-01', 2, '07:45:00', '00:00:00'),
  ];
  it('the table is the seven days from the build date', () => {
    const eff = effectiveHours({ hours_structured: null }, BRIGGS, '2026-11-25')!;
    expect(eff.dated).toBe(true);
    expect(summarizeHours(eff.rows)).toBe('Mon–Tue 7:45am–midnight, Wed 8am–5pm, Sun noon–midnight');
  });
  it('a Date from the driver is read as its calendar date', () => {
    const asDates = BRIGGS.map((r) => ({ ...r, valid_from: new Date(2026, 10, 25) as unknown as string, valid_to: new Date(2026, 10, 25) as unknown as string }));
    expect(effectiveHours({ hours_structured: null }, asDates.slice(0, 1), '2026-11-25')!.pillRows[0].valid_from).toBe('2026-11-25');
  });
  it('Thanksgiving Day the pill says closed, opens Sunday', () => {
    const eff = effectiveHours({ hours_structured: null }, BRIGGS, '2026-11-25')!;
    expect(computePlaceOpenStatus(eff.pillRows, [], new Date('2026-11-26T18:00:00Z'), TZ))
      .toEqual({ known: true, isOpen: false, opensAt: '12:00 PM', opensLabel: 'Sunday' });
  });
  it('past the last dated day nothing is shown', () => {
    expect(effectiveHours({ hours_structured: null }, BRIGGS, '2026-12-05')).toBeNull();
  });
});

describe('QA data.dated-week-range: rows dated over a range (broomfield_co/broomfield-recycling-center, 2026-12-17)', () => {
  // place 165 as write C leaves it: 00:00-23:59 every day 2026-12-16..2027-01-10, then the page's week from 2027-01-11
  // ("Monday-Thursday: 9 a.m.-4 p.m. Friday and Saturday: 9 a.m.-3 p.m. Sunday: closed", broomfield.org/310, read 2026-12-16).
  const now = (d: number): PlaceHoursRow => ({ day_of_week: d, opens: '00:00:00', closes: '23:59:00', valid_from: '2026-12-16', valid_to: '2027-01-10' });
  const later = (d: number, opens: string | null, closes: string | null): PlaceHoursRow => ({ day_of_week: d, opens, closes, valid_from: '2027-01-11', valid_to: null });
  const RECYCLING = [0, 1, 2, 3, 4, 5, 6].map(now).concat([later(0, null, null), ...[1, 2, 3, 4].map((d) => later(d, '09:00:00', '16:00:00')),
    later(5, '09:00:00', '15:00:00'), later(6, '09:00:00', '15:00:00')]);
  it('each date gets only its own weekday\'s row, once', () => {
    const eff = effectiveHours({ hours_structured: null }, RECYCLING, '2026-12-17')!;
    expect(eff.rows).toHaveLength(7);
    expect(eff.rows.map((r) => r.day_of_week).sort()).toEqual([0, 1, 2, 3, 4, 5, 6]);
  });
  it('a week over the change date takes each day from the rows in force that day', () => {
    // 2027-01-08 (Fri) .. 2027-01-14 (Thu): Fri-Sun still 24 hours, Mon 11 Jan on the new hours
    const eff = effectiveHours({ hours_structured: null }, RECYCLING, '2027-01-08')!;
    const byDay = new Map(eff.rows.map((r) => [r.day_of_week, `${r.opens}-${r.closes}`]));
    expect(eff.rows).toHaveLength(7);
    expect(byDay.get(5)).toBe('00:00:00-23:59:00');
    expect(byDay.get(1)).toBe('09:00:00-16:00:00');
    expect(byDay.get(0)).toBe('00:00:00-23:59:00');
  });
});

describe('QA data.facilities-hub-own-hours: a place with place_hours rows has hours on the hub', () => {
  it('broomfield_co/broomfield-court-services (split hours, entered 2026-11-13) gives a weekly line', () => {
    const rows: PlaceHoursRow[] = [1, 2, 3, 4, 5].flatMap((d) => [
      { day_of_week: d, opens: '07:30:00', closes: '11:30:00', valid_from: null, valid_to: null },
      { day_of_week: d, opens: '12:30:00', closes: '16:30:00', valid_from: null, valid_to: null },
    ]);
    const eff = effectiveHours({ hours_structured: null, category: 'other', slug: 'broomfield-court-services' }, rows, '2026-11-25');
    expect(eff).not.toBeNull();
    // Before the fix summarizeHours kept only the last window: 'Mon–Fri 12:30pm–4:30pm'.
    expect(summarizeHours(eff!.rows)).toBe('Mon–Fri 7:30am–11:30am and 12:30pm–4:30pm');
  });
});

describe('"Hours for the next seven days" follows the exceptions of those dates (owner 23 Dec 2026)', () => {
  // broomfield-recycling-center (place 165): open round the clock until 10 Jan 2027; place_hours_exceptions 1521 (Dec 25) and 1522 (Jan 1).
  const hours = [0, 1, 2, 3, 4, 5, 6].map((d) => ({ day_of_week: d, opens: '00:00:00', closes: '23:59:00', valid_from: null, valid_to: null }) as PlaceHoursRow);
  const SRC = 'https://www.broomfield.org/CivicAlerts.aspx?AID=3155';
  const ex = (date: string, opens: string | null = null, closes: string | null = null, reason = 'Christmas Day'): PlaceHoursException =>
    ({ date, opens, closes, reason, source_url: SRC, last_verified_at: '2026-12-23' });
  const exceptions = [ex('2026-12-25'), ex('2027-01-01', null, null, "New Year's Day")];
  const week = (today: string, exs = exceptions, dated = true) => [0, 1, 2, 3, 4, 5, 6].map((d) => hoursTableCell(d, { hours, exceptions: exs, dated, today }));
  const OPEN = 'Open 24 hours';

  it('on Dec 23 Friday (Dec 25) is exactly "Closed", every other day as usual', () => {
    expect(week('2026-12-23')).toEqual([OPEN, OPEN, OPEN, OPEN, OPEN, 'Closed', OPEN]);
    expect(week('2026-12-25')[5]).toBe('Closed');
  });
  it('an exception seven days away is not in the list yet: on Dec 18 Friday is that same day, on Dec 19 it is Dec 25', () => {
    expect(week('2026-12-18')[5]).toBe(OPEN);
    expect(week('2026-12-19')[5]).toBe('Closed');
  });
  it('changed hours replace the usual ones, and a day with two openings keeps both (the Dec 25 row, only opens/closes changed)', () => {
    expect(week('2026-12-23', [ex('2026-12-25', '09:00:00', '12:00:00')])[5]).toBe('9:00 AM–12:00 PM');
    expect(week('2026-12-23', [ex('2026-12-25', '09:00:00', '12:00:00'), ex('2026-12-25', '13:00:00', '16:00:00')])[5]).toBe('9:00 AM–12:00 PM, 1:00 PM–4:00 PM');
  });
  it('under "Weekly hours" the usual week stays, and the page renders its cells through this function', () => {
    expect(week('2026-12-23', exceptions, false)[5]).toBe(OPEN);
    expect(readFileSync(new URL('../pages/facilities/[slug].astro', import.meta.url), 'utf8')).toMatch(/<td>\{hoursTableCell\(dow, \{ hours, exceptions, dated: !!effective\?\.dated,/);
  });
});

describe('Larson Nature Center over New Year 2026/27 (owner 30 Dec 2026)', () => {
  // The guard as /facilities/larson-nature-center/ had it: New Year's Day and the day before it. Dec 31 is a Thursday, Jan 1 a Friday: never open days there.
  const guard = ['2026-12-31', '2027-01-01'];
  const at = (iso: string) => computePlaceOpenStatus(clientRows(LARSON, iso.slice(0, 10)), [], new Date(iso), TZ, false, null, guard);
  it('Wed Dec 30 names Saturday 9 AM: a holiday on a day the place never opens does not end the search', () => {
    expect(at('2026-12-30T18:00:00Z')).toEqual({ known: true, isOpen: false, opensAt: '9:00 AM', opensLabel: 'Saturday' });
  });
  it('a guarded day itself has no badge, and a guarded Saturday is still not claimed (guard changed)', () => {
    expect(at('2026-12-31T18:00:00Z')).toEqual({ known: false });
    expect(computePlaceOpenStatus(clientRows(LARSON, '2026-12-30'), [], new Date('2026-12-30T18:00:00Z'), TZ, false, null, ['2027-01-02']))
      .toEqual({ known: true, isOpen: false, opensAt: null, opensLabel: null });
  });
});
