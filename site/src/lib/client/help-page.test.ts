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
