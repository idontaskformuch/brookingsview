/** Chicago's /christmas-tree-recycling/ (owner 26 Dec 2026). Sites: the city's page as copied by the owner that day. QA build.tree-recycling. */
import { describe, expect, it } from 'vitest';
import { TREE_PATH, treePageFor, treeRow, treeSitesInArea } from './tree-recycling';
import { chicagoAreaRecords } from './chicago-areas';
import { holidayEffectRules } from '../config/public-holidays/effects';
import { seasonalErrandsFor } from './seasonal-errands';

const page = treePageFor('chicago_il')!;

describe('Chicago Christmas tree recycling', () => {
  it('exactly 27 sites, exactly six with mulch, each in a real area', () => {
    expect(page.sites).toHaveLength(27);
    expect(new Set(page.sites.map((s) => s.name)).size).toBe(27);
    expect(page.sites.filter((s) => s.mulch).map((s) => s.name)).toEqual(['Forestry Site', 'Lincoln Park', 'Margate Park', 'Mt. Greenwood Park', 'North Park Village', 'Warren Park']);
    const slugs = new Set(chicagoAreaRecords().map((a) => a.slug));
    for (const s of page.sites) expect(slugs.has(s.area), s.name).toBe(true);
  });
  it('mulch is said on its own rows only', () => {
    expect(page.sites.map((s) => treeRow(s, null).hours).filter(Boolean)).toEqual(Array(6).fill('Free mulch from January 12'));
  });
  it('on the area pages through January 23', () => {
    expect(treeSitesInArea('chicago_il', 'west-town', '2027-01-23').map((s) => s.name)).toEqual(['Humboldt Park Boathouse', 'Walsh Park']);
    expect(treeSitesInArea('chicago_il', 'west-town', '2027-01-24')).toEqual([]);
    expect(treeSitesInArea('chicago_il', 'hyde-park', '2026-12-27')).toEqual([]);
  });
  it('/new-year/ and /holidays/ (Martin Luther King Jr. Day) link to it, as Broomfield\'s', () => {
    expect(seasonalErrandsFor('chicago_il').map((e) => e.href)).toEqual([TREE_PATH]);
    const rule = holidayEffectRules('chicago_il').find((r) => r.href === TREE_PATH)!;
    expect(rule.matches(Date.parse('2027-01-18T00:00:00Z'))).toBe(true);
    expect(rule.matches(Date.parse('2027-02-15T00:00:00Z'))).toBe(false);
    expect(treePageFor('broomfield_co')).toBeNull();
  });
});
