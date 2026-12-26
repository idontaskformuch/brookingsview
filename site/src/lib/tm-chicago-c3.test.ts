/** A9 C3 Ticketmaster for Chicago (owner 18 Dec, .claude/specs/chicago-a9-plan.md): the grouping rule (repeated slots of one title at one
 *  venue = one listing with a date range), "in Chicago" decided by the city boundary, and a venue's area by its point. Every row is a
 *  real Discovery row from the C3 dry run (fixtures/tm-chicago-c3-2026-12-18.json, run started 2026-12-18 22:03Z), verbatim; the one
 *  edge case changes a single field and says so. */
import { describe, expect, it } from 'vitest';
import fixture from './fixtures/tm-chicago-c3-2026-12-18.json';
import { groupRepeatSlots, isNonEventListing, normalizeTicketmasterEvent, normalizeTicketmasterRaw, tmSamePlace, type RawTicketmasterEvent, type TicketmasterFeedItem } from './ticketmaster';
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
// Every fixture row normalized, filtered or not: the Chicago Theatre Tour Experience rows are dropped by the C3 tour filter (19 Dec) but
// still name a real venue point for the area test.
const allItems = raw.map(normalizeTicketmasterEvent);
const byId = (id: string) => allItems.find((i) => i.ticketmasterEvent.id === id)!;
const rawById = (id: string) => raw.find((r) => r.id === id)!;
const env = rowEnvFor(chicago, new Date('2026-12-18T22:00:00Z'));

describe('C3 grouping: same title at the same venue = one listing', () => {
  const grouped = groupRepeatSlots(items);
  const balloon = grouped.find((i) => i.ticketmasterEvent.title.startsWith('Balloon Museum |'))!;

  it('folds every Balloon Museum row at The Fields Studios into ONE listing: the next slot of the longer title, 6 slots over 2 days', () => {
    expect(grouped.filter((i) => i.ticketmasterEvent.title.startsWith('Balloon Museum'))).toHaveLength(1);
    expect(balloon.ticketmasterEvent.id).toBe('LvZ18Qt6lwLx2C_m0H3V4'); // 18 Dec 15:30, the longer title's soonest slot
    expect(balloon.ticketmasterEvent.title).toBe('Balloon Museum | EmotionAir - Art You Can Feel - Chicago');
    expect(balloon.ticketmasterEvent.run).toMatchObject({ slots: 6, days: 2, lastOccursAt: byId('LvZ18Qt6zA9Hw2btoza3K').occurs_at, lastLocalDate: '2027-01-19' });
  });

  it('same place = within ~100 m, or the same venue name + street + postcode (Z7r9jZakxm is 2.5 km off, same address)', () => {
    const long = byId('LvZ18Qt6lwLx2C_m0H3V4').ticketmasterEvent;
    expect(tmSamePlace(long, byId('vv1A7ZkpaGkdNYtx7').ticketmasterEvent)).toBe(true); // same venue id, same point
    expect(tmSamePlace(long, byId('Z7r9jZ1AAAyqI').ticketmasterEvent)).toBe(true); // other id, point 2.5 km away, same address
    // EDGE (one field changed: venueAddress of Z7r9jZ1AAAyqI): another street at the far point is another place.
    expect(tmSamePlace(long, { ...byId('Z7r9jZ1AAAyqI').ticketmasterEvent, venueAddress: '4000 W Diversey Ave' })).toBe(false);
    expect(tmSamePlace(long, byId('vv1A7Zk4fGkembJ7D').ticketmasterEvent)).toBe(false); // The Salt Shed
  });

  it('EDGE (one field changed: venueAddress of Z7r9jZ1AAAyqI): a short title at another place stays its own listing', () => {
    const moved = items.map((i) => i.ticketmasterEvent.id === 'Z7r9jZ1AAAyqI'
      ? { ...i, ticketmasterEvent: { ...i.ticketmasterEvent, venueAddress: '4000 W Diversey Ave' } } : i);
    const g = groupRepeatSlots(moved);
    expect(g.filter((i) => i.ticketmasterEvent.title === 'Balloon Museum').map((i) => i.ticketmasterEvent.id)).toEqual(['Z7r9jZ1AAAyqI']);
    expect(g.find((i) => i.ticketmasterEvent.title.startsWith('Balloon Museum |'))!.ticketmasterEvent.run!.slots).toBe(5);
  });

  it('a single listing passes untouched; 10 rows -> 2 tour rows filtered -> 3 listings', () => {
    expect(items).toHaveLength(8);
    expect(grouped.find((i) => i.ticketmasterEvent.id === 'vv1A7Zk4fGkembJ7D')).toBe(items.find((i) => i.ticketmasterEvent.id === 'vv1A7Zk4fGkembJ7D'));
    expect(grouped.find((i) => i.ticketmasterEvent.id === 'vv1A7Zk4fGkembJ7D')!.ticketmasterEvent.run).toBeUndefined();
    expect(grouped).toHaveLength(3);
  });

  it('the row says the range, no single time, on /events/ too (rowFromFeedItem keeps it, never the price)', () => {
    const row = rowFromTicketmaster(balloon, env);
    expect(row.time).toBe('');
    expect(row.extra).toEqual(['2 dates, Fri, Dec 18 – Tue, Jan 19, 2027']);
    const feed = rowFromFeedItem(balloon, env, () => ({ title: balloon.ticketmasterEvent.title, venue: 'The Fields Studios', cat: null } as never));
    expect(feed.extra).toEqual(['2 dates, Fri, Dec 18 – Tue, Jan 19, 2027']);
  });

  it('EDGE (one field changed: name of the two Chicago Theatre Tour Experience rows): a date-only series still gets its range', () => {
    const renamed = raw.filter((r) => r.name === 'The Chicago Theatre Tour Experience').map((r) => ({ ...r, name: 'The Chicago Theatre Experience' }));
    const [tour] = groupRepeatSlots(normalizeTicketmasterRaw(renamed));
    expect(tour.occurs_at).toBeNull();
    expect(rowFromTicketmaster(tour, env).extra).toEqual([`2 dates, ${'Fri, Dec 18'} – ${'Sat, Dec 19'}`]);
  });
});

// Owner 19 Dec, all cities. Real rows; the changed field is named where one is changed.
describe('C3 filters: TBD/TBA placeholders and tours of the venue itself', () => {
  it('"The Chicago Theatre Tour Experience" at The Chicago Theatre Tour Experience is a venue tour (real row, unchanged)', () => {
    expect(isNonEventListing(rawById('vv17jZ_8GkRtPM3c'))).toBe(true);
  });
  it('EDGE (changed field: name of the Chicago Theatre row): concert tours with a venue word stay (real titles from tm_events)', () => {
    for (const name of ['Garth Brooks - Blame It All On My Roots Arena Tour', 'Slipknot: (sic)est Stadium Tour', 'Uncanny Live: The Haunted Arena Tour', 'Teddy Swims - The UGLY Tour'])
      expect(isNonEventListing({ ...rawById('vv17jZ_8GkRtPM3c'), name }), name).toBe(false);
  });
  it('EDGE (changed field: name of the Salt Shed row): placeholder-only titles go, "Bands TBD" (The Arrow Room, Moreno Valley) stays', () => {
    for (const name of ['TBD/TBD', 'TBD', 'tba', 'TBA / TBA', 'To be announced', 'TO BE ANNOUNCED'])
      expect(isNonEventListing({ ...rawById('vv1A7Zk4fGkembJ7D'), name }), name).toBe(true);
    for (const name of ['Bands TBD', 'Chvrches', 'TBD Fest'])
      expect(isNonEventListing({ ...rawById('vv1A7Zk4fGkembJ7D'), name }), name).toBe(false);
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

describe('C3 config: Chicago Ticketmaster ON (owner 19 Dec)', () => {
  it('centroid, 20 mi, source db, grouping on, enabled', () => {
    expect(chicago.ticketmaster).toEqual({ enabled: true, latitude: 41.8372, longitude: -87.686, radiusMiles: 20, source: 'db', groupRepeats: true,
      placeholderPoints: [{ lat: 42.004002, lon: -87.895401 }],
      // owner 26 Dec 2026: Radius in Lower West Side, Ramova Theatre in Bridgeport
      venuePoints: [{ street: '640 W Cermak', lat: 41.8532824, lon: -87.6426088 }, { street: '3520 S Halsted', lat: 41.8302989, lon: -87.6463185 }] }); // the point three Rosemont venues share (23 Dec 2026)
    expect(chicago.inTown.boundaryDecides).toBe(true);
  });
  it('no other town groups or lets the boundary override the address', () => {
    for (const c of ALL_CONFIGS.filter((x) => x.townId !== 'chicago_il')) {
      expect(c.ticketmaster?.groupRepeats).toBeUndefined();
      expect(c.inTown.boundaryDecides).toBeUndefined();
    }
  });
});
