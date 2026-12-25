/** One show in both the venue register and Ticketmaster is one row, with the start and not the doors (owner 25 Dec 2026). Rows: Òran Mór,
 *  fixtures/register-tm-same-show-2026-12-25.json. Fails on the code before. QA data.register-tm-one-row. */
import { describe, expect, it } from 'vitest';
import fixture from './fixtures/register-tm-same-show-2026-12-25.json';
import { buildEveningEntries, showTitleKey, type RegisterRow } from './evening-items';
import { normalizeTicketmasterRaw, type RawTicketmasterEvent } from './ticketmaster';

const TZ = 'Europe/London';
const register = fixture.register as unknown as RegisterRow[];
const ticketmaster = normalizeTicketmasterRaw(fixture.ticketmaster as unknown as RawTicketmasterEvent[]);
const rows = (reg = register, tm = ticketmaster) => buildEveningEntries({
  feed: [], register: reg, ticketmaster: tm, now: new Date('2026-12-25T17:00:00Z'), timezone: TZ, checked: '2026-12-25', cityName: 'Glasgow', townId: 'glasgow',
  ticketmasterMaxMiles: 15,
}).map((e) => ({ day: e.start.slice(0, 10), at: e.start.slice(11, 16), title: e.title, source: e.source }));
const on = (list: ReturnType<typeof rows>, day: string, word: string) => list.filter((r) => r.day === day && r.title.includes(word)).map((r) => [r.at, r.source]);

describe('a show in the register and at Ticketmaster', () => {
  it("It's A Wonderful Life: one row a day, 19:45, never 19:00", () => {
    for (const day of ['2026-12-27', '2026-12-28', '2026-12-29', '2026-12-30']) expect(on(rows(), day, 'Wonderful'), day).toEqual([['19:45', 'ticketmaster']]);
  });
  it('Bahookie, 30 Dec: the later of the two times', () => {
    expect(on(rows(), '2026-12-30', 'Bahookie')).toEqual([['21:00', 'ticketmaster']]);
  });
  it('Hogmanay: two parties at one venue stay two; "Fonn Mor" and "Fonn Mór" are one', () => {
    expect(on(rows(), '2026-12-31', 'Hogmanay').map(([at]) => at)).toEqual(['21:00', '22:30']);
    expect(showTitleKey('Hogmanay in Main Bar & Fonn Mór')).toBe(showTitleKey('Hogmanay in Main Bar & Fonn Mor'));
  });
  it('a day Ticketmaster does not list keeps the register\'s row', () => {
    // EDGE (Ticketmaster's row of 28 Dec left out)
    const tm = ticketmaster.filter((i) => i.ticketmasterEvent.localDate !== '2026-12-28');
    expect(on(rows(register, tm), '2026-12-28', 'Wonderful')).toEqual([['19:00', 'register']]);
  });
  it('another venue the same day is another show', () => {
    // EDGE (venueName changed on row 433)
    const reg = register.map((r) => ((r as unknown as { id: number }).id === 433 ? { ...r, venueName: 'Cottiers' } : r));
    expect(on(rows(reg), '2026-12-27', 'Wonderful')).toEqual([['19:00', 'register'], ['19:45', 'ticketmaster']]);
  });
});
