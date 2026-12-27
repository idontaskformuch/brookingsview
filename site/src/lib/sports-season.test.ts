import { describe, expect, it } from 'vitest';
import { ymd } from './sports-season';

describe('game_date shapes', () => {
  it('accepts a Date built from local y/m/d as well as a string (the driver returns both)', () => {
    expect(ymd(new Date(2026, 10, 5))).toBe('2026-11-05');
    expect(ymd('2026-11-05')).toBe('2026-11-05');
  });
});
