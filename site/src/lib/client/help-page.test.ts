import { describe, expect, it } from 'vitest';
import { locateVisitor } from './help-page';

// Owner 2026-11-28: the browser looks up ONLY the visitor's postcode; the cards carry their own lat/lon (scrapers/help_geocode.py).
// Response shape: postcodes.io for G51 1QH, fetched 2026-11-28 (tests/fixtures/help_geocode_2026-11-28/postcodes_io_G51_1QH.json).
describe('locateVisitor', () => {
  it('makes exactly one GET, for the visitor postcode, and reads latitude/longitude', async () => {
    const calls: [string, RequestInit | undefined][] = [];
    const fake = async (url: string, init?: RequestInit) => {
      calls.push([url, init]);
      return new Response(JSON.stringify({ status: 200, result: { postcode: 'G51 1QH', latitude: 55.849929, longitude: -4.300626 } }));
    };
    expect(await locateVisitor(' g51 1qh ', fake)).toEqual({ lat: 55.849929, lon: -4.300626 });
    expect(calls).toEqual([['https://api.postcodes.io/postcodes/G51%201QH', undefined]]);
  });
  it('null on a 404 or a network error', async () => {
    expect(await locateVisitor('G51 1QH', async () => new Response('{"status":404}', { status: 404 }))).toBeNull();
    expect(await locateVisitor('G51 1QH', async () => { throw new Error('offline'); })).toBeNull();
  });
});

// Owner 2026-12-01: a card without lat/lon is sorted last, never first. Coordinates are live (scrapers/help_geocode.py, 2026-11-28):
// glasgow 295 Ibrox 55.849929,-4.300626 and 300 Bridgeton 55.848448,-4.219879; the visitor stands at G51 1QH (Ibrox's postcode).
describe('cards without coordinates sort last', () => {
  it('reads a card point from its data attributes; empty, missing or non-numeric is no point', async () => {
    const { cardPoint } = await import('./help-page');
    expect(cardPoint({ lat: '55.849929', lon: '-4.300626' })).toEqual({ lat: 55.849929, lon: -4.300626 });
    for (const d of [{ lat: '', lon: '' }, {}, { lat: 'NaN', lon: '-4.2' }, { lat: '55.8' }]) expect(cardPoint(d)).toEqual({ lat: null, lon: null });
  });
  it('nearest first, every card without a point after every card with one (whatever the order in)', async () => {
    const { cardPoint } = await import('./help-page');
    const { sortByDistance } = await import('../help-geo');
    const cards = [
      { key: 'no-point-1', ...cardPoint({ lat: '', lon: '' }) },                  // changed: Penilee (296) without its coordinates
      { key: 'bridgeton', ...cardPoint({ lat: '55.848448', lon: '-4.219879' }) },
      { key: 'no-point-2', ...cardPoint({ lat: 'x', lon: 'y' }) },                // changed: a broken attribute
      { key: 'ibrox', ...cardPoint({ lat: '55.849929', lon: '-4.300626' }) },
    ];
    expect(sortByDistance(cards, { lat: 55.849929, lon: -4.300626 }).map((c) => c.key)).toEqual(['ibrox', 'bridgeton', 'no-point-1', 'no-point-2']);
  });
});

// Chicago (owner 26 Dec 2026): the ZIP box reads the page's own list.
describe('ZIP box', () => {
  it('finds a Chicago ZIP code, with or without +4; another one gives nothing', async () => {
    const { zipPoint } = await import('./help-page');
    const { zipPointsFor } = await import('../zip-points');
    const points = zipPointsFor('chicago_il')!;
    expect(Object.keys(points)).toHaveLength(59);
    expect(zipPoint(points, '60640')).toEqual({ lat: 41.9716, lon: -87.6609 });
    expect(zipPoint(points, ' 60640-1234 ')).toEqual({ lat: 41.9716, lon: -87.6609 });
    expect(zipPoint(points, '60302')).toBeNull(); // Oak Park
  });
  it('a point for every ZIP code of the area table', async () => {
    const { zipPointsFor } = await import('../zip-points');
    const areaZips = (await import('../../data/area-zips/chicago_il.json')).default.zips as Record<string, unknown>;
    expect(Object.keys(zipPointsFor('chicago_il')!).sort()).toEqual(Object.keys(areaZips).sort());
  });
});

/** The Friendship Center: open Thursdays, closed December 31 and January 1 by its own page (read 26 Dec 2026). */
describe('open today', () => {
  const root = () => {
    const cls = () => { const s = new Set<string>(); return { add: (c: string) => s.add(c), remove: (c: string) => s.delete(c), has: (c: string) => s.has(c) }; };
    const day = { classList: cls() };
    const card = { dataset: { openDays: '1,2,4,5', closed: '2026-12-31,2027-01-01' }, querySelectorAll: () => [], querySelector: () => day };
    const out = { textContent: '', hidden: true };
    return { out, day, node: { querySelectorAll: () => [card], querySelector: () => out } as unknown as ParentNode };
  };
  it('a place closed today is not counted as open', async () => {
    const { markToday } = await import('./help-page');
    const closed = root();
    expect(markToday(closed.node, 4, '2026-12-31')).toBe(0);
    expect([closed.out.hidden, closed.day.classList.has('is-today')]).toEqual([true, false]);
    const open = root();
    expect(markToday(open.node, 4, '2027-01-07')).toBe(1);
    expect(open.out.textContent).toBe('1 open today');
  });
  it('the date is the city\'s, not UTC\'s', async () => {
    const { townDate } = await import('./help-page');
    expect(townDate(new Date('2027-01-01T03:00:00Z'), 'America/Chicago')).toBe('2026-12-31');
  });
});

describe('By area headings', () => {
  it('the area name only when every place in the district is in it', async () => {
    const { groupLabel } = await import('./help-page');
    expect(groupLabel('G40', ['G40 · Bridgeton', 'G40'])).toBe('G40 · Bridgeton');
    expect(groupLabel('60612', ['60612 · East Garfield Park', '60612 · Near West Side'])).toBe('60612');
    expect(groupLabel('Pullman', ['Pullman'])).toBe('Pullman');
    expect(groupLabel('', [''])).toBe('Other areas');
  });
});

describe('ZIP search: places that only take other ZIP codes come last (owner 27 Dec 2026)', () => {
  it('for a ZIP it takes, a place keeps its distance order; for another it goes after every place that takes it', async () => {
    const { otherZipsLast } = await import('./help-page');
    const { sortByDistance } = await import('../help-geo');
    const { zipPointsFor } = await import('../zip-points');
    // Live rows, read 27 Dec 2026: chicago_il places 981, 985, 977 and 969.
    const cards = [
      { key: 'a-safe-haven', zips: '60608,60612,60623,60624', lat: 41.8671317, lon: -87.6950182 },
      { key: 'st-james', zips: '60605,60616', lat: 41.840624, lon: -87.6253131 },
      { key: 'harvest-hub-jackson', zips: undefined, lat: 41.8771478, lon: -87.6982584 },
      { key: 'care-for-real-rogers-park', zips: '60626,60640,60645,60659,60660', lat: 42.0077669, lon: -87.6694324 },
    ];
    const order = (zip: string) => {
      const [lat, lon] = zipPointsFor('chicago_il')![zip];
      return otherZipsLast(sortByDistance(cards, { lat, lon }), (c) => c.zips, zip).map((c) => c.key);
    };
    expect(order('60616')).toEqual(['st-james', 'harvest-hub-jackson', 'a-safe-haven', 'care-for-real-rogers-park']);
    expect(order('60608')).toEqual(['a-safe-haven', 'harvest-hub-jackson', 'st-james', 'care-for-real-rogers-park']);
  });
  it("the owner's two searches from the stored note to the order (27 Dec 2026): 60619 puts Roseland last, 60628 puts St. Moses last", async () => {
    const { otherZipsLast } = await import('./help-page');
    const { sortByDistance } = await import('../help-geo');
    const { zipPointsFor } = await import('../zip-points');
    const { helpSections } = await import('../help-view');
    // Live rows, read 27 Dec 2026: chicago_il places 983, 984, 986, 987, 988 and 989 (name, point, requirements_note).
    const rows: [number, string, number, number, string | null][] = [
      [983, 'Free Food Market at First Church', 41.7785025, -87.5950089, 'Open to everyone'],
      [984, 'St. Moses the Black Food Pantry', 41.7651928, -87.6171791, 'Only for ZIP codes 60619, 60620, 60621 and 60637'],
      [986, "Shepherd's Hope Food Pantry", 41.7728858, -87.6462158, null],
      [987, 'Bread of Life Food Pantry', 41.7814499, -87.6480053, null],
      [988, 'Sankofa Food Market, Trinity United Church of Christ', 41.721992315267, -87.603103113626, null],
      [989, 'Roseland Christian Ministries food pantry', 41.697012026092, -87.620912647527, 'Only for ZIP code 60628; Twice a month'],
    ];
    const entries = rows.map(([place_id, name, lat, lon, requirements_note]) => ({
      key: `place:${place_id}`, place_id, slug: String(place_id), name, lat, lon, requirements_note, category: 'food_pantry', role: null, services: null, source_kind: 'operator',
      verification_status: 'verified', verified_date: '2026-12-27', valid_from: null, valid_to: null, address: null, postal_code: null, area_name: null, location_note: null,
      phone: null, website: null, source_url: 'https://example.org/', schedule_text: null, audience_tags: null }));
    const hours = rows.map(([place_id]) => ({ place_id, day_of_week: 2, opens: '10:00:00', closes: '12:00:00', valid_from: null, valid_to: null, time_unknown: false }));
    const cards = helpSections({ entries, hours, closed: [] } as never, '2026-12-27', 'us').flatMap((s) => s.cards);
    expect(cards).toHaveLength(6);
    const order = (zip: string) => {
      const [lat, lon] = zipPointsFor('chicago_il')![zip];
      return otherZipsLast(sortByDistance(cards, { lat, lon }), (c) => c.onlyZips.join(','), zip).map((c) => c.name.split(' ')[0]);
    };
    expect(order('60619')).toEqual(['Sankofa', 'St.', 'Free', "Shepherd's", 'Bread', 'Roseland']);
    expect(order('60628')).toEqual(['Roseland', 'Sankofa', "Shepherd's", 'Free', 'Bread', 'St.']);
  });
});
