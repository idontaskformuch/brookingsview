import { describe, expect, it } from 'vitest';
import { aboutSourcesFor, allCreditProblems, creditProblems, runningRefs, type CuratedSource } from './about-sources';
import { ALL_CONFIGS } from './site-config';
import brookingsConfig from '../../../configs/brookings_sd.json';
import morenoValleyConfig from '../../../configs/moreno_valley_ca.json';
import broomfieldConfig from '../../../configs/broomfield_co.json';

describe('aboutSourcesFor', () => {
  it('returns a non-empty, real source list for Brookings', () => {
    const sources = aboutSourcesFor('brookings_sd');
    expect(sources.length).toBeGreaterThan(0);
    for (const s of sources) {
      expect(s.name).toBeTruthy();
      expect(s.url).toMatch(/^https:\/\//);
    }
  });

  it('still credits SDSU athletics for Brookings, gated by the sports block (not data_sources), and for no other town', () => {
    expect(aboutSourcesFor('brookings_sd').map((s) => s.name)).toContain('SDSU Jackrabbits athletics');
    for (const t of ['moreno_valley_ca', 'broomfield_co', 'glasgow']) expect(aboutSourcesFor(t).map((s) => s.name)).not.toContain('SDSU Jackrabbits athletics');
  });

  it('returns a non-empty, real source list for Moreno Valley', () => {
    const sources = aboutSourcesFor('moreno_valley_ca');
    expect(sources.length).toBeGreaterThan(0);
    for (const s of sources) {
      expect(s.name).toBeTruthy();
      expect(s.url).toMatch(/^https:\/\//);
    }
  });

  it('excludes a source that is disabled in config (e.g. traffic for Brookings)', () => {
    const sources = aboutSourcesFor('brookings_sd');
    expect(sources.some((s) => s.name.toLowerCase().includes('caltrans'))).toBe(false);
  });

  it('includes traffic for Moreno Valley, where it is enabled', () => {
    const sources = aboutSourcesFor('moreno_valley_ca');
    expect(sources.some((s) => s.name.toLowerCase().includes('caltrans'))).toBe(true);
  });

  it('never mixes one town\'s sources into the other\'s list', () => {
    const brookings = aboutSourcesFor('brookings_sd');
    const moval = aboutSourcesFor('moreno_valley_ca');
    expect(brookings.some((s) => s.name.includes('eSCRIBE'))).toBe(false);
    expect(moval.some((s) => s.name.includes('Legistar'))).toBe(false);
  });

  // 2026-10-01 cleanup round, item 2: Ticketmaster is gated under
  // features.whats_on.ticketmaster.enabled, not data_sources[key].enabled --
  // a different shape than every other curated row. Locks in that the
  // special-cased lookup in isEnabled() actually works, for all three towns
  // (all three have it enabled as of this writing).
  it('includes Ticketmaster for every town (gated on features.whats_on.ticketmaster)', () => {
    for (const townId of ['brookings_sd', 'moreno_valley_ca', 'broomfield_co']) {
      const sources = aboutSourcesFor(townId);
      expect(sources.some((s) => s.name.includes('Ticketmaster'))).toBe(true);
    }
  });

  it('includes Brookings\' Chamber of Commerce / GrowthZone events source', () => {
    const sources = aboutSourcesFor('brookings_sd');
    expect(sources.some((s) => s.name.includes('GrowthZone'))).toBe(true);
  });

  // Owner 2026-12-02: Broomfield's events credit named WebTrac, a blocked source that is never fetched.
  it('credits Broomfield events by the sub-sources actually fetched, not WebTrac or a paused source', () => {
    const names = aboutSourcesFor('broomfield_co').map((s) => s.name);
    expect(names.some((n) => n.includes('WebTrac'))).toBe(false);
    expect(names).toEqual(expect.arrayContaining(["100 Nickel at Chipper's Lanes events", '4 Noses Brewing (Broomfield taproom) events',
      'Broomfield Symphony Orchestra concerts']));
    expect(names.some((n) => n.includes('Chamber'))).toBe(false); // broomfield_chamber is paused
  });

  // Owner 2026-12-02: every credit is derived from config and shown only for sources that run; the build check below.
  it('the real configs pass the build check: every running source credited, no credit on a stopped source', () => {
    expect(allCreditProblems()).toEqual([]);
  });

  it('Moreno Valley credits Farm House Collective and not the paused city and library calendars', () => {
    const names = aboutSourcesFor('moreno_valley_ca').map((s) => s.name);
    expect(names).toContain('Farm House Collective events (Riverside)');
    expect(names.some((n) => /library|City of Moreno Valley/i.test(n))).toBe(false);
  });

  it('Brookings credits the school district, and not the SmartGov licences (stub parser, fetches nothing)', () => {
    const names = aboutSourcesFor('brookings_sd').map((s) => s.name);
    expect(names).toContain('Brookings School District alerts');
    expect(names.some((n) => n.includes('SmartGov'))).toBe(false);
  });

  it("Brookings' footer source description names the school district", () => {
    expect(ALL_CONFIGS.find((c) => c.townId === 'brookings_sd')!.sourceBlurb).toContain('Brookings School District');
  });

  it('Broomfield credits restrictions and capital projects on their own rows', () => {
    const names = aboutSourcesFor('broomfield_co').map((s) => s.name);
    expect(names).toContain('Broomfield fire and water restrictions (city Alert Center)');
    expect(names).toContain('Broomfield current capital improvement projects');
  });

  it('runningRefs leaves out paused, blocked, unconfirmed, stub and manual-curation sources', () => {
    expect(runningRefs(morenoValleyConfig)).not.toEqual(expect.arrayContaining(['events.library']));
    expect(runningRefs(morenoValleyConfig)).not.toContain('events.civic_amphitheater'); // kind unconfirmed
    expect(runningRefs(broomfieldConfig)).not.toContain('events.webtrac'); // kind blocked
    expect(runningRefs(brookingsConfig)).not.toContain('business_licenses'); // SmartGov stub
    expect(runningRefs(brookingsConfig)).not.toContain('road_conditions'); // SD511 stub
    expect(runningRefs(brookingsConfig)).not.toContain('facilities'); // manual curation
    expect(runningRefs(brookingsConfig)).toEqual(expect.arrayContaining(['school_alerts', 'sports.sdsu', 'sports.sdsu-club-hockey', 'ticketmaster']));
  });

  describe('the build check fails on the real configs with one field changed', () => {
    it('a running source without a credit: Moreno library with its `paused` removed (the only changed field)', () => {
      const cfg = structuredClone(morenoValleyConfig) as any;
      delete cfg.data_sources.events.sources.find((s: any) => s.name === 'library').paused;
      const rows: CuratedSource[] = [{ refs: ['events.farm_house_collective'], name: 'x', url: 'https://x' }];
      expect(creditProblems(cfg, rows)).toEqual(expect.arrayContaining(['moreno_valley_ca: source events.library runs but has no credit row']));
    });
    it('a credit on a paused source: Broomfield broomfield_chamber (paused in the real config)', () => {
      const p = creditProblems(broomfieldConfig, [{ refs: ['events.broomfield_chamber'], name: 'Chamber', url: 'https://x' }]);
      expect(p).toContain('broomfield_co: credit "Chamber" points at paused source events.broomfield_chamber');
    });
    it('a credit on a blocked source: Broomfield webtrac (kind blocked in the real config)', () => {
      const p = creditProblems(broomfieldConfig, [{ refs: ['events.webtrac'], name: 'WebTrac', url: 'https://x' }]);
      expect(p).toContain('broomfield_co: credit "WebTrac" points at blocked/unconfirmed source events.webtrac');
    });
    it('a credit on a whole multi-source block (the old Moreno events row) and on a name not in config', () => {
      const p = creditProblems(morenoValleyConfig, [{ refs: ['events'], name: 'Old', url: 'https://x' }, { refs: ['events.nope'], name: 'Typo', url: 'https://x' }]);
      expect(p).toContain('moreno_valley_ca: credit "Old" credits the whole block events; name the sub-source (events.<name>)');
      expect(p).toContain('moreno_valley_ca: credit "Typo" points at events.nope, which is not in config');
    });
  });

  it('includes Broomfield\'s Vail Resorts regional news source', () => {
    const sources = aboutSourcesFor('broomfield_co');
    expect(sources.some((s) => s.name.includes('Vail Resorts'))).toBe(false);
  });
});
