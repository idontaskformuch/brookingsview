/** Times that overlap, a holiday's times, places and prices (owner 1 Jan 2027). Rows: fixtures/open-sessions-clashes-2027-01-01.json, as
 *  scrapers/openactive_sessions.py stored them on 1 Jan 2027: the swims of Ashton and Howe Bridge, Scotman's Flash, Wigan's pickleball and Wheels for All. */
import { beforeAll, describe, expect, it, vi } from 'vitest';
import fixture from './fixtures/open-sessions-clashes-2027-01-01.json';
import { GREATER_MANCHESTER_SESSIONS as CONFIG } from '../config/open-sessions/greater_manchester.gb';
import { clashes, joinRuns, OPEN_SPORTS, sessionRows, sportRows, weekly, type SessionSource } from './open-sessions';
import { timeLabel } from './front-page';

const at = (today: string) => sessionRows((fixture as unknown as SessionSource[]).map((s) => ({ ...s, confirmed_at: `${today}T11:00:00Z` })), CONFIG, today);
const rows = at('2027-01-01');
const swims = (venue: string, title: string, weekday: number, list = rows) => sportRows(list, 'open-swim').filter((r) => r.venue.name === venue && r.title === title && r.weekday === weekday);
const said = (list: typeof rows) => list.map((r) => [r.vary ? 'vary' : `${r.from}-${r.to}`, r.period, r.off.join()]).sort();
const HB = 'Howe Bridge Leisure Centre', ASHTON = 'Ashton Leisure Centre';

describe('times that overlap', () => {
  it('none is shown, on any day of the holiday and after it', () => {
    for (const day of ['2026-12-28', '2027-01-01', '2027-01-04', '2027-01-06', '2027-02-27', '2027-03-06']) expect(clashes(at(day)), day).toEqual([]);
  });
  it("Ashton's two Sunday timetables: the overlapping ones become one \"times vary\", the others stay", () => {
    expect(said(swims(ASHTON, 'Fun and floats', 0))).toEqual([['08:30-09:30', '', ''], ['13:30-14:30', '', ''], ['14:30-15:30', '', ''], ['vary', '', '']]);
    expect(said(swims(HB, 'General swim', 4))).toContainEqual(['vary', '', '']);
  });
  it('pickleball at Leigh, £4.50 and £6.50: no time and no price', () => {
    const r = sportRows(rows, 'pickleball').filter((x) => x.venue.name === 'Leigh Leisure Centre' && x.weekday === 1);
    expect(r.map((x) => [x.vary, x.price])).toEqual([[true, null]]);
  });
});

describe("a holiday's times", () => {
  it('take the place of the usual ones they overlap, that day only; the others stay', () => {
    expect(said(swims(HB, 'General swim', 1))).toEqual([
      ['08:45-09:45', '', '2027-01-04'], ['09:00-10:00', '4 Jan', ''], ['09:45-10:45', '', '2027-01-04'], ['10:00-11:00', '4 Jan', ''], ['10:45-11:45', '', '2027-01-04'],
      ['11:00-12:00', '4 Jan', ''], ['12:00-13:00', '', ''], ['18:00-19:00', '', ''], ['vary', '4 Jan', '']]);
  });
  it('are gone the day after', () => {
    expect(said(swims(HB, 'General swim', 1, at('2027-01-05')))).toEqual(['08:45-09:45', '09:45-10:45', '10:45-11:45', '12:00-13:00', '18:00-19:00'].map((t) => [t, '', '']));
  });
  it('are not counted as sessions a week', () => {
    expect(weekly(swims(HB, 'General swim', 1))).toBe(5);
  });
});

describe('places and prices', () => {
  it('Wheels for All is where the trust says, by day and time; a session with no known place is not shown', () => {
    const where = sportRows(rows, 'disability').filter((r) => r.title === 'Wheels for All cycling').map((r) => `${r.weekday} ${r.from} ${r.venue.name}`).sort();
    expect(where).toEqual(['2 14:30 Robin Park Arena', '2 15:00 Robin Park Arena', '2 15:30 Robin Park Arena', '4 10:30 Leigh Harriers Athletics Track', '4 11:00 Leigh Harriers Athletics Track',
      '4 11:30 Leigh Harriers Athletics Track', '4 12:00 Leigh Harriers Athletics Track', '4 17:30 Robin Park Arena', '4 18:00 Robin Park Arena']);
    expect(rows.some((r) => r.id === 'COM4CPB19001126')).toBe(false);
  });
  it("women's walking football at Urmston has no price", () => {
    expect(sportRows(rows, 'walking-football').find((r) => r.id === 'U3CLWWF19000123')!.price).toBeNull();
  });
});

describe('the page', () => {
  let openSportHtml: typeof import('./open-sessions-page.gb').openSportHtml;
  beforeAll(async () => {
    vi.resetModules();
    vi.stubEnv('SITE_CITY', 'greater_manchester');
    ({ openSportHtml } = await import('./open-sessions-page.gb'));
    return () => vi.unstubAllEnvs();
  }, 60_000);
  const html = (slug: string) => openSportHtml(OPEN_SPORTS.find((s) => s.slug === slug)!, sportRows(rows, slug));
  it('times that follow on each other are one on the swimming page', () => {
    expect(joinRuns(swims(ASHTON, 'Fun and floats', 0)).filter((r) => !r.vary).map((r) => `${r.from}-${r.to}`)).toEqual(['08:30-09:30', '13:30-15:30']);
  });
  it('one borough is named in the heading; a centre has a link at the top of the swimming page', () => {
    expect(html('pickleball')).toContain('<h1>Pickleball in Wigan</h1>');
    expect(html('open-swim')).toContain('href="#howe-bridge-leisure-centre"');
    expect(html('open-swim')).toContain('id="howe-bridge-leisure-centre"');
    expect(html('open-swim')).toContain('Times vary, see Details');
    expect(html('open-swim') + html('disability')).not.toContain('Place: see Details');
  });
  it('the front page says 6pm in a British town', () => {
    expect(timeLabel('2027-01-02T18:00:00Z', 'Europe/London', 'en-GB')).toBe('6pm'); // Jack Whitehall, Co-op Live
  });
});
