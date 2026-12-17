/** Chicago A9 C1: the 77 community areas, their slugs (C-5) and the alias file (C-3). Data from the City of Chicago Data Portal
 *  (igwz-8jzy), saved 17 Dec 2026, made by scripts/build_chicago_areas.py. */
import { readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { chicagoAliases, chicagoAreaRecords, nameWithAliases, CHICAGO_AUTHORITY_ID } from './chicago-areas';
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

  it('title and first line carry the aliases (C-3 amendment), the bare name without', () => {
    expect(nameWithAliases('West Town', [{ name: 'Wicker Park', source: 's' }, { name: 'Ukrainian Village', source: 's' }]))
      .toBe('West Town (Wicker Park, Ukrainian Village)');
    expect(nameWithAliases('West Town', [])).toBe('West Town');
    expect(nameWithAliases('West Town', undefined)).toBe('West Town');
  });
});
