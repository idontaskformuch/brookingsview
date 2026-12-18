/** A9 C3 Ticketmaster for Chicago (owner 18 Dec, .claude/specs/chicago-a9-plan.md): the grouping rule (repeated slots of one title at one
 *  venue = one listing with a date range), "in Chicago" decided by the city boundary, and a venue's area by its point. Every row is a
 *  real Discovery row from the C3 dry run (fixtures/tm-chicago-c3-2026-12-18.json, run started 2026-12-18 22:03Z), verbatim; the one
 *  edge case changes a single field and says so. */
import { describe, expect, it } from 'vitest';
import fixture from './fixtures/tm-chicago-c3-2026-12-18.json';
import { groupRepeatSlots, normalizeTicketmasterRaw, type RawTicketmasterEvent, type TicketmasterFeedItem } from './ticketmaster';
import { ALL_CONFIGS } from './site-config';
import { inTownVerdict, townGeo } from './place-locality';
import { areaOfPlace } from './areas';
import { rowFromFeedItem, rowFromTicketmaster, rowEnvFor } from './event-row';

const raw = fixture.events as unknown as RawTicketmasterEvent[];
const items = normalizeTicketmasterRaw(raw, { includeSports: true });
const chicago = ALL_CONFIGS.find((c) => c.townId === 'chicago_il')!;
const geo = townGeo({ townId: 'chicago_il', cityName: 'Chicago' });
const place = (i: TicketmasterFeedItem) => {
  const e = i.ticketmasterEvent;
  return { town: e.venueCity, postal_code: e.venuePostalCode, lat: e.venueLatitude, lon: e.venueLongitude };
};
const byId = (id: string) => items.find((i) => i.ticketmasterEvent.id === id)!;
const env = rowEnvFor(chicago, new Date('2026-12-18T22:00:00Z'));

describe('C3 grouping: same title at the same venue = one listing', () => {
  const grouped = groupRepeatSlots(items);
  const balloon = grouped.find((i) => i.ticketmasterEvent.title.startsWith('Balloon Museum |'))!;

  it('folds the four Balloon Museum | EmotionAir slots into one listing: the next slot, 4 slots over 2 days, last 19 Jan', () => {
    expect(grouped.filter((i) => i.ticketmasterEvent.title.startsWith('Balloon Museum |'))).toHaveLength(1);
    expect(balloon.ticketmasterEvent.id).toBe('LvZ18Qt6lwLx2C_m0H3V4'); // 18 Dec 15:30, the soonest
    expect(balloon.ticketmasterEvent.run).toEqual({ slots: 4, days: 2, lastOccursAt: byId('LvZ18Qt6zA9Hw2btoza3K').occurs_at, lastLocalDate: '2027-01-19' });
  });

  it('the plain "Balloon Museum" title is another name, and its two rows are at two venue ids: both stay single', () => {
    const plain = grouped.filter((i) => i.ticketmasterEvent.title === 'Balloon Museum');
    expect(plain.map((i) => i.ticketmasterEvent.id).sort()).toEqual(['Z7r9jZ1AAAyqI', 'vv1A7ZkpaGkdNYtx7']);
    expect(plain.every((i) => i.ticketmasterEvent.run === undefined)).toBe(true);
  });

  it('a single listing passes untouched; 10 rows -> 6 listings', () => {
    expect(grouped.find((i) => i.ticketmasterEvent.id === 'vv1A7Zk4fGkembJ7D')).toBe(byId('vv1A7Zk4fGkembJ7D'));
    expect(grouped).toHaveLength(6);
  });

  it('the row says the range, no single time, on /events/ too (rowFromFeedItem keeps it, never the price)', () => {
    const row = rowFromTicketmaster(balloon, env);
    expect(row.time).toBe('');
    expect(row.extra).toEqual(['2 dates, Fri, Dec 18 – Tue, Jan 19, 2027']);
    const feed = rowFromFeedItem(balloon, env, () => ({ title: balloon.ticketmasterEvent.title, venue: 'The Fields Studios', cat: null } as never));
    expect(feed.extra).toEqual(['2 dates, Fri, Dec 18 – Tue, Jan 19, 2027']);
  });

  it('a date-only series (The Chicago Theatre Tour Experience, noSpecificTime, no dateTime) still gets its range', () => {
    const tour = grouped.find((i) => i.ticketmasterEvent.title === 'The Chicago Theatre Tour Experience')!;
    expect(tour.occurs_at).toBeNull();
    expect(rowFromTicketmaster(tour, env).extra).toEqual([`2 dates, ${'Fri, Dec 18'} – ${'Sat, Dec 19'}`]);
  });
});

describe('C3: the city boundary decides "in Chicago"', () => {
  it('a Chicago venue inside the boundary is in; SPACE (Evanston) is out', () => {
    expect(inTownVerdict(place(byId('vv1A7Zk4fGkembJ7D')), geo)).toMatchObject({ inTown: true, reason: 'polygon' });
    expect(inTownVerdict(place(byId('rZ7HnEZ1AfaaOV')), geo)).toMatchObject({ inTown: false, reason: 'polygon', town: 'Evanston' });
  });

  it('EDGE (one field changed): the Salt Shed row with SPACE\'s point -- a "Chicago" address outside the boundary is out', () => {
    const space = byId('rZ7HnEZ1AfaaOV').ticketmasterEvent;
    const moved = { ...place(byId('vv1A7Zk4fGkembJ7D')), lat: space.venueLatitude, lon: space.venueLongitude };
    expect(inTownVerdict(moved, geo)).toMatchObject({ inTown: false, reason: 'polygon', address: 'in', geography: 'out' });
    // The other towns keep the address-first rule (A4): the same place under Broomfield's geography would be decided by its address.
    expect(inTownVerdict(moved, { ...geo, inTown: { ...geo.inTown, boundaryDecides: false } }).inTown).toBe(true);
  });
});

describe('C3: a venue\'s area is its point', () => {
  const areas = chicago.areas!;
  it('Fields Studios -> Avondale, Salt Shed -> West Town, Chicago Theatre -> Loop; outside the city -> none', () => {
    expect(areaOfPlace(place(byId('LvZ18Qt6lwLx2C_m0H3V4')), areas, geo)?.name).toBe('Avondale');
    expect(areaOfPlace(place(byId('vv1A7Zk4fGkembJ7D')), areas, geo)?.name).toBe('West Town');
    expect(areaOfPlace(place(byId('vv17jZ_8GkRtPM3c')), areas, geo)?.name).toBe('Loop');
    expect(areaOfPlace(place(byId('rZ7HnEZ1AfaaOV')), areas, geo)).toBeNull();
  });
  it('no coordinates -> no area, never guessed (EDGE: the Salt Shed row without its point)', () => {
    expect(areaOfPlace({ ...place(byId('vv1A7Zk4fGkembJ7D')), lat: null, lon: null }, areas, geo)).toBeNull();
  });
});

describe('C3 config: Chicago Ticketmaster is in place but OFF until the owner\'s yes', () => {
  it('centroid, 20 mi, source db, grouping on, enabled false', () => {
    expect(chicago.ticketmaster).toEqual({ enabled: false, latitude: 41.8372, longitude: -87.686, radiusMiles: 20, source: 'db', groupRepeats: true });
    expect(chicago.inTown.boundaryDecides).toBe(true);
  });
  it('no other town groups or lets the boundary override the address', () => {
    for (const c of ALL_CONFIGS.filter((x) => x.townId !== 'chicago_il')) {
      expect(c.ticketmaster?.groupRepeats).toBeUndefined();
      expect(c.inTown.boundaryDecides).toBeUndefined();
    }
  });
});
