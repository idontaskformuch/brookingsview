import { describe, expect, it } from 'vitest';
import { ALL_CONFIGS } from './site-config';
import { areaIndexLead, hubHeading, hubTitle } from './areas';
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

describe('hub title and first line carry the C-3 aliases (owner 17 Dec 2026, again 19 Dec)', () => {
  const c = cfg('chicago_il');
  const area = (slug: string) => c.areas!.list.find((a) => a.slug === slug)!;
  const aka = (slug: string) => c.areas!.aliases?.[slug];
  it('West Town: three aliases, all in both', () => {
    expect(hubTitle(area('west-town'), { meetings: false, binFinder: false, events: true }, aka('west-town')))
      .toBe('West Town (Wicker Park, Ukrainian Village, East Village): events');
    expect(hubHeading(area('west-town'), aka('west-town'))).toBe('West Town (Wicker Park, Ukrainian Village, East Village)');
  });
  it('Near North Side: the title stops at three (largest overlap first), the first line has all five', () => {
    expect(hubTitle(area('near-north-side'), { meetings: false, binFinder: false, events: true }, aka('near-north-side')))
      .toBe('Near North Side (River North, Streeterville, Old Town): events');
    expect(hubHeading(area('near-north-side'), aka('near-north-side')))
      .toBe('Near North Side (River North, Streeterville, Old Town, Gold Coast, Rush & Division)');
  });
  it('an area without aliases keeps its plain name (Rogers Park has none in the alias file)', () => {
    expect(aka('rogers-park')).toBeUndefined();
    expect(hubHeading(area('rogers-park'), aka('rogers-park'))).toBe('Rogers Park');
  });
});
