/** Rows: fixtures/open-sessions-2027-01-01.json, a few of those scrapers/openactive_sessions.py read on 1 Jan 2027 (a Friday). */
import { describe, expect, it } from 'vitest';
import fixture from './fixtures/open-sessions-2027-01-01.json';
import notRunning from '../data/open-sessions/not-running.json';
import { GREATER_MANCHESTER_SESSIONS as CONFIG } from '../config/open-sessions/greater_manchester.gb';
import { MIN_SESSIONS, openSports, priceOf, sessionRows, sportRows, type OpenSession, type SessionSource } from './open-sessions';
import { ALL_CONFIGS } from './site-config';
import { isSectionBuilt } from './sections';
import { resolveStaticGateRedirect } from '../../server/_shared';

const sources = fixture as unknown as SessionSource[];
const at = (today: string) => sessionRows(sources.map((s) => ({ ...s, confirmed_at: `${today}T11:00:00Z` })), CONFIG, today);
const TODAY = '2027-01-01';
const rows = at(TODAY);
const said = (slug: string, list = rows) => sportRows(list, slug).map((r) => [r.venue.name, r.title, r.weekday, r.from, r.price, r.period]);
const session = (id: string) => sources.flatMap((s) => s.rows).find((r) => r.id === id) as OpenSession;

describe('which sessions are shown', () => {
  it("one of Trafford's that was not in the operator's own week is not (Sale, Tuesdays, since 2023)", () => {
    expect(notRunning.ids).toContain('E2CL1300STA0223');
    expect(said('badminton').filter(([v]) => v === 'Sale Leisure Centre')).toEqual([['Sale Leisure Centre', 'Stay Active badminton', 4, '13:30', '£4.15', '']]);
  });
  it('gym, classes, lessons, boxing for fitness and "Invite only" are not', () => {
    const shown = new Set(rows.map((r) => r.id));
    for (const name of ['Gym Session', 'Aqua Aerobics', 'Adult Lessons', 'Hatton Boxing', 'Wellness Walking Football']) {
      const s = sources.flatMap((x) => x.rows as OpenSession[]).find((r) => r.name === name)!;
      expect(shown.has(s.id), name).toBe(false);
    }
  });
  it('only one with a day to come', () => {
    expect(said('open-swim').filter(([v]) => v === 'Saddleworth Pool & Leisure Centre')).toContainEqual(['Saddleworth Pool & Leisure Centre', 'General swim', 2, '15:00', null, '5 Jan']);
    expect(said('open-swim', at('2027-01-06')).some(([, , , , , period]) => period === '5 Jan')).toBe(false);
    expect(said('pickleball')).toContainEqual(['Robin Park Leisure Centre', 'New to pickleball', 4, '11:30', '£22', '7 Jan']);
    expect(said('pickleball', at('2027-01-08')).some(([, title]) => title === 'New to pickleball')).toBe(false);
    expect(said('pickleball')).toContainEqual(['Ashton Leisure Centre', '', 3, '17:00', '£4.50', 'until 17 Feb']);
  });
  it("Oldham's sessions come from its single dates; without them none is shown", () => {
    expect(said('table-tennis')).toHaveLength(3);
    const undated = sources.map((s) => (s.source_id === 'oldham-dates' ? { ...s, rows: [] } : s)); // changed: the dates are gone
    expect(sportRows(sessionRows(undated, CONFIG, TODAY), 'table-tennis')).toEqual([]);
    const off = sources.map((s) => (s.source_id === 'oldham-dates' ? { ...s, rows: s.rows.filter((r) => !('start' in r && r.start === '2027-01-07T13:30')) } : s)); // changed: 7 Jan is off
    expect(sportRows(sessionRows(off, CONFIG, TODAY), 'table-tennis').find((r) => r.weekday === 4)!.off).toEqual(['2027-01-07']);
  });
  it('a feed not read for two weeks is not shown', () => {
    expect(sessionRows(sources, CONFIG, '2027-01-20')).toEqual([]);
  });
});

describe('what a row says', () => {
  it('the same time on many bikes is one session; a start date gives the weekday', () => {
    expect(sportRows(rows, 'disability').filter((r) => r.title === 'Wheels for All cycling')).toHaveLength(1);
    expect(said('badminton')).toContainEqual(['Leigh Leisure Centre', 'No Strings badminton', 1, '14:00', '£6.50', '']);
  });
  it('prices: pounds, one when all are the same, Free only when the text says so', () => {
    expect(priceOf(session('M2AQSS10000926'))).toBe('£6.30, concession £3.15, junior £3.25');
    expect(priceOf(session('U6CLCMB12000824'))).toBe('£11, concession and junior £8.95');
    expect(priceOf(session('RPL8CFT16001126'))).toBe('Free');
    expect(priceOf(session('COM3CMP11000926'))).toBeNull();
  });
  it('a park is named from the text', () => {
    expect(said('pickleball')).toContainEqual(['Mesnes Park', 'In the park', 4, '13:00', null, '']);
  });
});

describe('the pages', () => {
  it(`a sport has one from ${MIN_SESSIONS} sessions`, () => {
    const open = openSports(rows).map((x) => x.sport.slug);
    expect(open).toContain('badminton');
    expect(open).not.toContain('table-tennis');
    expect(openSports(rows).every((x) => x.n >= 5)).toBe(true);
  });
  it('every centre has a borough that is one of the ten, and a link', () => {
    const town = ALL_CONFIGS.find((c) => c.openSessions)!;
    const slugs = town.areas!.list.map((a) => a.slug);
    for (const v of Object.values(CONFIG.venues)) expect(slugs).toContain(v.borough);
    expect(Object.values(CONFIG.venues).filter((v) => !v.href?.startsWith('https://')).map((v) => v.name)).toEqual(['Debdale Outdoor Centre']); // GLL's: no link (owner 2 Jan 2027)
  });
  it('only Greater Manchester has them, and its /sports/ is built', () => {
    expect(ALL_CONFIGS.filter((c) => c.openSessions).map((c) => c.townId)).toEqual(['greater_manchester']);
    expect(isSectionBuilt('sports', ALL_CONFIGS.find((c) => c.openSessions)!)).toBe(true);
    expect(resolveStaticGateRedirect('/sports/', 'greater_manchester')).toBeNull(); // the Worker sent it home on 1 Jan 2027
  });
});
