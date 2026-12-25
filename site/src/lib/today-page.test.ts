import { existsSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ALL_CONFIGS } from './site-config';
import {
  liveTodayState, todayBlocksByDay, todayDate, todayIndexVerdict, todayIndexingForTown, weatherToday, hoursToday, type TodayBlockId, type TodayHoursPlace, type TodayOutlook,
} from './today-page';
import { holidayGuardDates } from './public-holidays';
import { pruneNav, resolveNavTarget } from './nav-prune.mjs';
import { withVenueDays } from './venue-closures';
import type { PlaceHoursRow, WeatherPeriod } from './db';

const TZ = 'America/Denver';
// Broomfield, Thursday 2026-11-12, 4:00 PM MST (the 23:00 UTC build).
const NOW = new Date('2026-11-12T23:00:00Z');

// weather_snapshots id 2975 (broomfield_co, observed_for 2026-11-12), first three periods verbatim.
const PERIODS: WeatherPeriod[] = [
  { name: 'This Afternoon', temp: 67, unit: 'F', wind: '6 mph', short: 'Sunny', start: '2026-11-12T14:00:00-07:00', is_daytime: true },
  { name: 'Tonight', temp: 39, unit: 'F', wind: '5 mph', short: 'Mostly Clear', start: '2026-11-12T18:00:00-07:00', is_daytime: false },
  { name: 'Friday', temp: 62, unit: 'F', wind: '5 mph', short: 'Partly Sunny', start: '2026-11-13T06:00:00-07:00', is_daytime: true },
];

const week = (rows: [number, string | null, string | null][]): PlaceHoursRow[] =>
  rows.map(([day_of_week, opens, closes]) => ({ day_of_week, opens, closes, valid_from: null, valid_to: null }));
// place_hours rows as stored for broomfield_co (2026-11-12); verified_date from places.
const RECYCLING: TodayHoursPlace = {
  slug: 'broomfield-recycling-center', name: 'Broomfield Recycling Center', verified_date: '2026-11-11', exceptions: [],
  hours: week([0, 1, 2, 3, 4, 5, 6].map((d) => [d, '00:00:00', '23:59:00'])),
};
const LIBRARY: TodayHoursPlace = {
  slug: 'library', name: 'Mamie Doud Eisenhower Public Library', verified_date: '2026-09-13', exceptions: [],
  hours: week([[0, '13:00:00', '17:00:00'], [1, '09:00:00', '21:00:00'], [2, '09:00:00', '21:00:00'], [3, '09:00:00', '21:00:00'],
    [4, '09:00:00', '21:00:00'], [5, '09:00:00', '17:00:00'], [6, '09:00:00', '17:00:00']]),
};
// The one changed field: verified_date is 2026-09-13 in places; moved inside 45 days so only the missing Thursday row decides.
const DEPOT: TodayHoursPlace = {
  slug: 'broomfield-depot-museum', name: 'Broomfield Depot Museum', verified_date: '2026-11-11', exceptions: [],
  hours: week([[6, '11:00:00', '16:00:00']]),
};

describe('todayDate', () => {
  it('is the town calendar date, written out', () => {
    expect(todayDate(NOW, TZ)).toEqual({ iso: '2026-11-12', label: 'Thursday, November 12' });
    // 6:30 AM UTC Friday is still Thursday evening in Broomfield
    expect(todayDate(new Date('2026-11-13T06:30:00Z'), TZ).iso).toBe('2026-11-12');
  });
});

describe('weatherToday', () => {
  it("lists only the periods that start on the town's today, in the source's words", () => {
    expect(weatherToday(PERIODS, NOW, TZ)).toEqual(['This Afternoon: Sunny, high 67°F', 'Tonight: Mostly Clear, low 39°F']);
  });
  it('says nothing from a snapshot that has no period for today', () => {
    expect(weatherToday(PERIODS.slice(2), NOW, TZ)).toEqual([]);
  });
});

describe('hoursToday', () => {
  it('shows round-the-clock places as such and leaves out a weekday nobody recorded', () => {
    expect(hoursToday([RECYCLING, DEPOT], NOW, TZ, 45)).toEqual([
      { slug: 'broomfield-recycling-center', name: 'Broomfield Recycling Center', text: 'Open 24 hours' },
    ]);
  });
  it('leaves out hours checked longer ago than the town allows (library: 2026-09-13, 60 days)', () => {
    expect(hoursToday([LIBRARY], NOW, TZ, 45)).toEqual([]);
    // the one changed field: verified_date
    expect(hoursToday([{ ...LIBRARY, verified_date: '2026-11-11' }], NOW, TZ, 45))
      .toEqual([{ slug: 'library', name: 'Mamie Doud Eisenhower Public Library', text: '9:00 AM–9:00 PM' }]);
  });
  it('reads verified_date as the Neon driver hands it over (a Date at local midnight), not only as a string', () => {
    // places.verified_date of the library, as the build received it on 2026-11-12 (Europe/Stockholm machine): 60 days old, so left out
    const asDriver = new Date(2026, 8, 13);
    expect(hoursToday([{ ...LIBRARY, verified_date: asDriver }], NOW, TZ, 45)).toEqual([]);
  });
  it('a sourced closure on the date says closed; a public holiday without one shows nothing', () => {
    // the one changed field: an exception row (none is stored for Broomfield today)
    const closed = { ...RECYCLING, exceptions: [{ date: '2026-11-12', opens: null, closes: null, reason: null, source_url: null, last_verified_at: null }] };
    expect(hoursToday([closed], NOW, TZ, 45)[0].text).toBe('Closed today');
    // Christmas Day without a row for it: the usual hours say nothing about it
    expect(hoursToday([RECYCLING], NOW, TZ, 45, false, ['2026-11-12'])).toEqual([]);
  });
  it('a window past midnight reads as written (The Old Man Bar, "Mon-Sun 11:00 AM - 2:00 AM", evidence 2026-11-13)', () => {
    const oldMan: TodayHoursPlace = { slug: 'the-old-man-bar', name: 'The Old Man Bar', verified_date: '2026-11-13', exceptions: [],
      hours: [4].map((day_of_week) => ({ day_of_week, opens: '11:00:00', closes: '02:00:00', valid_from: null, valid_to: null })) };
    expect(hoursToday([oldMan], NOW, TZ, 45)[0].text).toBe('11:00 AM–2:00 AM');
  });
});

// Christmas 2026 in Broomfield (owner 25 Dec 2026). place_hours of the library (above) and paul-derda-recreation-center; their
// place_hours_exceptions 22-24, 1520 and 13-17, verified_date 2026-12-21, read 25 Dec 2026.
const GUARD = holidayGuardDates('broomfield_co', 'us', undefined, '2026-12-25');
const row = (date: string, opens: string | null, closes: string | null) => ({ date, opens, closes, reason: null, source_url: null, last_verified_at: null });
const CHRISTMAS_PLACES: TodayHoursPlace[] = [
  { ...LIBRARY, verified_date: '2026-12-21', exceptions: [row('2026-12-24', null, null), row('2026-12-25', null, null), row('2026-12-31', '09:00:00', '17:00:00'), row('2027-01-01', null, null)] },
  { slug: 'paul-derda-recreation-center', name: 'Paul Derda Recreation Center', verified_date: '2026-12-21',
    hours: week([[0, '08:00:00', '18:00:00'], [1, '05:00:00', '22:00:00'], [2, '05:00:00', '22:00:00'], [3, '05:00:00', '22:00:00'], [4, '05:00:00', '22:00:00'], [5, '05:00:00', '18:30:00'], [6, '07:00:00', '20:00:00']]),
    exceptions: [row('2026-12-24', null, null), row('2026-12-25', null, null), row('2026-12-26', '08:00:00', '20:00:00'), row('2026-12-31', '11:00:00', '16:00:00'), row('2027-01-01', '11:00:00', '16:00:00')] },
];
const XMAS = new Date('2026-12-25T16:00:00Z'); // 9 AM in Broomfield
const cfg = { minBlocks: 3, requireOpenTonightData: true };
const none: ReadonlySet<string> = new Set();
/** Broomfield as built 25 Dec 2026: forecast and Open tonight every day, hours as the places state them, no meeting, event or incident. */
const outlook = (over: Partial<TodayOutlook> = {}): TodayOutlook => ({
  firstIso: '2026-12-25', weather: true, trafficToday: false, meetingDays: none, eventDays: none, openTonightOn: () => true,
  hoursOn: (iso) => hoursToday(CHRISTMAS_PLACES, XMAS, TZ, 45, false, GUARD, iso).length > 0, ...over,
});
const verdict = (blocksByDay: TodayBlockId[][], over: Partial<Parameters<typeof todayIndexVerdict>[0]> = {}) => todayIndexVerdict({
  townId: 'broomfield_co', cfg, blocksByDay, openTonightHasData: true, todayIso: '2026-12-25', now: XMAS, previous: null, ...over,
});

describe('Christmas Day in Broomfield (owner 25 Dec 2026)', () => {
  it('"Hours today" says "Closed today", it is not hidden', () => {
    expect(hoursToday(CHRISTMAS_PLACES, XMAS, TZ, 45, false, GUARD)).toEqual([
      { slug: 'library', name: 'Mamie Doud Eisenhower Public Library', text: 'Closed today' },
      { slug: 'paul-derda-recreation-center', name: 'Paul Derda Recreation Center', text: 'Closed today' },
    ]);
  });
  it('is indexable, also for a page that is noindex now, and keeps its place in the menu', () => {
    expect(verdict(todayBlocksByDay(outlook()))).toMatchObject({ indexable: true, reason: 'ok', medianBlocks: 3, state: { indexed: true } });
    const page = '<meta name="robots" content="noindex,follow" />';
    expect(pruneNav('<a href="/today/" data-nav-id="today">Today</a>', (h: string) => resolveNavTarget(h, () => page)).html).toContain('/today/');
  });
  it('REGRESSION: with no hours at all on the holiday (what the build saw) the two-block day does not count', () => {
    const days = todayBlocksByDay(outlook({ hoursOn: (iso) => iso !== '2026-12-25' }));
    expect(days[0]).toEqual(['weather', 'openTonight']); // under the old rule: too-few-blocks, noindex
    expect(verdict(days)).toMatchObject({ indexable: true, medianBlocks: 3 });
  });
  it('Glasgow: the operator\'s holiday hours (config/venue-closures/glasgow.json) say closed for The Mitchell Library and Gorbals Library', () => {
    expect(withVenueDays('glasgow', 'The Mitchell Library', []).find((e) => e.date === '2026-12-25')).toMatchObject({ opens: null, closes: null });
    expect(withVenueDays('glasgow', 'Gorbals Library', []).find((e) => e.date === '2026-12-29')).toMatchObject({ opens: '10:00', closes: '20:00' });
    expect(withVenueDays('glasgow', 'Riverside Museum', [])).toEqual([]);
    const own = row('2026-12-25', '10:00:00', '12:00:00'); // EDGE: a stored row wins over the file
    expect(withVenueDays('glasgow', 'Gorbals Library', [own]).filter((e) => e.date === '2026-12-25')).toEqual([own]);
  });
});

describe('todayIndexVerdict: /tonight/\'s median rule (owner 25 Dec 2026)', () => {
  const days = (n: number): TodayBlockId[][] => Array.from({ length: 14 }, () => (['weather', 'hours', 'openTonight'] as TodayBlockId[]).slice(0, n));
  const live = (over = {}) => ({ townId: 'broomfield_co', belowSince: null, belowBuilds: 0, indexed: true, ...over });
  it('one rich day does not carry a thin page', () => {
    expect(verdict([['weather', 'meetings', 'hours', 'events', 'openTonight'], ...days(2).slice(1)])).toMatchObject({ indexable: false, reason: 'too-few-blocks', medianBlocks: 2 });
  });
  it('an indexed page stays at 2.5, a new one does not get in', () => {
    const half = [...days(3).slice(7), ...days(2).slice(7)];
    expect(verdict(half)).toMatchObject({ indexable: false, medianBlocks: 2.5 });
    expect(verdict(half, { previous: live() })).toMatchObject({ indexable: true, reason: 'ok' });
  });
  it('an indexed page below the bar is held for 72 h and 3 builds, also when Open tonight has no data', () => {
    const first = verdict(days(3), { previous: live(), openTonightHasData: false });
    expect(first).toMatchObject({ indexable: true, reason: 'held', state: { belowBuilds: 1, indexed: true } });
    const later = { openTonightHasData: false, previous: { ...first.state, belowBuilds: 2 }, now: new Date(XMAS.getTime() + 73 * 3_600_000) };
    expect(verdict(days(3), later)).toMatchObject({ indexable: false, reason: 'no-open-tonight-data', state: { indexed: false } });
    expect(verdict(days(3), { ...later, openTonightHasData: true })).toMatchObject({ indexable: true, reason: 'ok', state: { belowSince: null } });
  });
  it('noindex before indexFrom, whatever else holds', () => {
    expect(verdict(days(3), { cfg: { ...cfg, indexFrom: '2026-11-19' }, todayIso: '2026-11-18', previous: live() })).toMatchObject({ indexable: false, reason: 'before-index-date' });
  });
});

describe('the live state (the today part of /evening-state.json)', () => {
  // What broomfieldview.com served on 25 Dec 2026, before the today part existed.
  const SERVED = { townId: 'broomfield_co', belowSince: null, belowBuilds: 0, indexed: true };
  const answer = (body: unknown, status = 200) => (async () => new Response(JSON.stringify(body), { status })) as unknown as typeof fetch;
  const read = (f: typeof fetch) => liveTodayState('https://broomfieldview.com', 'broomfield_co', f);
  it('nothing known from a file without the part, or a 404; the part when it is there', async () => {
    expect(await read(answer(SERVED))).toEqual({ ok: true, value: null });
    expect(await read(answer('', 404))).toEqual({ ok: true, value: null });
    const today = { belowSince: null, belowBuilds: 0, indexed: true };
    expect(await read(answer({ ...SERVED, today }))).toEqual({ ok: true, value: { townId: 'broomfield_co', ...today } });
  });
  it('a failed read twice stops the build and writes no verdict', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'today-'));
    const o = { townId: 'broomfield_co', siteUrl: 'https://broomfieldview.com', cfg, blocksByDay: todayBlocksByDay(outlook()), openTonightHasData: true, todayIso: '2026-12-25', now: XMAS, retryMs: 1, dir };
    await expect(todayIndexingForTown({ ...o, fetchImpl: answer('', 403) })).rejects.toThrow(/HTTP 403.*Build stopped/s);
    expect(existsSync(join(dir, '.today-verdict.json'))).toBe(false);
    expect(await todayIndexingForTown({ ...o, fetchImpl: answer(SERVED) })).toMatchObject({ indexable: true });
    expect(JSON.parse(readFileSync(join(dir, '.today-verdict.json'), 'utf8'))).toMatchObject({ townId: 'broomfield_co', indexable: true, state: { indexed: true } });
  });
  it('the build publishes it', () => {
    expect(readFileSync(new URL('../../astro.config.mjs', import.meta.url), 'utf8')).toContain('today: { belowSince, belowBuilds, indexed }');
  });
});

describe('QA build.today-page mirror', () => {
  it('scripts/verify_today_page.mjs checks exactly the towns with SiteConfig.todayPage', () => {
    const src = readFileSync(new URL('../../../scripts/verify_today_page.mjs', import.meta.url), 'utf8');
    const mirror = JSON.parse(src.match(/TODAY_PAGE_TOWNS = (\[[^\]]*\])/)![1].replace(/'/g, '"'));
    expect(mirror).toEqual(ALL_CONFIGS.filter((c) => c.todayPage).map((c) => c.townId));
  });
});
