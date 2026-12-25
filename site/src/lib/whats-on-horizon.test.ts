/** /whats-on/ outside Chicago (owner 25 Dec 2026): no marquee card for a show months ahead, nothing gone from the page for it, and the National
 *  Western Stock Show under its own name. Rows: stored tm_events (fixtures/tm-marquee-horizon-2026-12-25.json, read 25 Dec 2026). Each block
 *  fails on the code before. QA build.marquee-horizon, build.title-own-date. */
import { describe, expect, it } from 'vitest';
import fixture from './fixtures/tm-marquee-horizon-2026-12-25.json';
import { normalizeTicketmasterRaw, type RawTicketmasterEvent } from './ticketmaster';
import { withEventName, withoutOwnDate } from './ticketmaster-titles';
import { alsoOnShown, collapseSeriesRows, dropEnded, MARQUEE_SIZE, rankTicketmasterEvents, splitMarquee, type MarqueeSplit } from './whats-on';

const raw = fixture.towns as unknown as Record<string, RawTicketmasterEvent[]>;
const now = new Date('2026-12-25T15:30:00Z');
const DAYS: Record<string, number> = { brookings_sd: 60, broomfield_co: 60, glasgow: 30 };
const TOWNS = Object.keys(DAYS);

function page(town: string) {
  const window = { now, days: DAYS[town] };
  const ranked = rankTicketmasterEvents(dropEnded(normalizeTicketmasterRaw(raw[town]), now), town);
  const shown = (s: MarqueeSplit) => alsoOnShown(collapseSeriesRows(s.alsoOn), s.gaveUpCard, window);
  const before = splitMarquee(ranked), after = splitMarquee(ranked, MARQUEE_SIZE, window);
  return { window, before, after, rowsBefore: shown(before), rows: shown(after) };
}
const cards = (s: MarqueeSplit) => s.marquee.map((m) => m.primary.ticketmasterEvent.title).join(' / ');

describe('the marquee looks 60 days ahead in the US, 30 in Glasgow', () => {
  it.each(TOWNS)('%s: every card is within the limit, one per venue, in date order', (town) => {
    const { after, window } = page(town);
    const starts = after.marquee.map((m) => m.primary.occurs_at!);
    expect(starts.length).toBeGreaterThan(0);
    expect(starts.length).toBeLessThanOrEqual(MARQUEE_SIZE);
    for (const s of starts) expect(Date.parse(s)).toBeLessThanOrEqual(now.getTime() + window.days * 86_400_000);
    expect(starts).toEqual([...starts].sort());
  });
  it.each([
    ['broomfield_co', ['Luke Combs', 'Nora En Pure']],
    ['glasgow', ['Oasis Live', 'Alex Warren', 'Noah Kahan']],
    ['brookings_sd', ['Night Ranger', 'Dear Evan Hansen']],
  ])('%s: the far ones have no card and are under "Also on"', (town, names) => {
    const { before, after, rows } = page(town);
    for (const name of names) {
      expect(cards(before)).toContain(name);
      expect(cards(after)).not.toContain(name);
      expect(rows.map((r) => r.primary.ticketmasterEvent.title).join(' / ')).toContain(name);
    }
  });
  it.each(TOWNS)('%s: nothing the page showed is gone', (town) => {
    const { before, after, rowsBefore, rows } = page(town);
    const ids = (s: MarqueeSplit, r: typeof rows) => [...s.marquee, ...r].flatMap((x) => x.members.map((m) => m.ticketmasterEvent.id));
    const has = new Set(ids(after, rows));
    expect(ids(before, rowsBefore).filter((id) => !has.has(id))).toEqual([]);
  });
  it('Brookings: Garth Brooks, who gave up a card to the venue\'s first show, is still listed; fewer than six cards is fine', () => {
    const { after, rows } = page('brookings_sd');
    expect(rows.map((r) => r.primary.ticketmasterEvent.title).join()).toContain('Garth Brooks');
    expect(after.marquee.length).toBeLessThan(MARQUEE_SIZE);
  });
});

describe('the National Western Stock Show, Denver, 9 to 24 January', () => {
  const rows = () => collapseSeriesRows(normalizeTicketmasterRaw(raw.broomfield_co));
  it('Grounds Admission: the event\'s name, one row for its days; the free day keeps its own', () => {
    const grounds = rows().filter((r) => /Grounds Admission/.test(r.primary.ticketmasterEvent.title));
    expect(grounds.map((r) => [r.primary.ticketmasterEvent.title, r.members.length, r.members[0].ticketmasterEvent.localDate, r.members.at(-1)!.ticketmasterEvent.localDate])).toEqual([
      ['National Western Stock Show: Grounds Admission', 15, '2027-01-09', '2027-01-24'],
      ['National Western Stock Show: Grounds Admission - Free Day', 1, '2027-01-12', '2027-01-12'],
    ]);
  });
  it('no title repeats the row\'s date or time', () => {
    const titles = rows().map((r) => r.primary.ticketmasterEvent.title);
    expect(titles.filter((t) => /\bJan\. \d/.test(t))).toEqual([]);
    expect(titles).toEqual(expect.arrayContaining(['CO v the World Rodeo Semi-Final 1', 'CO v the World Rodeo Finals', 'Mexican Rodeo Extravaganza', 'PRCA Pro Rodeo', 'PRCA Pro Rodeo Finals']));
  });
  it('a date or time that is not the listing\'s own stays', () => {
    const t = 'PRCA Pro Rodeo - Thur. Jan. 14 7pm'; // G5vzZ_owLvIK5, 2027-01-14 19:00
    expect(withoutOwnDate(t, '2027-01-14', '19:00:00')).toBe('PRCA Pro Rodeo');
    expect(withoutOwnDate(t, '2027-01-15', '19:00:00')).toBe(t); // EDGE (localDate changed)
    expect(withoutOwnDate(t, '2027-01-14', '13:30:00')).toBe(t); // EDGE (localTime changed)
    expect(withoutOwnDate('Dinosaur Adventure - Denver, CO Jan 2027', '2027-01-16', '09:00:00')).toBe('Dinosaur Adventure - Denver, CO Jan 2027');
  });
  it('without an event name nothing is put before it', () => {
    expect(withEventName('Grounds Admission', null)).toBe('Grounds Admission'); // EDGE (attraction left out)
  });
});
