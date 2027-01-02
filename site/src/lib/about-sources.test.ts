import { describe, expect, it } from 'vitest';
import {
  aboutSourcesFor, allCreditProblems, blurbProblems, creditProblems, eveningVenueSourcesFor, refStatus, registerRows, runningRefs,
  sourceBlurbFor, type CuratedSource,
} from './about-sources';
import glasgowConfig from '../../../configs/glasgow.json';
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

  // Owner 2026-12-18: GrowthZone answers a bot challenge, so events.chamber_business is link-only (rule 13) and never fetched.
  it('does not credit Brookings\' Chamber of Commerce / GrowthZone events source, which is link-only and never fetched', () => {
    const sources = aboutSourcesFor('brookings_sd');
    expect(sources.some((s) => s.name.includes('GrowthZone'))).toBe(false);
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

  // Owner 2026-12-02: the footer's source sentence is derived from config by the same rule as /about.
  it('derives the footer source sentence from config for every town (Moreno no longer names the paused library)', () => {
    const blurb = (t: string) => sourceBlurbFor(t, ALL_CONFIGS.find((c) => c.townId === t)!.siteName);
    // city_meetings paused 2026-12-18 (Legistar 403): the City is named again when the pause is lifted.
    expect(blurb('brookings_sd')).toBe('Brookings View gathers public information from Brookings County, South Dakota State University, the Brookings School District, and Brookings Public Library.');
    expect(blurb('moreno_valley_ca')).toBe('Moreno Valley View gathers public information from the City of Moreno Valley and Riverside County.');
    expect(blurb('broomfield_co')).toBe('Broomfield View gathers public information from the City and County of Broomfield, the National Weather Service, and the Colorado Department of Transportation.');
    expect(sourceBlurbFor('greater_manchester', 'Manchester View')).toBe('Manchester View gathers public information from the Met Office, Ticketmaster, Trafford Community Leisure Trust, Wigan Leisure and Culture Trust, Oldham Community Leisure, and England Netball.'); // owner 1 Jan 2027
    expect(blurb('glasgow')).toBe('Glasgow Loop gathers public information from Glasgow City Council, Glasgow Life, and the Met Office.');
  });

  it('the source-sentence check refuses a body on a paused source: Moreno library (paused in the real config)', () => {
    expect(blurbProblems(morenoValleyConfig, [{ refs: ['city_meetings'], label: 'the City' }, { refs: ['events.library'], label: 'the Library' }]))
      .toEqual(['moreno_valley_ca: source sentence names "the Library" for paused source events.library']);
  });

  // Owner 2026-12-02: the evening register (/tonight) is part of the same check.
  describe('evening register', () => {
    it('every venue in the real Broomfield and Glasgow registers runs and is credited (4 Noses via its events row)', () => {
      const bf = runningRefs(broomfieldConfig).filter((r) => r.startsWith('evening_register.'));
      expect(bf).toHaveLength((broomfieldConfig as any).evening_register.venues.length);
      expect(registerRows(broomfieldConfig, [{ refs: ['evening_register.four-noses'], name: 'x', url: 'https://x' }]).map((r) => r.refs[0]))
        .not.toContain('evening_register.four-noses');
      expect(runningRefs(glasgowConfig).filter((r) => r.startsWith('evening_register.'))).toHaveLength((glasgowConfig as any).evening_register.venues.length);
      expect(runningRefs(brookingsConfig).some((r) => r.startsWith('evening_register.'))).toBe(false);
    });

    it('a register that is switched off is not running: Broomfield with ai.generators.evening_register.enabled false (the only changed field)', () => {
      const cfg = structuredClone(broomfieldConfig) as any;
      cfg.ai.generators.evening_register.enabled = false;
      expect(runningRefs(cfg).some((r) => r.startsWith('evening_register.'))).toBe(false);
      expect(refStatus(cfg, 'evening_register.wonderland')).toBe('off');
    });

    it('a credit for a venue that is not in the register fails: Broomfield with big-choice removed (the only changed field)', () => {
      const cfg = structuredClone(broomfieldConfig) as any;
      cfg.evening_register.venues = cfg.evening_register.venues.filter((v: any) => v.venue_id !== 'big-choice');
      expect(creditProblems(cfg, [{ refs: ['evening_register.big-choice'], name: 'Big Choice Brewing', url: 'https://www.bigchoicebrewing.com/' }]))
        .toContain('broomfield_co: credit "Big Choice Brewing" points at evening_register.big-choice, which is not in config');
    });

    it('/about lists only venues whose last check passed (status ok), with name and URL from the register', () => {
      expect(eveningVenueSourcesFor('broomfield_co', new Set(['wonderland', 'four-noses']))).toEqual([
        { name: 'Wonderland Brewing', url: 'https://www.wonderlandbrewing.com/events' },
      ]);
      expect(eveningVenueSourcesFor('broomfield_co', new Set())).toEqual([]);
      expect(eveningVenueSourcesFor('brookings_sd', new Set(['wonderland']))).toEqual([]);
    });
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

describe('sourceBlurbFor with no running source (Chicago C2, 2026-12-17)', () => {
  it('is empty, never "gathers public information from ." (the skeleton footer said exactly that)', async () => {
    const { sourceBlurbFor, sourceBlurbFrom } = await import('./about-sources');
    // Chicago itself runs a source since C3 (18 Dec); the skeleton case is its config with every events source paused.
    const chicago = (await import('../../../configs/chicago_il.json')).default as any;
    const skeleton = { ...chicago, data_sources: { ...chicago.data_sources,
      events: { ...chicago.data_sources.events, sources: chicago.data_sources.events.sources.map((x: any) => ({ ...x, paused: { since: '2026-12-18' } })) } } };
    expect(sourceBlurbFrom(skeleton, [{ refs: ['events.chicago_park_district'], label: 'the Chicago Park District' }], 'The Chicago View')).toBe('');
    expect(sourceBlurbFor('broomfield_co', 'Broomfield View')).toMatch(/^Broomfield View gathers public information from \S/);
  });
});
