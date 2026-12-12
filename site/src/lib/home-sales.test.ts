import { describe, expect, it } from 'vitest';
import { isOutlierSale } from './home-sales';
import { thresholdsForTown } from './thresholds.mjs';

// The floor is market-specific (configs/moreno_valley_ca.json features.housing_market, multi-authority A5c); the suite builds as Brookings,
// which has no housing values, so the tests pass Moreno Valley's floor.
const OUTLIER_PRICE_FLOOR = thresholdsForTown('moreno_valley_ca').housing!.outlierPriceFloor;
import { formatPrice } from './db';

describe('formatPrice with a numeric string (real DB driver behavior)', () => {
  // Real bug, caught by inspecting an actual built page: Postgres NUMERIC
  // columns (sale_price, salary_min/max, ...) come back from the neon
  // serverless driver as JS strings, not numbers, despite the TypeScript
  // types claiming `number` -- confirmed live: a real property page
  // rendered "$620000" instead of "$620,000". `value.toLocaleString()`
  // silently no-ops on a string (String.prototype.toLocaleString ignores
  // its formatting arguments), so any code that calls .toLocaleString()
  // directly on a DB-sourced "number" field has this bug; formatPrice()
  // (already used correctly by jobs.astro's salary display) uses
  // Intl.NumberFormat().format(), which DOES coerce a numeric string --
  // this test pins that behavior so a future refactor can't silently
  // regress it back to the broken pattern.
  it('formats a numeric string with commas, not verbatim', () => {
    // @ts-expect-error -- deliberately passing what the DB driver actually returns
    expect(formatPrice('620000')).toBe('$620,000');
  });
  it('formats a real number the same way', () => {
    expect(formatPrice(620000)).toBe('$620,000');
  });
});

describe('isOutlierSale', () => {
  it('flags a sub-threshold sale', () => {
    expect(isOutlierSale(500, OUTLIER_PRICE_FLOOR)).toBe(true);
    expect(isOutlierSale(OUTLIER_PRICE_FLOOR - 1, OUTLIER_PRICE_FLOOR)).toBe(true);
  });
  it('does not flag a real market sale', () => {
    expect(isOutlierSale(OUTLIER_PRICE_FLOOR, OUTLIER_PRICE_FLOOR)).toBe(false);
    expect(isOutlierSale(450_000, OUTLIER_PRICE_FLOOR)).toBe(false);
  });
  it('does not flag null or zero', () => {
    expect(isOutlierSale(null, OUTLIER_PRICE_FLOOR)).toBe(false);
    expect(isOutlierSale(0, OUTLIER_PRICE_FLOOR)).toBe(false);
  });
});
