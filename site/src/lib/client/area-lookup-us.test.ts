/** Chicago neighborhood lookup (A9 C1, C-8 + owner amendment 17 Dec: a ZIP spanning several areas gives a pick-list, never a guess).
 *  Fixtures are real rows: ZIPs from data/area-zips/chicago_il.json (portal unjd-c2ca x igwz-8jzy, 17 Dec 2026) and venue points
 *  from the C0 Ticketmaster query of 17 Dec 2026 (event ids named per case). */
import { describe, expect, it } from 'vitest';
import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { areaAt, decideZip, normaliseZip, zipCandidates, NOT_CHICAGO_ZIP, PICK_BELOW, type AreaFeatureCollection } from './area-lookup-us';
import { chicagoAreaRecords } from '../chicago-areas';
import boundaries from '../../data/area-boundaries/chicago_il.json';
import NeighborhoodLookup from '../../components/areas/NeighborhoodLookup.astro';
import type { AreasConfig } from '../site-config';

const rows = chicagoAreaRecords().map((a) => ({ slug: a.slug, name: a.name }));
const fc = boundaries as unknown as AreaFeatureCollection;
// a test config, not the live site (C2 adds chicago_il to site-config)
const testAreas: AreasConfig = { label: 'Neighborhoods', lookup: 'us-chicago', indexable: false, list: chicagoAreaRecords() };

describe('normaliseZip', () => {
  it('takes 5 digits or ZIP+4, nothing else', () => {
    expect(normaliseZip(' 60622 ')).toBe('60622');
    expect(normaliseZip('60622-4511')).toBe('60622');
    expect(normaliseZip('6062')).toBeNull();
    expect(normaliseZip('G1 1XQ')).toBeNull();
  });
});

describe('ZIP -> areas', () => {
  it('60609 at 1 %: eight areas, largest first, a pick-list', () => {
    expect(zipCandidates('60609', undefined, 0.01)).toEqual(
      ['new-city', 'mckinley-park', 'fuller-park', 'bridgeport', 'grand-boulevard', 'gage-park', 'armour-square', 'washington-park']);
    const o = decideZip(rows, '60609', undefined, undefined, 0.01);
    expect(o.kind).toBe('pick');
    if (o.kind === 'pick') {
      expect(o.head).toBe('60609 covers 8 neighborhoods. Pick yours:');
      expect(o.options[0]).toEqual({ slug: 'new-city', name: 'New City', hub: '/area/new-city/' });
    }
  });

  it('60609 at 5 %: four areas', () => {
    expect(zipCandidates('60609', undefined, 0.05)).toEqual(['new-city', 'mckinley-park', 'fuller-park', 'bridgeport']);
  });

  it('60622 (West Town 92.7 %, Logan Square 4.9 %, Humboldt Park 2.4 %) is never a single guess at 1 %', () => {
    const o = decideZip(rows, '60622', undefined, undefined, 0.01);
    expect(o.kind === 'pick' && o.options.map((x) => x.slug)).toEqual(['west-town', 'logan-square', 'humboldt-park']);
  });

  it('60607 (Near West Side 95.8 %, Loop 3 %, Near South Side 1.2 %): a pick-list at 1 %, one answer at 5 %', () => {
    expect(decideZip(rows, '60607', undefined, undefined, 0.01).kind).toBe('pick');
    expect(decideZip(rows, '60607', undefined, undefined, 0.05)).toMatchObject({ kind: 'in', head: "You're in Near West Side" });
  });

  it('60601 lies in one area only: one answer with its hub, none on that hub itself', () => {
    expect(decideZip(rows, '60601')).toMatchObject({ kind: 'in', head: "You're in Loop", hub: '/area/loop/' });
    expect(decideZip(rows, '60601', 'loop')).toMatchObject({ kind: 'in', hub: null });
  });

  it('not a Chicago ZIP / not a ZIP: one neutral line, the list stays', () => {
    expect(decideZip(rows, '80020')).toEqual({ kind: 'fail', line: NOT_CHICAGO_ZIP }); // Broomfield, CO
    expect(decideZip(rows, 'hello')).toEqual({ kind: 'fail', line: PICK_BELOW });
  });
});

describe('location -> area (in the browser, the point never leaves it)', () => {
  it('real Ticketmaster venues land in their area', () => {
    expect(areaAt(41.93307591, -87.7311328, fc)).toBe('avondale'); // The Fields Studios, event LvZ18QtWPcpLoElwNTpI4
    expect(areaAt(41.878101, -87.628304, fc)).toBe('loop'); // Symphony Center-IL, event Z7r9jZ1AAZ8q7
  });
  it('a venue outside the city is in no area', () => {
    expect(areaAt(41.693099, -87.5082446, fc)).toBeNull(); // The Venue at Horseshoe Casino, Hammond IN, event vv17jZbgGkRGwJQJ
  });
});

describe('NeighborhoodLookup markup', () => {
  it('the A-Z list of all 77 areas is in the HTML; the form starts hidden', async () => {
    const c = await AstroContainer.create();
    const html = await c.renderToString(NeighborhoodLookup, { props: { areas: testAreas } });
    expect((html.match(/data-nl-row/g) ?? []).length).toBe(77);
    expect(html).toMatch(/<form[^>]*data-nl-form[^>]*hidden/);
    expect(html.indexOf('Albany Park')).toBeLessThan(html.indexOf('Woodlawn'));
  });
  it('on a hub: that area first, not linked', async () => {
    const c = await AstroContainer.create();
    const html = await c.renderToString(NeighborhoodLookup, { props: { areas: testAreas, current: 'west-town' } });
    expect(html.indexOf('West Town')).toBeLessThan(html.indexOf('Albany Park'));
    expect(html).not.toContain('href="/area/west-town/"');
  });
});
