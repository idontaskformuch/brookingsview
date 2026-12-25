/** Owner 19 Dec (second message, .claude/specs/chicago-a9-plan.md "Owner tasks 19 Dec"): the same title under two venue ids at one place
 *  is ONE listing (same rule as the title fold: points within ~100 m, or venue name + street + postcode). Rows verbatim from tm_events
 *  (fixtures/tm-chicago-bartersville-2026-12-19.json: first + last date on each venue id of "Reunion in Bartersville"); the edge case
 *  changes one field and says so. */
import { describe, expect, it } from 'vitest';
import fixture from './fixtures/tm-chicago-bartersville-2026-12-19.json';
import { groupRepeatSlots, normalizeTicketmasterEvent, normalizeTicketmasterRaw, type RawTicketmasterEvent } from './ticketmaster';

const raw = fixture.events as unknown as RawTicketmasterEvent[];
// The rows before withoutDoubleListings: what these tests are about is the series merge.
const items = raw.map(normalizeTicketmasterEvent);

describe('same title, two venue ids, one place = one listing', () => {
  it('Chicago Shakespeare Theater (ZFr9jZFvkk) + The Yard at Chicago Shakespeare (Z7r9jZadzo), same point: 1 listing, 4 slots', () => {
    expect(new Set(items.map((i) => i.ticketmasterEvent.venueId))).toEqual(new Set(['ZFr9jZFvkk', 'Z7r9jZadzo']));
    const g = groupRepeatSlots(items);
    expect(g).toHaveLength(1);
    expect(g[0].ticketmasterEvent.title).toBe('Reunion in Bartersville');
    expect(g[0].ticketmasterEvent.run).toMatchObject({ slots: 4, days: 2, lastLocalDate: '2027-05-09' });
    expect(g[0].ticketmasterEvent.localDate).toBe('2027-04-11');
  });

  it('the four rows are two performances, each sold under both ids: two listings from the list step (owner 25 Dec 2026)', () => {
    expect(groupRepeatSlots(normalizeTicketmasterRaw(raw, { includeSports: true }))[0].ticketmasterEvent.run).toMatchObject({ slots: 2, days: 2 });
  });

  it('EDGE (one field changed: venueLatitude of The Yard rows, +0.01 = ~1.1 km): another place stays its own listing', () => {
    const moved = items.map((i) => i.ticketmasterEvent.venueId === 'Z7r9jZadzo'
      ? { ...i, ticketmasterEvent: { ...i.ticketmasterEvent, venueLatitude: i.ticketmasterEvent.venueLatitude! + 0.01 } } : i);
    const g = groupRepeatSlots(moved);
    expect(g).toHaveLength(2);
    expect(g.map((i) => i.ticketmasterEvent.run!.slots)).toEqual([2, 2]);
  });
});
