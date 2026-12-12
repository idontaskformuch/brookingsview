import { describe, expect, it } from 'vitest';
import { addressCity, inTownVerdict, normalizePostcode, otherTownOf, townGeo } from './place-locality';

// Real places rows (places.address, 2026-11-26).
const FARM_HOUSE = { address: '1393 University Ave, Riverside, CA 92507' }; // moreno_valley_ca/farm-house-collective
const ANIMAL_SHELTER = { address: '14041 Elsworth St, Moreno Valley, CA 92553' }; // moreno_valley_ca/animal-shelter
const COLLEGE_PARK = { address: '16130 Lasselle Street, Moreno Valley, CA' }; // moreno_valley_ca/college-park (no ZIP)
const ARROWHEAD = { address: 'Brookings, SD 57006' }; // brookings_sd/arrowhead-park (town only)
const GOMA = { address: 'Royal Exchange Square, Glasgow G1 3AH' }; // glasgow/gallery-of-modern-art-goma

describe('addressCity', () => {
  it('reads the town from US and UK addresses', () => {
    expect(addressCity(FARM_HOUSE.address)).toBe('Riverside');
    expect(addressCity(ANIMAL_SHELTER.address)).toBe('Moreno Valley');
    expect(addressCity(COLLEGE_PARK.address)).toBe('Moreno Valley');
    expect(addressCity(ARROWHEAD.address)).toBe('Brookings');
    expect(addressCity(GOMA.address)).toBe('Glasgow');
    expect(addressCity(null)).toBeNull();
    expect(addressCity('Kings Drive')).toBeNull();
  });
});

describe('otherTownOf', () => {
  it('names the other town for Farm House Collective on the Moreno Valley site, and nothing for a Moreno Valley address', () => {
    expect(otherTownOf(FARM_HOUSE, 'Moreno Valley')).toBe('Riverside');
    expect(otherTownOf(ANIMAL_SHELTER, 'Moreno Valley')).toBeNull();
    expect(otherTownOf(COLLEGE_PARK, 'moreno valley')).toBeNull();
    expect(otherTownOf(GOMA, 'Glasgow')).toBeNull();
    expect(otherTownOf({ address: null }, 'Glasgow')).toBeNull();
  });
});

describe('event venue strings and the week page', () => {
  // Real events.venue (events 332486 "Jazz Night", source farm_house_collective).
  const VENUE = 'Farm House Collective, 1393 University Ave, Riverside, CA, 92507, United States';
  it('reads the town from an event feed venue with ", CA, 92507, United States"', () => {
    expect(addressCity(VENUE)).toBe('Riverside');
  });
  it('the week page keeps the other town on the row', async () => {
    const { shortVenue } = await import('./week-groups');
    expect(shortVenue(VENUE, 'Moreno Valley')).toBe('Farm House Collective · Nearby, Riverside');
    expect(shortVenue('14041 Elsworth St, Moreno Valley, CA 92553', 'Moreno Valley')).toBe('14041 Elsworth St');
    expect(shortVenue(VENUE)).toBe('Farm House Collective');
  });
});

describe('evening rows (/tonight, /this-weekend, front page)', () => {
  it('an evening entry at a venue in another town is marked "Nearby · <town>", a home-town one keeps its area', async () => {
    const { withNeighborhoods } = await import('./neighborhoods');
    // Real events.venue rows: farm_house_collective (events 332486) and the Moreno Valley animal shelter's address (places).
    const rows = [
      { venue: 'Farm House Collective, 1393 University Ave, Riverside, CA, 92507, United States', area: null },
      { venue: '14041 Elsworth St, Moreno Valley, CA 92553', area: 'Sunnymead' },
    ] as unknown as Parameters<typeof withNeighborhoods>[0];
    const out = withNeighborhoods(rows, null, 'Moreno Valley');
    expect(out.map((e) => e.area)).toEqual(['Nearby · Riverside', 'Sunnymead']);
    expect(withNeighborhoods(rows, null).map((e) => e.area)).toEqual([null, 'Sunnymead']);
  });
});

describe('event rows on /today', () => {
  it('a row whose venue is in another town says "Nearby · <town>" after the venue', async () => {
    const { rowFromFeedItem, rowEnvFor } = await import('./event-row');
    // Real event: events 332486 "Jazz Night" at Farm House Collective (venue_raw as stored).
    const item = { sourceKind: 'story', occurs_at: '2026-12-01T02:00:00Z', story: {
      title: 'Jazz Night', slug: 'jazz-night', body: '', occurs_at: '2026-12-01T02:00:00Z', ends_at: null, source_url: null,
      venue_raw: 'Farm House Collective, 1393 University Ave, Riverside, CA, 92507, United States', meta: null,
    } } as never;
    const env = rowEnvFor({ timezone: 'America/Los_Angeles', cityName: 'Moreno Valley' }, new Date('2026-11-30T12:00:00Z'));
    const facts = () => ({ title: 'Jazz Night', venue: 'Farm House Collective', area: 'Nearby · Riverside', elsewhere: 'Riverside', free: false, kids: false });
    expect(rowFromFeedItem(item, env, facts).place).toEqual(['Farm House Collective', 'Nearby · Riverside']);
    expect(rowFromFeedItem(item, env, () => ({ ...facts(), elsewhere: null })).place).toEqual(['Farm House Collective']);
  });
});

// Multi-authority A4 (owner 2026-12-12): in town when the address town OR geography says so; out only when both say out.
// Real places rows (2026-12-12) and a real Ticketmaster venue (Discovery API, Glasgow query, 2026-12-12).
describe('inTownVerdict: address OR geography', () => {
  // moreno_valley_ca/march-field-park-and-valley-skate-park: Moreno Valley address, coordinates ~283 m outside the Census polygon
  const MARCH_FIELD = { address: '15415 6th Street, Moreno Valley, CA 92518', postal_code: '92518', lat: 33.8967342501255, lon: -117.246600144246 };
  // moreno_valley_ca/farm-house-collective: Riverside address, coordinates outside the polygon
  const FARM_HOUSE_ROW = { address: '1393 University Ave, Riverside, CA 92507', postal_code: '92507', lat: 33.976116689842, lon: -117.341963917642 };
  // glasgow/glasgow-sw-foodbank-ibrox: no town in the address, postcode G51 1QH (Glasgow City, S12000049)
  const IBROX = { address: '67 Clifford Street', postal_code: 'G51 1QH', lat: 55.849929, lon: -4.300626 };
  // Ticketmaster venue "Paisley Town Hall" on the Glasgow query: city Paisley, postcode PA1 1JF (Renfrewshire)
  const PAISLEY = { town: 'Paisley', postal_code: 'PA1 1JF', lat: 55.84549457, lon: -4.42147782 };
  // broomfield_co/cross-of-christ-community-meals: no town in the address, coordinates inside the Broomfield polygon
  const CROSS_OF_CHRIST = { address: '12099 Lowell Boulevard', postal_code: '80020', lat: 39.9167626, lon: -105.0351544 };
  const mv = townGeo({ townId: 'moreno_valley_ca', cityName: 'Moreno Valley' });
  const gla = townGeo({ townId: 'glasgow', cityName: 'Glasgow' });
  const bro = townGeo({ townId: 'broomfield_co', cityName: 'Broomfield' });

  it('keeps the 26 Nov rule: a home-town address is in town although the polygon says out (March Field Park)', () => {
    expect(inTownVerdict(MARCH_FIELD, mv)).toMatchObject({ inTown: true, reason: 'address', address: 'in', geography: 'out' });
    expect(otherTownOf(MARCH_FIELD, 'Moreno Valley')).toBeNull();
  });

  it('out only when both say out, named by the address town (Farm House Collective -> Riverside)', () => {
    expect(inTownVerdict(FARM_HOUSE_ROW, mv)).toMatchObject({ inTown: false, reason: 'address', address: 'out', geography: 'out', town: 'Riverside' });
  });

  it('UK: a postcode in the site\'s council area puts a place with no town in its address in town', () => {
    expect(inTownVerdict(IBROX, gla)).toMatchObject({ inTown: true, reason: 'postcode', address: 'none', geography: 'in' });
  });

  it('UK: geography alone is enough when the address names another town (the Ibrox row with only its address town changed)', () => {
    const changed = { ...IBROX, address: '67 Clifford Street, Paisley G51 1QH' };  // changed field: the address town
    expect(inTownVerdict(changed, gla)).toMatchObject({ inTown: true, reason: 'postcode', address: 'out', geography: 'in' });
  });

  it('UK: venue city and postcode both outside Glasgow City -> Nearby · Paisley', () => {
    expect(inTownVerdict(PAISLEY, gla)).toMatchObject({ inTown: false, address: 'out', geography: 'out', town: 'Paisley' });
    expect(otherTownOf(PAISLEY, 'Glasgow')).toBe('Paisley');
  });

  it('US: coordinates inside the polygon put a place with no town in its address in town', () => {
    expect(inTownVerdict(CROSS_OF_CHRIST, bro)).toMatchObject({ inTown: true, reason: 'polygon', address: 'none', geography: 'in' });
  });

  it('a postcode missing from the cache gives no geography signal (the address alone decides)', () => {
    expect(inTownVerdict(IBROX, gla, { postcodes: {} })).toMatchObject({ inTown: true, reason: 'none', geography: 'none' });
    expect(inTownVerdict({ ...PAISLEY }, gla, { postcodes: {} })).toMatchObject({ inTown: false, geography: 'none', town: 'Paisley' });
  });

  it('normalizes postcodes the same way as scripts/refresh_postcode_authorities.py', () => {
    expect(normalizePostcode('g511qh')).toBe('G51 1QH');
    expect(normalizePostcode('Royal Exchange Square, Glasgow G1 3AH')).toBe('G1 3AH');
    expect(normalizePostcode('57006')).toBeNull();
  });
});
