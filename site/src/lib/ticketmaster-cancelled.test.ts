/** A listing Ticketmaster marks cancelled is shown nowhere (owner 23 Dec 2026), on real rows (fixtures/tm-cancelled-2026-12-23.json). */
import { describe, expect, it } from 'vitest';
import fixture from './fixtures/tm-cancelled-2026-12-23.json';
import { groupRepeatSlots, isCancelledListing, normalizeTicketmasterEvent, normalizeTicketmasterRaw, type RawTicketmasterEvent } from './ticketmaster';
import { buildTicketmasterListJsonLd } from './ticketmaster-jsonld';

const raw = fixture.rows.map((r) => r.raw) as unknown as RawTicketmasterEvent[];
const status = (r: RawTicketmasterEvent) => r.dates?.status?.code;
const items = normalizeTicketmasterRaw(raw, { includeSports: true });
const cancelled = raw.filter((r) => status(r) === 'cancelled');

describe('cancelled Ticketmaster listings', () => {
  it('are dropped in every town; every other row stays', () => {
    expect(new Set(fixture.rows.filter((r) => r.raw.dates.status.code === 'cancelled').map((r) => r.town)).size).toBe(4);
    expect(items.map((i) => i.ticketmasterEvent.id).sort()).toEqual(raw.filter((r) => status(r) !== 'cancelled').map((r) => r.id).sort());
  });
  it('a run keeps its other dates and never counts or shows the cancelled ones', () => {
    const king = (list: typeof items) => list.filter((i) => /Lion King/.test(i.ticketmasterEvent.title));
    const [group] = king(groupRepeatSlots(items));
    const on = raw.filter((r) => /Lion King/.test(r.name) && status(r) === 'onsale');
    expect(cancelled.filter((r) => /Lion King/.test(r.name)).length).toBe(2);
    expect(group.ticketmasterEvent.run?.slots ?? 1).toBe(on.length);
    expect(on.map((r) => r.id)).toContain(group.ticketmasterEvent.id);
  });
  it('are not in the JSON-LD', () => {
    // Jack Whitehall (OVO Hydro, 14 Jan 2027) is a listed Event without the filter.
    const ld = (list: typeof items) => JSON.stringify(buildTicketmasterListJsonLd(list, 'https://example.org/whats-on/', new Date('2027-01-10T12:00:00Z')) ?? {});
    const jack = cancelled.find((r) => /Jack Whitehall/.test(r.name))!;
    expect(ld(raw.map(normalizeTicketmasterEvent))).toContain(jack.url!);
    for (const r of cancelled) expect(ld(items)).not.toContain(r.url!);
  });
  it('the status decides, not the title; rescheduled is shown as before', () => {
    expect(items.some((i) => /Promise Not To Cancel/.test(i.ticketmasterEvent.title))).toBe(true);
    const toby = raw.find((r) => status(r) === 'rescheduled')!;
    expect(isCancelledListing(toby)).toBe(false);
    expect(items.some((i) => i.ticketmasterEvent.id === toby.id)).toBe(true);
  });
});
