/** Ticketmaster's own status (owner 23 Dec 2026): cancelled = shown nowhere, postponed = hidden until there is a new date, rescheduled =
 *  "New date". On real rows (fixtures/tm-cancelled-2026-12-23.json). */
import { describe, expect, it } from 'vitest';
import fixture from './fixtures/tm-cancelled-2026-12-23.json';
import { groupRepeatSlots, isOffListing, normalizeTicketmasterEvent, normalizeTicketmasterRaw, type RawTicketmasterEvent } from './ticketmaster';
import { buildTicketmasterEventJsonLd, buildTicketmasterListJsonLd } from './ticketmaster-jsonld';
import { rowEnvFor, rowFromFeedItem, rowFromTicketmaster } from './event-row';
import { buildEveningEntries } from './evening-items';
import { eveningRow } from './evening-rows';

const raw = fixture.rows.map((r) => r.raw) as unknown as RawTicketmasterEvent[];
const status = (r: RawTicketmasterEvent) => r.dates?.status?.code;
const items = normalizeTicketmasterRaw(raw, { includeSports: true });
const cancelled = raw.filter((r) => status(r) === 'cancelled');

describe('cancelled Ticketmaster listings', () => {
  it('are dropped in every town; every other row stays, one show under two ids once', () => {
    expect(new Set(fixture.rows.filter((r) => r.raw.dates.status.code === 'cancelled').map((r) => r.town)).size).toBe(4);
    // HARDY, Galvanizers SWG3, 11 Apr 2027, 7 PM is stored under two ids (withoutDoubleListings, 25 Dec 2026).
    const twin = 'LvZ18QYZfzHby7K1L9mdJ';
    expect(items.map((i) => i.ticketmasterEvent.id).sort()).toEqual(raw.filter((r) => status(r) !== 'cancelled' && r.id !== twin).map((r) => r.id).sort());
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
  it('the status decides, not the title; a rescheduled event stays', () => {
    expect(items.some((i) => /Promise Not To Cancel/.test(i.ticketmasterEvent.title))).toBe(true);
    const toby = raw.find((r) => status(r) === 'rescheduled')!;
    expect(isOffListing(toby)).toBe(false);
    expect(items.some((i) => i.ticketmasterEvent.id === toby.id)).toBe(true);
  });
});

describe('postponed and rescheduled', () => {
  const toby = raw.find((r) => status(r) === 'rescheduled')!; // 15 Mar 2026 -> 16 Mar 2027
  const one = (r: RawTicketmasterEvent) => normalizeTicketmasterRaw([r], { includeSports: true });
  const withStatus = (r: RawTicketmasterEvent, code: string, dates: object = {}) => ({ ...r, dates: { ...r.dates, status: { code }, ...dates } }) as RawTicketmasterEvent;
  const noOld = withStatus(toby, 'rescheduled', { initialStartDate: undefined }); // as Glasgow's rows: moved, no old date stated
  const ld = (r: RawTicketmasterEvent) => buildTicketmasterEventJsonLd(one(r)[0], 'https://example.org/whats-on/')!;

  it('postponed is hidden while the date is the old one or not announced, and shown as moved once there is a new date', () => {
    const { initialStartDate, start } = toby.dates!;
    expect(one(withStatus(toby, 'postponed', { initialStartDate: undefined }))).toEqual([]);
    expect(one(withStatus(toby, 'postponed', { initialStartDate: { localDate: start!.localDate } }))).toEqual([]);
    expect(one(withStatus(toby, 'postponed', { start: { ...start, dateTBA: true } }))).toEqual([]);
    expect(one(withStatus(toby, 'postponed'))[0].ticketmasterEvent.moved).toEqual({ from: initialStartDate!.dateTime });
  });
  it('JSON-LD: EventRescheduled, the old start only when Ticketmaster states it', () => {
    expect(ld(toby)).toMatchObject({ eventStatus: 'https://schema.org/EventRescheduled', previousStartDate: toby.dates!.initialStartDate!.dateTime });
    expect(ld(noOld)).toMatchObject({ eventStatus: 'https://schema.org/EventRescheduled' });
    expect(ld(noOld)).not.toHaveProperty('previousStartDate');
    const on = ld(raw.find((r) => /HARDY/.test(r.name))!);
    expect(on.eventStatus).toBe('https://schema.org/EventScheduled');
    expect(on).not.toHaveProperty('previousStartDate');
  });
  it('every kind of row says "New date" once; a row that has not moved never does', () => {
    const env = rowEnvFor({ timezone: 'America/Chicago', cityName: 'Brookings', country: 'us' }, new Date('2027-03-10T12:00:00Z'));
    const facts = (i: { ticketmasterEvent?: { title: string; venueName: string | null } }) => ({ title: i.ticketmasterEvent!.title, venue: i.ticketmasterEvent!.venueName }) as never;
    const [moved] = one(noOld), [on] = one(raw.find((r) => /HARDY/.test(r.name))!);
    const rows = (item: typeof moved) => [rowFromTicketmaster(item, env), rowFromFeedItem(item, env, facts as never),
      ...buildEveningEntries({ feed: [], ticketmaster: [item], now: env.now, timezone: env.tz, checked: '2027-03-10', cityName: 'Brookings', ticketmasterMaxMiles: 10_000 }).map((e) => eveningRow(e, 'Brookings', env.tz))];
    expect(rows(moved)).toHaveLength(3);
    for (const r of rows(moved)) expect(r.extra.filter((x) => x === 'New date')).toHaveLength(1);
    for (const r of rows(on)) expect(r.extra).not.toContain('New date');
  });
  it('a moved row says "New date"; "MOVED TO <venue>" is taken out of its title (owner 25 Dec 2026, withMovedVenues)', () => {
    const name = 'MOVED TO ARAGON BALLROOM - SAINT LEVANT - AFANDI WORLD TOUR';
    expect(one({ ...toby, name })[0].ticketmasterEvent.title.toUpperCase()).toBe('SAINT LEVANT - AFANDI WORLD TOUR');
  });
});
