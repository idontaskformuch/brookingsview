import { describe, expect, it } from 'vitest';
import {
  AREA_STALE_DAYS, areaMeetingStats, areaOfPlace, areasAZ, daysBetween, hubIndexDecision, hubLead, hubTitle, indexPageIndexable,
  meetingInArea, type AuthorityMeetingStats,
} from './areas';
import { ALL_CONFIGS, type AreasConfig } from './site-config';
import { townGeo } from './place-locality';
import { areasInNav } from './nav-sections';

// Glasgow's real record (site-config.ts, A7a) and real rows. CLAUDE.md 15: an edge case without a real row is a real row with ONE
// field changed, named in the test.
const GLASGOW = ALL_CONFIGS.find((c) => c.townId === 'glasgow')!;
const AREAS = GLASGOW.areas!;
const GLA = AREAS.list[0];
const GEO = townGeo({ townId: 'glasgow', cityName: 'Glasgow' });

// places rows (13 Dec 2026)
const GREEN_FC = { address: 'Kings Drive, Glasgow G40 1HB', postal_code: 'G40 1HB' }; // glasgow/glasgow-green-football-centre (cache: S12000049)
const PROVANDS = { address: 'Castle Street, Glasgow G4 0RB', postal_code: 'G4 0RB' };  // glasgow/provands-lordship (cache: unknown to postcodes.io)

// meetings rows (town glasgow, authority_id NULL, 13 Dec 2026): id 15198 'Glasgow City Council' 2026-12-10, created 2026-11-12;
// newest scrape in the town 2026-12-07 (id 15315). getMeetingAuthorityStats() for glasgow = one NULL group of 70.
const GLASGOW_STATS: AuthorityMeetingStats = { authorityId: null, meetings: 70, lastHeldYmd: '2026-12-10', newestScrapedYmd: '2026-12-07' };

// A 3-area test config built from Glasgow's record (only slug/name/authorityId/gss changed; the A0 plan's "test town config").
const PA1_GSS = 'S12000038'; // Renfrewshire, the cache's real entry for PA1 1JF
const MULTI: AreasConfig = {
  label: 'Councils', lookup: 'uk-postcode', indexable: true, list: [
    { ...GLA, meetingsVerifiedOn: '2026-12-13' },
    { ...GLA, slug: 'renfrewshire', name: 'Renfrewshire', council: 'Renfrewshire Council', authorityId: 'gla_renfrewshire', gss: PA1_GSS },
    { ...GLA, slug: 'buckinghamshire', name: 'Buckinghamshire', council: 'Buckinghamshire Council', authorityId: 'gla_bucks', gss: 'E06000060' },
  ],
};

describe('config', () => {
  it("inTown.authorities is the areas' GSS list (one source of truth)", () => {
    for (const c of ALL_CONFIGS.filter((x) => x.areas)) {
      const gss = c.areas!.list.map((a) => a.gss).filter(Boolean).sort();
      expect([...(c.inTown.authorities ?? [])].sort(), c.townId).toEqual(gss);
    }
  });
  it('slugs are unique and URL-safe; Glasgow is noindex for good (decision 1)', () => {
    for (const c of ALL_CONFIGS.filter((x) => x.areas)) {
      const slugs = c.areas!.list.map((a) => a.slug);
      expect(new Set(slugs).size, c.townId).toBe(slugs.length);
      for (const s of slugs) expect(s).toMatch(/^[a-z0-9-]+$/);
    }
    expect(AREAS.indexable).toBe(false);
    expect(GLA.meetingsVerifiedOn).toBeUndefined();
  });
  it('the bin finder is the same link the Christmas page uses', () => {
    expect(GLA.binFinder?.url).toBe('https://www.glasgow.gov.uk/article/1524/Bin-Collection-Days');
  });
});

describe('areaOfPlace', () => {
  it('a postcode in the council area -> that area', () => {
    expect(areaOfPlace(GREEN_FC, AREAS, GEO)?.slug).toBe('glasgow');
  });
  it('single area: a postcode unknown to postcodes.io, address names the town -> the one area', () => {
    expect(areaOfPlace(PROVANDS, AREAS, GEO)?.slug).toBe('glasgow');
  });
  it("another council's postcode -> no area, even with 'Glasgow' in the address (GREEN_FC, postal_code changed to PA1 1JF)", () => {
    expect(areaOfPlace({ ...GREEN_FC, address: 'Kings Drive, Glasgow', postal_code: 'PA1 1JF' }, AREAS, GEO)).toBeNull();
  });
  it('no signal at all -> no area, never guessed (GREEN_FC, address and postal_code removed)', () => {
    expect(areaOfPlace({ address: null, postal_code: null }, AREAS, GEO)).toBeNull();
  });
  it('multi-area: the postcode picks one of several; an unknown postcode picks none', () => {
    expect(areaOfPlace({ ...GREEN_FC, address: 'Kings Drive, Glasgow', postal_code: 'PA1 1JF' }, MULTI, GEO)?.slug).toBe('renfrewshire');
    expect(areaOfPlace(GREEN_FC, MULTI, GEO)?.slug).toBe('glasgow');
    expect(areaOfPlace(PROVANDS, MULTI, GEO)).toBeNull();
  });
});

describe('meetings per area', () => {
  it('NULL authority_id: the one area of a single-area site, no hub of a multi-area site', () => {
    expect(meetingInArea(null, GLA, AREAS)).toBe(true);
    expect(meetingInArea(null, MULTI.list[0], MULTI)).toBe(false);
  });
  it('a set authority_id belongs to its own area only (meeting 15198, authority_id changed to gla_renfrewshire)', () => {
    expect(meetingInArea('gla_renfrewshire', MULTI.list[1], MULTI)).toBe(true);
    expect(meetingInArea('gla_renfrewshire', MULTI.list[0], MULTI)).toBe(false);
  });
  it('areaMeetingStats merges only the rows of the area', () => {
    expect(areaMeetingStats([GLASGOW_STATS], GLA, AREAS)).toEqual({ ...GLASGOW_STATS, authorityId: 'gla_glasgow_city' });
    const rows = [GLASGOW_STATS, { ...GLASGOW_STATS, authorityId: 'gla_renfrewshire', meetings: 4 }];
    expect(areaMeetingStats(rows, MULTI.list[1], MULTI).meetings).toBe(4);
    expect(areaMeetingStats(rows, MULTI.list[0], MULTI).meetings).toBe(0);
  });
});

describe('hubIndexDecision (D6, D3, decision 4: 120 days, back only after a new scrape)', () => {
  const verified = MULTI.list[0];
  const base = { areas: MULTI, area: verified, stats: GLASGOW_STATS, blocksWithRows: 3 };
  it('the site flag wins: Glasgow is noindex whatever the data says', () => {
    expect(hubIndexDecision({ ...base, areas: AREAS, area: GLA, todayYmd: '2026-12-13' })).toEqual({ indexable: false, reason: 'site-noindex', alert: null });
  });
  it('unverified -> noindex, no alert', () => {
    expect(hubIndexDecision({ ...base, area: MULTI.list[1], todayYmd: '2026-12-13' }).reason).toBe('unverified');
  });
  it('verified, a meeting 3 days ago -> indexable', () => {
    expect(hubIndexDecision({ ...base, todayYmd: '2026-12-13' })).toEqual({ indexable: true, reason: 'indexable', alert: null });
  });
  it('a summer recess: day 120 still indexable, day 121 drops with an alert', () => {
    expect(daysBetween('2026-12-10', '2027-04-09')).toBe(AREA_STALE_DAYS);
    expect(hubIndexDecision({ ...base, todayYmd: '2027-04-09' }).indexable).toBe(true);
    const dropped = hubIndexDecision({ ...base, todayYmd: '2027-04-10' });
    expect(dropped.indexable).toBe(false);
    expect(dropped.reason).toBe('stale');
    expect(dropped.alert).toContain('no meeting since 2026-12-10');
  });
  it('after the drop, an old upcoming row does not bring it back; a NEW scrape does (newestScrapedYmd changed)', () => {
    const scrapedBeforeDrop = { ...GLASGOW_STATS, newestScrapedYmd: '2027-04-09' };
    expect(hubIndexDecision({ ...base, stats: scrapedBeforeDrop, todayYmd: '2027-05-01' }).indexable).toBe(false);
    const scrapedAfterDrop = { ...GLASGOW_STATS, newestScrapedYmd: '2027-04-11' };
    expect(hubIndexDecision({ ...base, stats: scrapedAfterDrop, todayYmd: '2027-05-01' })).toEqual({ indexable: true, reason: 'indexable', alert: null });
  });
  it('verified with no meetings at all -> noindex with an alert', () => {
    const d = hubIndexDecision({ ...base, stats: { authorityId: null, meetings: 0, lastHeldYmd: null, newestScrapedYmd: null }, todayYmd: '2026-12-13' });
    expect(d.reason).toBe('no-meetings');
    expect(d.alert).not.toBeNull();
  });
  it('thin: fewer than 2 blocks with rows -> noindex, no alert', () => {
    expect(hubIndexDecision({ ...base, blocksWithRows: 1, todayYmd: '2026-12-13' })).toEqual({ indexable: false, reason: 'thin', alert: null });
  });
  it('the /area/ index is indexable only when a hub is', () => {
    expect(indexPageIndexable([{ indexable: false, reason: 'site-noindex', alert: null }])).toBe(false);
    expect(indexPageIndexable([{ indexable: false, reason: 'thin', alert: null }, { indexable: true, reason: 'indexable', alert: null }])).toBe(true);
  });
});

describe('template strings', () => {
  it('lead: each half only when its block is on the page', () => {
    expect(hubLead(GLA, { comingUp: true, binFinder: true }))
      .toBe("Glasgow City is run by Glasgow City Council. Here is what's coming up and where to check your bin day.");
    expect(hubLead(GLA, { comingUp: false, binFinder: true }))
      .toBe('Glasgow City is run by Glasgow City Council. Here is where to check your bin day.');
    expect(hubLead(GLA, { comingUp: false, binFinder: false })).toBe('Glasgow City is run by Glasgow City Council.');
  });
  it('title names only what the page offers', () => {
    expect(hubTitle(GLA, { meetings: true, binFinder: true, events: true })).toBe('Glasgow City: council meetings, bin day and events');
    expect(hubTitle(GLA, { meetings: false, binFinder: true, events: false })).toBe('Glasgow City: bin day');
    expect(hubTitle(GLA, { meetings: false, binFinder: false, events: false })).toBe('Glasgow City');
  });
  it('A-Z and the nav rule (2+ areas)', () => {
    expect(areasAZ(MULTI).map((a) => a.slug)).toEqual(['buckinghamshire', 'glasgow', 'renfrewshire']);
    expect(areasInNav({ areas: AREAS })).toBe(false);
    expect(areasInNav({ areas: MULTI })).toBe(true);
    expect(areasInNav({ areas: undefined })).toBe(false);
  });
});

// Owner 13 Dec (change 6): a site without areas has no /area/ at all -- a real 404, not a 302 to the front page (a redirect for a
// section that does not exist reads as a soft 404). Fails before the fix: the Worker had '/area/' -> '/' 302 for the three US towns
// and pages/area/index.astro wrote a redirect stub there.
describe('/area/ on a site without areas', () => {
  it('the Worker has no static-gate redirect for /area/ in any town', async () => {
    const { resolveStaticGateRedirect } = await import('../../server/_shared');
    for (const c of ALL_CONFIGS) expect(resolveStaticGateRedirect('/area/', c.townId), c.townId).toBeNull();
  });
  it('the index page is a dynamic route that builds nothing without areas', async () => {
    const { readFileSync, existsSync } = await import('node:fs');
    const pages = new URL('../pages/', import.meta.url);
    expect(existsSync(new URL('area/index.astro', pages))).toBe(false);
    const src = readFileSync(new URL('[area].astro', pages), 'utf8');
    expect(src).toContain("(await loadAreas()) ? [{ params: { area: 'area' } }] : []");
    expect(src).not.toMatch(/Astro\.redirect/);
  });
  it('only Glasgow has areas', () => {
    expect(ALL_CONFIGS.filter((c) => c.areas).map((c) => c.townId)).toEqual(['glasgow']);
  });
});
