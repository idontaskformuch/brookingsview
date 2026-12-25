/** QA data.us-area-credit-spelling (owner 24 Dec 2026): Broomfield /tonight/ credited "Neighbourhoods: © OpenStreetMap contributors".
 *  scripts/fetch_city_areas.py writes the UK word; this fails when a US town's file is regenerated with it. */
import { describe, expect, it } from 'vitest';
import { ALL_CONFIGS } from './site-config';
import { neighborhoodsFor } from './neighborhoods';

describe('the OpenStreetMap area credit', () => {
  it('is in the town\'s own spelling', () => {
    const seen = ALL_CONFIGS.flatMap((c) => { const d = neighborhoodsFor(c.townId); return d ? [[c.townId, c.country === 'us', /Neighborhoods/.test(d.attribution)] as const] : []; });
    expect(seen.map(([town]) => town)).toEqual(expect.arrayContaining(['broomfield_co', 'moreno_valley_ca', 'glasgow']));
    for (const [town, us, american] of seen) expect(american, town).toBe(us);
  });
});
