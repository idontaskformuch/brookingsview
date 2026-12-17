/** Chicago A9 C1: the 77 community areas, their slugs (C-5) and the alias file (C-3). Data from the City of Chicago Data Portal
 *  (igwz-8jzy), saved 17 Dec 2026, made by scripts/build_chicago_areas.py. */
import { readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { chicagoAliases, chicagoAreaRecords, nameWithAliases, titleWithAliases, CHICAGO_AUTHORITY_ID } from './chicago-areas';
import boundaries from '../data/area-boundaries/chicago_il.json';

const areas = chicagoAreaRecords();
const slugs = areas.map((a) => a.slug);

describe('chicago community areas', () => {
  it('has the 77 official areas, one authority (C-1, C-6)', () => {
    expect(areas).toHaveLength(77);
    expect(new Set(areas.map((a) => a.authorityId))).toEqual(new Set([CHICAGO_AUTHORITY_ID]));
    const numbers = (boundaries.features as Array<{ properties: { number: number } }>).map((f) => f.properties.number);
    expect([...numbers].sort((a, b) => a - b)).toEqual(Array.from({ length: 77 }, (_, i) => i + 1));
  });

  it('slugs are unique, [a-z0-9-] only, and none equals a root route (C-5)', () => {
    expect(new Set(slugs).size).toBe(77);
    for (const s of slugs) expect(s).toMatch(/^[a-z0-9]+(-[a-z0-9]+)*$/);
    const pagesDir = fileURLToPath(new URL('../pages/', import.meta.url));
    const roots = new Set(readdirSync(pagesDir).map((f) => f.replace(/\.(astro|ts|js|md)$/, '').replace(/\.(txt|xml|html|ico|png|svg|webmanifest)$/, '')));
    expect(slugs.filter((s) => roots.has(s))).toEqual([]);
  });

  it('display names: title case from the portal capitals, with the two exceptions', () => {
    const byNumber = (n: number) => areas[(boundaries.features as Array<{ properties: { number: number } }>).findIndex((f) => f.properties.number === n)];
    expect(byNumber(76)).toMatchObject({ slug: 'ohare', name: "O'Hare" }); // portal: "OHARE", area 76
    expect(byNumber(59)).toMatchObject({ slug: 'mckinley-park', name: 'McKinley Park' }); // portal: "MCKINLEY PARK"
    expect(byNumber(24)).toMatchObject({ slug: 'west-town', name: 'West Town' });
    expect(byNumber(32)).toMatchObject({ slug: 'loop', name: 'Loop' });
  });

  it('every alias belongs to a real area, has a source, and is not itself an area name (C-3)', () => {
    const names = new Set(areas.map((a) => a.name.toLowerCase()));
    for (const [slug, list] of Object.entries(chicagoAliases)) {
      expect(slugs).toContain(slug);
      for (const a of list) {
        expect(a.source.trim().length).toBeGreaterThan(0);
        expect(names.has(a.name.toLowerCase())).toBe(false);
      }
    }
  });

  it('aliases from the city Neighborhoods layer (y6yq-dbs2, 17 Dec): real rows land on their area, landmarks do not', () => {
    const on = (slug: string) => (chicagoAliases[slug] ?? []).map((a) => a.name);
    expect(on('west-town')).toEqual(['Wicker Park', 'Ukrainian Village', 'East Village']); // pri_neigh rows, 100 % in West Town
    expect(on('lake-view')).toContain('Wrigleyville');
    expect(on('near-west-side')).toContain('Little Italy'); // layer row "Little Italy, UIC": the campus part dropped
    expect(on('lincoln-park')).toContain('Old Town'); // layer row Old Town: 52.7 % Lincoln Park, 47.3 % Near North Side
    expect(on('near-north-side')).toContain('Old Town');
    const all = Object.values(chicagoAliases).flat().map((a) => a.name);
    for (const place of ['Grant Park', 'Millenium Park', 'Museum Campus', 'Jackson Park', 'Magnificent Mile', 'United Center']) {
      expect(all).not.toContain(place);
    }
  });

  it('title and first line carry the aliases (C-3 amendment), the bare name without', () => {
    expect(nameWithAliases('West Town', [{ name: 'Wicker Park', source: 's' }, { name: 'Ukrainian Village', source: 's' }]))
      .toBe('West Town (Wicker Park, Ukrainian Village)');
    expect(nameWithAliases('West Town', [])).toBe('West Town');
    expect(nameWithAliases('West Town', undefined)).toBe('West Town');
  });

  it('title capped at 3 aliases, largest overlap first; the first line keeps all (owner 17 Dec, second message)', () => {
    // real file rows: Near North Side holds 5 layer rows (pri_neigh), ordered by overlap area with the community area
    const nns = chicagoAliases['near-north-side'];
    expect(nns.map((a) => a.name)).toEqual(['River North', 'Streeterville', 'Old Town', 'Gold Coast', 'Rush & Division']);
    expect(titleWithAliases('Near North Side', nns)).toBe('Near North Side (River North, Streeterville, Old Town)');
    expect(nameWithAliases('Near North Side', nns))
      .toBe('Near North Side (River North, Streeterville, Old Town, Gold Coast, Rush & Division)');
    expect(titleWithAliases('West Town', chicagoAliases['west-town'])).toBe('West Town (Wicker Park, Ukrainian Village, East Village)');
    // Old Town is 52.7 % Lincoln Park, so Sheffield & DePaul (wholly inside) overlaps more and comes first
    expect(chicagoAliases['lincoln-park'].map((a) => a.name)).toEqual(['Sheffield & DePaul', 'Old Town']);
  });

  it('group labels from sec_neigh under the same 25 % rule (owner 17 Dec, second message)', () => {
    const on = (slug: string) => (chicagoAliases[slug] ?? []).map((a) => a.name);
    expect(on('grand-boulevard')).toContain('Bronzeville'); // sec_neigh BRONZEVILLE over pri Grand Boulevard + Douglas
    expect(on('douglas')).toContain('Bronzeville');
    expect(on('new-city')).toContain('Back of the Yards'); // sec_neigh BACK OF THE YARDS over New City + Fuller Park
    expect(on('fuller-park')).not.toContain('Back of the Yards'); // under 25 % of the group's polygon
    expect(on('chicago-lawn')).toEqual(['Marquette Park']); // "MARQUETTE PARK,GAGE PARK": the Chicago Lawn row
    expect(on('gage-park')).not.toContain('Marquette Park');
    const all = Object.values(chicagoAliases).flat();
    for (const left of ['Midway Airport', 'Uic', 'Belmont Craigin']) expect(all.map((a) => a.name)).not.toContain(left);
    for (const a of all.filter((x) => x.name === 'Bronzeville')) expect(a.source).toContain('sec_neigh');
  });
});
