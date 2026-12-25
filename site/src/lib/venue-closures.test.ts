/** QA data.program-at-closed-venue (owner 25 Dec 2026): /s/event-series-7051366276818077/ (Arts & Crafts Club, Riddrie Library) stood on
 *  Sat 26 Dec 14:00 on the front page, /this-weekend/ and its own page while the library was closed. Rows: stories + events read live
 *  25 Dec 2026; hours: evidence glasgow-closures-2026-12-25/libraries.html. */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import data from '../config/venue-closures/glasgow.json';
import { hasVenueClosures, venueClosedAt, venueClosedLine } from './venue-closures';
import { storyFacts } from './story-facts';

const TZ = 'Europe/London';
const closed = (venue: string, at: string) => venueClosedAt('glasgow', venue, at, TZ);

describe('venueClosedAt', () => {
  it('closed days: Riddrie 26 and 28 Dec and 4 Jan, Barmulloch 26 Dec and 2 Jan', () => {
    for (const [v, at] of [
      ['Riddrie Library', '2026-12-26T14:00:00Z'], ['Riddrie Library', '2026-12-28T15:15:00Z'], ['Riddrie Library', '2027-01-04T15:15:00Z'],
      ['Barmulloch Library', '2026-12-26T14:00:00Z'], ['Barmulloch Library', '2027-01-02T14:00:00Z'],
    ]) expect(closed(v, at), `${v} ${at}`).toBe(true);
  });
  it('a day with short hours: Knitting Fun at 6pm on 31 Dec, when Bridgeton shuts at 1:30pm', () => {
    expect(closed('Bridgeton Library', '2026-12-31T18:00:00Z')).toBe(true);
    expect(closed('Bridgeton Library', '2026-12-31T13:29:00Z')).toBe(false);
    expect(closed('Bridgeton Library', '2026-12-31T13:30:00Z')).toBe(true);
  });
  it('the source writes "Library at The Bridge" on the program and "Library at the Bridge" on the hours page', () => {
    expect(closed('Library at The Bridge', '2026-12-31T14:00:00Z')).toBe(true);
  });
  it('open: Shettleston Tue 29 Dec 6pm (10am to 8pm), Riddrie 11 Jan, Kelvin Hall 30 Dec without a time', () => {
    expect(closed('Shettleston Library', '2026-12-29T18:00:00Z')).toBe(false);
    expect(closed('Riddrie Library', '2027-01-11T15:15:00Z')).toBe(false);
    expect(closed('Kelvin Hall', '2026-12-30T00:00:00Z')).toBe(false);
  });
  it('an unknown venue, no venue or another town is never called closed', () => {
    expect(closed('SWG3', '2026-12-25T19:00:00Z')).toBe(false);
    expect(venueClosedAt('glasgow', null, '2026-12-25T19:00:00Z', TZ)).toBe(false);
    expect(hasVenueClosures('broomfield_co')).toBe(false);
  });
  it('every venue has every day of 24 Dec to 4 Jan the source gives, and all are shut on 25-26 Dec and 1-2 Jan', () => {
    for (const [name, days] of Object.entries(data.venues) as [string, Record<string, string[] | null>][]) {
      for (const d of ['2026-12-25', '2026-12-26', '2027-01-01', '2027-01-02']) expect(days[d], `${name} ${d}`).toBeNull();
      if (name !== 'Kelvin Hall') expect(Object.keys(days), name).toHaveLength(12);
    }
  });
});

describe("the program's own page", () => {
  it('says when the building is closed, only the days still ahead', () => {
    expect(venueClosedLine('glasgow', 'Riddrie Library', '2026-12-25')).toBe('Closed 25 to 28 December and 1 to 4 January.');
    expect(venueClosedLine('glasgow', 'Riddrie Library', '2026-12-29')).toBe('Closed 1 to 4 January.');
    expect(venueClosedLine('glasgow', 'Library at The Bridge', '2026-12-25')).toBe('Closed 25 December to 4 January.');
    expect(venueClosedLine('glasgow', 'Riddrie Library', '2027-01-05')).toBeNull();
  });
  it('the facts: Mondays, 3.15pm, the next date and the closed days', () => {
    const rows = storyFacts({
      source_type: 'event', source_url: 'https://www.glasgowlife.org.uk/event/2/arts-crafts-club', is_recurring_series: true,
      meta: { when: 'Every week on Monday from 23rd Apr 2026 until 17th Dec 2027, 3:15pm', venue: 'Riddrie Library', cost: 'Free' },
    } as Parameters<typeof storyFacts>[0], {
      whenText: '', seriesTime: '3.15pm', nextText: 'Mon, 11 January', closedLine: 'Closed 25 to 28 December and 1 to 4 January.',
    });
    expect(rows.map((r) => [r.label, r.text])).toEqual([
      ['When', 'Every week on Monday'], ['Time', '3.15pm'], ['Next', 'Mon, 11 January'], ['Where', 'Riddrie Library'],
      ['Holidays', 'Closed 25 to 28 December and 1 to 4 January.'], ['Cost', 'Free'],
    ]);
  });
  it('shows neither the day nor the clock of a date on which the building is closed', () => {
    const page = readFileSync(new URL('../pages/s/[slug].astro', import.meta.url), 'utf8');
    expect(page).toContain('const when = hasByline || closedThen ? null');
    expect(page).toContain('story.is_recurring_series && !closedThen ? seriesClockText');
    expect(page).toContain('const pageTitle = closedThen ? story.title');
  });
});

describe('every list query', () => {
  it('db.ts: only getAllStories (which builds the pages) reads frozenHidden; every list reads listHidden', () => {
    const db = readFileSync(new URL('./db.ts', import.meta.url), 'utf8');
    const users = db.split(/\nexport (?:async )?function /).filter((f) => f.includes('const hidden = await frozenHidden()')).map((f) => f.slice(0, f.indexOf('(')));
    expect(users).toEqual(['getAllStories']);
    expect(db.split('const hidden = await listHidden()').length - 1).toBeGreaterThanOrEqual(10);
  });
});
