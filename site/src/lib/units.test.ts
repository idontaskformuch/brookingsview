import { describe, expect, it } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { DAY_MS, KM_PER_MILE, METERS_PER_MILE, SIXTY_DAYS_MS } from './units';

// Multi-authority A5b (owner 2026-12-12): one definition per unit instead of a copy per file.
describe('units', () => {
  it('values', () => {
    expect(DAY_MS).toBe(24 * 60 * 60 * 1000);
    expect(SIXTY_DAYS_MS).toBe(60 * DAY_MS);
    expect(METERS_PER_MILE).toBeCloseTo(KM_PER_MILE * 1000, 9);
  });

  it('no lib .ts file defines its own day-in-ms or miles conversion (month-gate.mjs keeps one: plain Node loads it)', () => {
    const dir = new URL('.', import.meta.url);
    const offenders = readdirSync(dir).filter((f) => /\.ts$/.test(f) && !/\.test\.|\.d\.ts$/.test(f) && f !== 'units.ts')
      .flatMap((f) => readFileSync(new URL(`./${f}`, dir), 'utf8').split('\n')
        .filter((l) => /^\s*(export )?const \w+ = (86_400_000|24 \* 60 \* 60 \* 1000|1609\.344|1\.609344|6_371_000|3958\.8);/.test(l))
        .map((l) => `${f}: ${l.trim()}`));
    expect(offenders).toEqual([]);
  });
});
