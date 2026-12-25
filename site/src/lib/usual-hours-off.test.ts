/** Owner 24 Dec 2026: Broomfield's /today/ and /tonight/ listed usual OpenStreetMap hours on Christmas Eve ("24 places open late").
 *  QA data.no-usual-hours-on-holidays. */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { ALL_CONFIGS } from './site-config';
import { isHolidayDay } from './open-tonight';
import { todayIndexVerdict } from './today-page';
import { heroFor } from './tonight-cards';
import { usualHoursOff } from './usual-hours-off';

const dayOf = (iso: string) => Date.parse(`${iso}T00:00:00Z`) / 86_400_000;

describe('usualHoursOff', () => {
  it('Dec 24, 25, 31 and Jan 1 in every town', () => {
    for (const c of ALL_CONFIGS) for (const d of ['2026-12-24', '2026-12-25', '2026-12-31', '2027-01-01']) expect(usualHoursOff(c, dayOf(d)), `${c.townId} ${d}`).toBe(true);
  });
  it('before the fix only Dec 25 of the four was held', () => {
    expect(['2026-12-24', '2026-12-25', '2026-12-31', '2027-01-01'].map((d) => isHolidayDay('us', dayOf(d)))).toEqual([false, true, false, false]);
  });
  it('ordinary days between them keep the list', () => {
    const broomfield = ALL_CONFIGS.find((c) => c.townId === 'broomfield_co')!;
    for (const d of ['2026-12-23', '2026-12-26', '2026-12-29', '2026-12-30', '2027-01-02']) expect(usualHoursOff(broomfield, dayOf(d)), d).toBe(false);
  });
  it('Broomfield: the list shows on the MLK weekend (17 + 18 Jan 2027), is hidden on 31 Dec, 4 July and Thanksgiving (owner 24 Dec)', () => {
    const broomfield = ALL_CONFIGS.find((c) => c.townId === 'broomfield_co')!;
    for (const d of ['2027-01-17', '2027-01-18', '2027-07-03', '2027-07-05', '2027-11-24']) expect(usualHoursOff(broomfield, dayOf(d)), d).toBe(false);
    for (const d of ['2026-12-31', '2027-07-04', '2026-11-26', '2027-11-25']) expect(usualHoursOff(broomfield, dayOf(d)), d).toBe(true);
  });
  it('Glasgow: also 26 Dec and 2 Jan, not the substitute days off (28 Dec, 4 Jan)', () => {
    const glasgow = ALL_CONFIGS.find((c) => c.townId === 'glasgow')!;
    for (const d of ['2026-12-26', '2027-01-02']) expect(usualHoursOff(glasgow, dayOf(d)), d).toBe(true);
    for (const d of ['2026-12-27', '2026-12-28', '2027-01-03', '2027-01-04', '2027-07-04']) expect(usualHoursOff(glasgow, dayOf(d)), d).toBe(false);
  });
});

describe('a hidden list leaves no text and no index change', () => {
  it('/tonight/ with no places and no events: no line at all', () => {
    expect(heroFor({ events: 0, late: 0, tomorrow: 0, word: 'tonight' })).toEqual({ kind: 'empty', text: '', tomorrow: null });
  });
  it('/today/ counts the block as on any other day, not from the hidden rows', () => {
    const src = readFileSync(new URL('../pages/today.astro', import.meta.url), 'utf8');
    expect(src).toMatch(/openTonightCounts = openTonightSection\(openTonightRows\(osm, \{ \.\.\.osmOpts, holiday: false \}\)/);
    expect(src).toMatch(/\n  openTonight: openTonightCounts,/);
    const cfg = { minBlocks: 3, requireOpenTonightData: true };
    expect(todayIndexVerdict(cfg, { weather: true, hours: true, openTonight: true }, true, '2026-12-24').indexable).toBe(true);
  });
  it('every page that lists OpenStreetMap places asks usualHoursOff', () => {
    for (const f of ['pages/today.astro', 'components/town-evening/TownTonight.astro', 'components/town-evening/TownWeekend.astro', 'components/rail/RailModules.astro']) {
      const src = readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');
      expect(src, f).toContain('usualHoursOff(siteConfig,');
      expect(src.replace(/hoursToday\([^;]*;/s, ''), f).not.toMatch(/isHolidayDay\(/);
    }
  });
});
