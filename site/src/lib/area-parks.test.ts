import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { AREA_ONLY_PLACE_METHODS, FACILITY_CATEGORY_LABELS } from './db';
import { areaListedIn, areaPlaceRows, AREA_BLOCK_MAX } from './areas';
import { CPD_PARKS_CREDIT } from './data-portal';

const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8');

// Real rows. Parks: ejsh-fztr as scrapers/chicago_parks.py reads it on 19 Dec 2026 (dry run): park_no 2 label "McGuane"
// (Bridgeport) with Playground · Indoor pool · Spray feature · Gymnasium; label "Armour Sq" (Armour Square) with Playground · Outdoor
// pool · Spray feature · Gymnasium (name written out by display_name). Facility: CPL branch cpl-albany-park (places, 19 Dec).
const mcguane = { slug: 'cpd-mcguane', name: 'McGuane', category: 'park', services: ['Playground', 'Indoor pool', 'Spray feature', 'Gymnasium'] };
const armour = { slug: 'cpd-armour-sq', name: 'Armour Square', category: 'park', services: ['Playground', 'Outdoor pool', 'Spray feature', 'Gymnasium'] };
const albany = { slug: 'cpl-albany-park', name: 'Albany Park Branch, Chicago Public Library', category: 'library' };

describe('Chicago Park District parks: area pages only (owner 19 Dec 2026)', () => {
  it('a park has no page link and shows its amenity line; a facility links to its page and comes first', () => {
    const rows = areaPlaceRows([albany], [mcguane, armour], FACILITY_CATEGORY_LABELS);
    expect(rows.map((r) => [r.name, r.href, r.kind, r.detail])).toEqual([
      ['Albany Park Branch, Chicago Public Library', '/facilities/cpl-albany-park/', FACILITY_CATEGORY_LABELS.library, null],
      ['McGuane', null, 'Park', 'Playground · Indoor pool · Spray feature · Gymnasium'],
      ['Armour Square', null, 'Park', 'Playground · Outdoor pool · Spray feature · Gymnasium'],
    ]);
  });

  it('a park without amenities has no detail line; the block stops at AREA_BLOCK_MAX', () => {
    const bare = { ...mcguane, services: [] }; // only services changed
    expect(areaPlaceRows([], [bare], FACILITY_CATEGORY_LABELS)[0].detail).toBeNull();
    const many = Array.from({ length: AREA_BLOCK_MAX + 3 }, (_, i) => ({ ...mcguane, slug: `${mcguane.slug}-${i}` }));
    expect(areaPlaceRows([albany], many, FACILITY_CATEGORY_LABELS)).toHaveLength(AREA_BLOCK_MAX);
  });

  it('a park is listed in every area of its stored list (Lincoln Park, owner 19 Dec option b); no list = the area of its point', () => {
    // areas_by_share as scrapers/chicago_parks.py computes it from the 19 Dec read of park_no 100.0 "Lincoln"
    // (tests/test_chicago_parks.py, fixture ejsh-fztr-lincoln-fargo-2026-12-19.json).
    const lincoln = { areas: ['lincoln-park', 'uptown', 'lake-view'] };
    const point = () => 'uptown'; // never asked while the list exists
    expect(['lincoln-park', 'lake-view', 'uptown', 'edgewater'].map((a) => areaListedIn(lincoln, a, point))).toEqual([true, true, true, false]);
    // A row written before the list existed (the 553 rows of 19 Dec; only areas changed): its point decides, one area.
    expect(areaListedIn({ areas: null }, 'lincoln-park', () => 'lincoln-park')).toBe(true);
    expect(areaListedIn({ areas: null }, 'lake-view', () => 'lincoln-park')).toBe(false);
    expect(areaListedIn({ areas: [] }, 'lake-view', () => 'lake-view')).toBe(true);
  });

  it('credit: Chicago Park District linked, Public Domain, the dataset on the portal', () => {
    expect(CPD_PARKS_CREDIT).toEqual({
      name: 'Chicago Park District', url: 'https://www.chicagoparkdistrict.com/parks-facilities', licence: 'Public Domain',
      datasetUrl: 'https://data.cityofchicago.org/d/ejsh-fztr',
    });
  });

  it('astro.config.mjs keeps exactly the same methods out of the sitemap and the venue mirror', () => {
    const m = read('../../astro.config.mjs').match(/const AREA_ONLY_PLACE_METHODS = (\[[^\]]*\]);/);
    expect(m).not.toBeNull();
    expect(JSON.parse(m![1].replace(/'/g, '"'))).toEqual([...AREA_ONLY_PLACE_METHODS]);
    expect([...AREA_ONLY_PLACE_METHODS]).toEqual(['cpd_portal']);
  });

  it('every facility reader in lib/db.ts leaves the area-only places out', () => {
    const src = read('./db.ts');
    for (const fn of ['getFacilities', 'getAllPlaceHoursForTown', 'getPlaceGuardrailData']) {
      const body = src.slice(src.indexOf(`export async function ${fn}(`)).split('\nexport ')[0];
      expect(body, fn).toContain('AREA_ONLY_PLACE_METHODS');
    }
    const bySlug = src.slice(src.indexOf('const facilitiesBySlug = perBuild(')).split('\nexport ')[0];
    expect(bySlug).toContain('AREA_ONLY_PLACE_METHODS');
  });
});
