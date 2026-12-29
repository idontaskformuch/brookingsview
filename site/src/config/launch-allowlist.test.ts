import { describe, expect, it } from 'vitest';
import { LAUNCH_ALLOWLIST, launchAllowed, normalizeLaunchPath } from './launch-allowlist.mjs';
import { MAX_NEW_INDEXABLE } from '../../scripts/new-indexable.mjs';
import { chicagoAreaRecords } from '../lib/chicago-areas';

// Owner 19 Dec 2026 (fifteenth + eighteenth messages): batch 1 = 17 site pages + /area/ + 12 hubs, the Loop instead of New City.
describe('launch allowlist', () => {
  const list: string[] = LAUNCH_ALLOWLIST.chicago_il;

  it('Chicago: batch 1 (30 paths, the new-indexable limit) and the pages added since (owner 23 Dec 2026), all distinct', () => {
    expect(list).toHaveLength(60);
    expect(new Set(list).size).toBe(60);
    expect(list.slice(30)).toEqual(['/sports/', '/weather/', '/school-calendar/', '/tonight/', '/this-weekend/', '/whats-on/', '/warming-centers/', '/open-late/', '/live-music/', '/winter-parking-ban/', '/christmas-tree-recycling/', '/help/',
      '/sports/chicago-bulls/', '/sports/chicago-blackhawks/', '/sports/chicago-fire-fc/', '/sports/chicago-sky/', '/sports/chicago-wolves/',
      '/sports/adaptive/', '/sports/pickleball/', '/sports/table-tennis/', '/sports/boxing/', '/sports/archery/', '/sports/bowling/', '/sports/roller-derby/', '/sports/curling/',
      '/sports/veterans/', '/sports/open-swim/', '/sports/volleyball/', '/sports/badminton/', '/sports/floor-hockey/']);
    expect(list.length - 47) // new on 28 and 29 Dec 2026
      .toBeLessThanOrEqual(MAX_NEW_INDEXABLE);
    expect(list).toContain('/area/loop/');
    expect(list).not.toContain('/area/new-city/');
  });

  it('every hub on the list is a real community area', () => {
    const slugs = new Set(chicagoAreaRecords().map((a) => a.slug));
    const hubs = list.filter((p) => p.startsWith('/area/') && p !== '/area/');
    expect(hubs).toHaveLength(12);
    for (const h of hubs) expect(slugs.has(h.split('/')[2]), h).toBe(true);
  });

  it('holds back everything else in Chicago, nothing in a town without a list', () => {
    expect(launchAllowed('chicago_il', '/area/loop/')).toBe(true);
    expect(launchAllowed('chicago_il', '/area/loop')).toBe(true);
    expect(launchAllowed('chicago_il', '/area/new-city/')).toBe(false);
    expect(launchAllowed('chicago_il', '/facilities/cpl-albany-park/')).toBe(false);
    expect(launchAllowed('chicago_il', '/this-week/')).toBe(false);
    expect(launchAllowed('broomfield_co', '/facilities/anything/')).toBe(true);
    expect(normalizeLaunchPath('/llms.txt')).toBe('/llms.txt');
  });
});
