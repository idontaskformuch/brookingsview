import { describe, expect, it } from 'vitest';
import { ALL_CONFIGS } from './site-config';
import { areaIndexLead } from './areas';
import { resolveNav } from './nav-sections';

const cfg = (id: string) => ALL_CONFIGS.find((c) => c.townId === id)!;

describe('/area/ index (Chicago C4, owner 19 Dec 2026)', () => {
  it("the lead counts the configured list (never a typed number)", () => {
    const c = cfg('chicago_il');
    expect(c.areas!.list).toHaveLength(77);
    expect(areaIndexLead(c.areas!, c.cityName)).toBe("Find your neighborhood by ZIP code or location, or pick it from Chicago's 77 community areas.");
  });

  it('aliases come from the cited alias file: West Town shows Wicker Park', () => {
    const names = (cfg('chicago_il').areas!.aliases?.['west-town'] ?? []).map((a) => a.name);
    expect(names).toContain('Wicker Park');
  });

  it('"Neighborhoods" is in Chicago\'s nav (group City) and links /area/', () => {
    const c = cfg('chicago_il');
    const nav = JSON.stringify(resolveNav(c.nav!, c));
    expect(nav).toContain('"/area/"');
    expect(nav).toContain('Neighborhoods');
  });
});
