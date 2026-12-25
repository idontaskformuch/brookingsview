/** One start time for a show on every page, and a folded /whats-on/ row with its day's times (owner 26 Dec 2026). Rows: Òran Mór, Glasgow
 *  (fixtures/register-tm-same-show-2026-12-25.json), Broomfield (fixtures/tm-marquee-horizon-2026-12-25.json).
 *  QA data.one-start-time, build.folded-row-times. */
import { describe, expect, it } from 'vitest';
import fixture from './fixtures/register-tm-same-show-2026-12-25.json';
import denver from './fixtures/tm-marquee-horizon-2026-12-25.json';
import type { RegisterRow } from './evening-items';
import { rowFromRun, rowEnvFor } from './event-row';
import { withRegisterTimes } from './register-times';
import { groupRepeatSlots, normalizeTicketmasterRaw, type RawTicketmasterEvent, type TicketmasterFeedItem } from './ticketmaster';
import { collapseSeriesRows } from './whats-on';

const NOW = new Date('2026-12-25T17:00:00Z');
const GLASGOW = { townId: 'glasgow', cityName: 'Glasgow', timezone: 'Europe/London' };
const raw = (rows: unknown) => normalizeTicketmasterRaw(rows as RawTicketmasterEvent[]);
const register = fixture.register as unknown as RegisterRow[];
const at = (items: TicketmasterFeedItem[], day: string, word: string) => items.filter((i) => i.ticketmasterEvent.localDate === day && i.ticketmasterEvent.title.includes(word))
  .map((i) => [i.occurs_at, i.ticketmasterEvent.localTime]);

describe('withRegisterTimes: the listing itself has the start', () => {
  const items = withRegisterTimes(raw(fixture.ticketmaster), register, GLASGOW, NOW);
  it('Bahookie, 30 Dec: 21:00, not the doors at 19:30', () => {
    expect(at(raw(fixture.ticketmaster), '2026-12-30', 'Bahookie')).toEqual([['2026-12-30T19:30:00Z', '19:30:00']]);
    expect(at(items, '2026-12-30', 'Bahookie')).toEqual([['2026-12-30T21:00:00Z', '21:00:00']]);
  });
  it("It's A Wonderful Life: 26 Dec 16:45 (row 432), the other days Ticketmaster's 19:45 stands over the register's 19:00", () => {
    // Row 432 as corrected on 25 Dec 2026; the fixture was read before it.
    const row432 = { ...register.find((r) => r.onDate === '2026-12-27')!, onDate: '2026-12-26', times: ['16:45'] };
    const fixed = withRegisterTimes(raw(fixture.ticketmaster), [...register, row432], GLASGOW, NOW);
    expect(at(fixed, '2026-12-26', 'Wonderful')).toEqual([['2026-12-26T16:45:00Z', '16:45:00']]);
    expect(at(fixed, '2026-12-28', 'Wonderful')).toEqual([['2026-12-28T19:45:00Z', '19:45:00']]);
  });
  it('nothing else changes, no listing goes, two shows a day stay two', () => {
    const before = raw([...fixture.ticketmaster, ...fixture.panto]);
    const after = withRegisterTimes(before, register, GLASGOW, NOW);
    expect(after).toHaveLength(before.length);
    expect(after.filter((i, n) => i !== before[n]).map((i) => i.ticketmasterEvent.title)).toEqual([expect.stringContaining('Bahookie')]);
    expect(at(after, '2026-12-27', 'Partick Cross').map(([, t]) => t)).toEqual(['12:00:00', '14:00:00']);
  });
});

describe('rowFromRun: a folded row as on /events/', () => {
  const uk = rowEnvFor({ timezone: 'Europe/London', cityName: 'Glasgow', country: 'gb' }, NOW);
  const us = rowEnvFor({ timezone: 'America/Denver', cityName: 'Broomfield', country: 'us' }, NOW);
  const folded = (items: TicketmasterFeedItem[], title: string, env: typeof uk) => {
    const r = collapseSeriesRows(items).find((x) => x.primary.ticketmasterEvent.title === title)!;
    const row = rowFromRun(r.primary, r.members, env);
    return [row.time, row.extra[0]];
  };
  it('the panto: 12pm & 2pm, 6 dates', () => {
    expect(folded(raw(fixture.panto), 'Òran Mór Christmas Panto: The Wonderful Wizard of Partick Cross', uk)).toEqual(['12pm & 2pm', '6 dates, 27 Dec – 3 Jan']);
  });
  it('PRCA Pro Rodeo: the times of its first day; one day at a time as the days pass', () => {
    const rows = raw(denver.towns.broomfield_co);
    expect(folded(rows, 'PRCA Pro Rodeo', us)).toEqual(['7 PM', '10 dates, Jan 14–23']);
    expect(folded(rows.filter((i) => i.ticketmasterEvent.localDate! >= '2027-01-16'), 'PRCA Pro Rodeo', us)).toEqual(['11 AM, 3:30 PM & 8 PM', '8 dates, Jan 16–23']);
  });
  it('a big city\'s grouped listing (groupRepeatSlots) says the same', () => {
    const [item] = groupRepeatSlots(raw(fixture.panto));
    expect(rowFromRun(item, [item], uk)).toMatchObject({ time: '12pm & 2pm', extra: ['6 dates, 27 Dec – 3 Jan'] });
  });
  it('a single show is unchanged', () => {
    const [item] = raw(fixture.ticketmaster).filter((i) => i.ticketmasterEvent.title.includes('Bahookie'));
    expect(rowFromRun(item, [item], uk)).toMatchObject({ time: '7:30pm', extra: [] });
  });
});
