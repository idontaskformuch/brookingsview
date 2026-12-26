/** /winter-parking-ban/ (owner 26 Dec 2026). Streets: the city's rows of 26 Dec (Data Portal mcad-r2g5 and i6k4-giaj), as built into
 *  data/winter-parking/chicago_il.json. QA build.winter-parking. */
import { describe, expect, it } from 'vitest';
import { areaStreets, streetLines, winterParkingData, winterParkingSeason } from './winter-parking';
import { chicagoAreaRecords } from './chicago-areas';

const data = winterParkingData('chicago_il')!;

describe('winter parking streets', () => {
  it('all 20 overnight stretches, the snow routes, and only real areas', () => {
    expect(data.updated).toBe('2021-12-06');
    expect(data.overnight).toHaveLength(20);
    expect(data.snow.length).toBeGreaterThan(130);
    const slugs = new Set(chicagoAreaRecords().map((a) => a.slug));
    for (const s of Object.keys(data.areas)) expect(slugs.has(s), s).toBe(true);
    for (const kind of ['overnight', 'snow'] as const) {
      const used = new Set(Object.values(data.areas).flatMap((a) => a[kind] ?? []));
      expect(data[kind].filter((_, i) => !used.has(i)), kind).toEqual([]);
    }
  });
  it('a street is one line with all its stretches (Kedzie Avenue, objectid 45 and 117)', () => {
    expect(streetLines(data.overnight).find((l) => l.street === 'Kedzie Avenue')!.limits).toBe('Moffat Street to Milwaukee Avenue; North Avenue to 87th Street');
    expect(streetLines([{ street: 'LaSalle Drive' }])).toEqual([{ street: 'LaSalle Drive', limits: null }]);
  });
  it('objectid 108 says 103rd Street and lies on 106th (owner 26 Dec 2026); Congress Parkway has its new name', () => {
    const line = (street: string) => streetLines(data.overnight).find((l) => l.street === street)!.limits;
    expect(line('106th Street')).toBe('Torrence Avenue to State Line Road');
    expect(line('103rd Street')).toBe('Torrence Avenue to Kedzie Avenue');
    expect(areaStreets('chicago_il', 'east-side')!.overnight.map((l) => l.street)).toContain('106th Street');
    expect(areaStreets('chicago_il', 'east-side')!.overnight.map((l) => l.street)).not.toContain('103rd Street');
    expect(line('State Street')).toBe('Ida B. Wells Drive (formerly Congress Parkway) to Cermak Road');
  });
  it('Logan Square: Milwaukee and Kedzie overnight; Lake View has snow routes only; O\'Hare nothing', () => {
    expect(areaStreets('chicago_il', 'logan-square')!.overnight.map((l) => l.street)).toEqual(['Kedzie Avenue', 'Milwaukee Avenue']);
    const lakeView = areaStreets('chicago_il', 'lake-view')!;
    expect(lakeView.overnight).toEqual([]);
    expect(lakeView.snow.map((l) => l.street)).toContain('Belmont Avenue');
    expect(areaStreets('chicago_il', 'ohare')).toBeNull();
    expect(areaStreets('broomfield_co', 'loop')).toBeNull();
  });
  it('on the area pages November 1 to April 1', () => {
    expect(['2026-10-31', '2026-11-01', '2026-12-26', '2027-04-01', '2027-04-02'].map(winterParkingSeason)).toEqual([false, true, true, true, false]);
  });
});
