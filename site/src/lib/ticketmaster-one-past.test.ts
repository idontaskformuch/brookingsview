/** A show at one minute past the hour starts on the hour; a game keeps its own minute (owner 25 Dec 2026). QA data.one-past-the-hour. */
import { describe, expect, it } from 'vitest';
import fixture from './fixtures/tm-one-past-2026-12-25.json';
import { normalizeTicketmasterRaw, type RawTicketmasterEvent } from './ticketmaster';

const rows = fixture.rows as unknown as RawTicketmasterEvent[];
const starts = (raw: RawTicketmasterEvent[]) => normalizeTicketmasterRaw(raw, { includeSports: true })
  .map((i) => [i.ticketmasterEvent.id, i.ticketmasterEvent.localTime, i.occurs_at]);

describe('one minute past the hour', () => {
  it('STS9 is at 8 PM and Yohay Sponder at 7 PM, clock and instant; the games keep 19:07, 18:07 and 17:08', () => {
    expect(starts(rows)).toEqual([
      ['Z7r9jZ1AA7t7J', '19:07:00', '2027-01-09T01:07:00Z'], ['Z7r9jZ1AA7t7E', '18:07:00', '2027-01-10T00:07:00Z'],
      ['Z7r9jZ1AAeaq3', '20:00:00', '2027-01-30T03:00:00Z'], ['Z7r9jZ1AAeaqK', '20:00:00', '2027-01-31T03:00:00Z'],
      ['Z7r9jZ1AA73vP', '19:00:00', '2027-02-22T01:00:00Z'], ['Z7r9jZ1AA70fO', '17:08:00', '2027-07-26T00:08:00Z'],
    ]);
  });
  it('a game at 19:01 and a show at 18:59 are left alone', () => {
    // EDGE (localTime changed on Augustana's row of 8 Jan and on Yohay Sponder's)
    const at = (id: string, localTime: string) => { const r = rows.find((x) => x.id === id)!; return { ...r, dates: { ...r.dates, start: { ...r.dates!.start, localTime } } }; };
    expect(starts([at('Z7r9jZ1AA7t7J', '19:01:00'), at('Z7r9jZ1AA73vP', '18:59:00')]).map((s) => s[1])).toEqual(['19:01:00', '18:59:00']);
  });
});
