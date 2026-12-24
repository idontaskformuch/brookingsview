/** QA build.portal-event-rows (owner 19 Dec 2026, fourth message). Real rows only (rule 15):
 *  tests/fixtures/chicago_portal_events/portal_events_2026-12-19.json, events table chicago_il read 19 Dec (ids named per test),
 *  and the branch closures of four CPL places (place_hours_exceptions written 19 Dec from the "Library Closures" records). */
import { LIBRARY_EARLY_CLOSE } from '../config/library-early-close';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import {
  audienceOf, branchListings, branchOf, isPortalStory, portalStories, titleWithoutVenue, type BranchClosures, type PortalEventRecord,
} from './portal-events';
import { linkTarget, ownPageHref } from './ai-text';
import { rowFromFeedItem, rowEnvFor } from './event-row';
import { makeRowFacts } from './event-row-facts';
import { hasOwnEventPage, isFreeEvent, type FeedItem } from './events';
import EventRow from '../components/ui/EventRow.astro';

const FIX = JSON.parse(readFileSync(fileURLToPath(new URL(
  '../../../tests/fixtures/chicago_portal_events/portal_events_2026-12-19.json', import.meta.url)), 'utf8'));
const records: PortalEventRecord[] = FIX.records;
const branches: BranchClosures[] = FIX.branches.map((b: any) => ({ ...b, dates: new Set(b.dates) }));
const rec = (id: number) => records.find((r) => r.id === id)!;
const TZ = 'America/Chicago';
const FROM = new Date('2026-12-19T06:00:00Z'); // 00:00 Chicago, 19 Dec
const build = (rs: PortalEventRecord[]) => portalStories(rs, branches, { tz: TZ, from: FROM, cplSource: 'chicago_public_library' });

describe('the " at <place>" fix: a trailing place that repeats the venue is dropped', () => {
  it.each([
    [338347, 'Cookies, Cocoa, and Crafts'], // at Rutherford Sayre / Rutherford Sayre Park
    [338371, 'Veterans Family Skate'], // at Morgan Park SC / Morgan Park Sports Center Park (Park No. 577): SC = Sports Center
    [338359, 'Seeds & Scenes'], // at NPV / North Park Village Nature Center Park
    [338391, 'Painting'], // at Eugene Field / Field (Eugene) Park
    [338411, "New Year's Eve At Noon Party"], // at Lincoln / Lincoln Park - Cultural Center: only the last " at "
  ])('record %i -> %s', (id, want) => {
    expect(titleWithoutVenue(rec(id).title!, rec(id).venue)).toBe(want);
  });
  it('keeps a title whose place is not the venue, and a record without a venue', () => {
    expect(titleWithoutVenue(rec(338991).title!, rec(338991).venue)).toBe("The Artist's Studio at the Library"); // Woodson Regional
    expect(titleWithoutVenue(rec(339744).title!, rec(339744).venue)).toBe(rec(339744).title); // "... at Map Room: Drive Your Plow ..."
    expect(titleWithoutVenue(rec(338452).title!, rec(338452).venue)).toBe('Girls Day of P.L.A.Y. at Bosley'); // venue null
  });
});

describe('CPL occurrences on a branch closure day are dropped', () => {
  it('Seed Library at Woodson Regional (338782): 25 Dec and 1 Jan are Library Closures days', () => {
    const r = rec(338782);
    const all = (r.raw_data!.occurrences as string[][]).map((o) => o[0]).filter((s) => Date.parse(s) >= FROM.getTime());
    const { stories, closedDropped } = build([r]);
    const days = stories.map((s) => s.occurs_at!.slice(0, 10));
    expect(all.some((s) => s.startsWith('2026-12-25'))).toBe(true);
    expect(days).not.toContain('2026-12-25');
    expect(closedDropped).toBe(all.filter((s) => branches.find((b) => b.name.startsWith('Woodson'))!.dates.has(s.slice(0, 10))).length);
    expect(stories.length).toBe(all.length - closedDropped);
  });
  it('finds the branch by name or by point; an off-site venue is no branch', () => {
    const pt = (id: number) => ({ lat: rec(id).raw_data!.lat, lon: rec(id).raw_data!.lon });
    expect(branchOf('Woodson Regional', pt(338782), branches)?.name).toBe('Woodson Regional Library, Chicago Public Library');
    expect(branchOf('Daley, Richard J.-Bridgeport', pt(339139), branches)?.name).toBe('Daley, Richard J. Branch, Chicago Public Library');
    expect(branchOf('Map Room', pt(339744), branches)).toBeNull(); // 585 m from Bucktown-Wicker Park
  });
});

describe('one listing per occurrence, linking the publisher\'s own page, no /s/ page', () => {
  const { stories } = build([rec(338825)]); // ESL Conversation Cafe, McKinley Park, 5 grouped dates
  it('each date links its own BiblioCommons page', () => {
    expect(stories.map((s) => s.source_url)).toEqual(
      (rec(338825).raw_data!.occurrences as string[][]).map((o) => o[2]));
    for (const s of stories) {
      expect(isPortalStory(s)).toBe(true);
      expect(ownPageHref(s)).toBeNull();
      expect(linkTarget(s)).toBe(s.source_url);
    }
  });
  it('the row: no /s/ link, publisher credit linked to the same page, no price', async () => {
    const env = rowEnvFor({ timezone: TZ, cityName: 'Chicago', country: 'us' }, FROM);
    const facts = makeRowFacts({ cityName: 'Chicago', facilities: [], areas: null });
    const item: FeedItem = { sourceKind: 'story', occurs_at: stories[0].occurs_at, story: stories[0] };
    const row = rowFromFeedItem(item, env, facts);
    expect(row.href).toBe('https://chipublib.bibliocommons.com/events/6a91be174cb69d003e240c82');
    expect(row.credit).toEqual({ name: 'Chicago Public Library', url: row.href });
    expect(row.place).toEqual(['McKinley Park']);
    expect(row.extra).toEqual(['Adults']);
    const html = await (await AstroContainer.create()).renderToString(EventRow, { props: { row } });
    expect(html).not.toContain('href="/s/');
    expect(html).toMatch(/data-portal-credit[^>]*>Listing: <a href="https:\/\/chipublib\.bibliocommons\.com\/events\/6a91be174cb69d003e240c82"/);
  });
});

describe('price (owner (b)): the Park District fee is never shown', () => {
  it('fee 0 (338349 Toy Giveaway at Austin Town Hall) and fee 25 (338341) give no cost and never Free', () => {
    expect(rec(338349).raw_data!.fee).toBe(0);
    expect(rec(338341).raw_data!.fee).toBe(25);
    for (const id of [338349, 338341]) {
      const s = portalStories([rec(id)], branches, { tz: TZ, from: new Date(0), cplSource: 'chicago_public_library' }).stories[0];
      expect(s.meta?.cost).toBeUndefined();
      expect(isFreeEvent({ sourceKind: 'story', occurs_at: s.occurs_at, story: s }, [])).toBe(false);
    }
  });
  it('a library branch venue does not make a CPL listing Free either', () => {
    const s = build([rec(338825)]).stories[0];
    const lib = { slug: 'cpl-mckinley-park', name: 'McKinley Park', category: 'library', name_aliases: ['McKinley Park'] } as any;
    expect(isFreeEvent({ sourceKind: 'story', occurs_at: s.occurs_at, story: s }, [lib])).toBe(false);
  });
});

describe('area: the record\'s own point; city-wide records have none', () => {
  it('338347 carries its point; 338452 (citywide) carries none', () => {
    expect(build([rec(338347)]).stories[0].meta).toMatchObject({ lat: rec(338347).raw_data!.lat, lon: rec(338347).raw_data!.lon });
    expect(build([rec(338452)]).stories[0].meta?.lat).toBeUndefined();
  });
});

describe('audience from the record\'s own fields', () => {
  it('CPL audiences and Park District age ranges', () => {
    expect(audienceOf({ audiences: ['Adults (Adults: 18 and up)'] })).toBe('Adults');
    expect(audienceOf(rec(338347).raw_data!)).toBe('Ages 1–12'); // "At least 1 but less than 13"
    expect(audienceOf({ age_range: '18 and up' })).toBe('Ages 18+');
  });
});

describe('Event JSON-LD on /events/ only for rows with their own page (owner 19 Dec 2026, sixth message)', () => {
  // Record 339139 "Make a Thank You Card" (Daley, Richard J.-Bridgeport): a portal row links CPL's page, so it gets no markup.
  const story = build([rec(339139)]).stories[0];
  const item = (s: typeof story): FeedItem => ({ sourceKind: 'story', occurs_at: s.occurs_at, story: s });
  it('a City Data Portal row has no own page and no JSON-LD', () => {
    expect(hasOwnEventPage(item(story))).toBe(false);
  });
  it('the same row with its own /s/ page (only generated_by changed) gets JSON-LD; with withheld AI text it links off-site, none', () => {
    expect(hasOwnEventPage(item({ ...story, generated_by: 'template' }))).toBe(true);
    expect(hasOwnEventPage(item({ ...story, generated_by: 'ai:claude' }))).toBe(false);
  });
});

describe('a CPL branch page lists its own listings (owner 19 Dec 2026, batch 2 prep)', () => {
  it('Seed Library (338782) is tagged with Woodson Regional and listed on that branch only; Map Room (339744) has no branch', () => {
    const { stories } = build([rec(338782), rec(339744)]);
    const woodson = 'Woodson Regional Library, Chicago Public Library';
    const mine = branchListings(stories, woodson, 5);
    expect(mine.length).toBeGreaterThan(0);
    expect(mine.every((s) => s.title === titleWithoutVenue(rec(338782).title!, rec(338782).venue))).toBe(true);
    expect(mine.map((s) => s.occurs_at)).toEqual([...mine.map((s) => s.occurs_at)].sort()); // soonest first
    expect(branchListings(stories, 'Daley, Richard J. Branch, Chicago Public Library', 5)).toEqual([]);
    expect(stories.filter((s) => s.title.includes('Map Room') || (s.meta as any)?.venue === 'Map Room').every((s) => !(s.meta as any)?.cplBranch)).toBe(true);
    expect(branchListings(stories, woodson, 2)).toHaveLength(Math.min(2, mine.length));
  });
});

describe('CPL branch page thin rule, option (a) (owner 19 Dec 2026)', () => {
  it('listed events + hours + street address = not thin; any one missing, or not a CPL branch = the word rule decides', async () => {
    const { cplBranchListedEnough } = await import('./noindex');
    // cpl-albany-park (places, 19 Dec): cpl_portal, street address and place_hours rows; 5 listings in the 19 Dec build
    const albany = { verificationMethod: 'cpl_portal', listings: 5, hasHours: true, hasStreetAddress: true };
    expect(cplBranchListedEnough(albany)).toBe(true);
    expect(cplBranchListedEnough({ ...albany, listings: 0 })).toBe(false); // only listings changed
    expect(cplBranchListedEnough({ ...albany, hasHours: false })).toBe(false); // only hours changed
    expect(cplBranchListedEnough({ ...albany, hasStreetAddress: false })).toBe(false); // only address changed
    expect(cplBranchListedEnough({ ...albany, verificationMethod: 'cpd_portal' })).toBe(false); // a park, not a branch
  });
});

describe('every library branch closes at 3 PM on 24 and 31 Dec 2026 (owner 24 Dec 2026)', () => {
  const FIX24 = JSON.parse(readFileSync(new URL('./fixtures/cpl-early-close-2026-12-24.json', import.meta.url), 'utf8')).records as PortalEventRecord[];
  // The stored place row, read 24 Dec 2026 (the 19 Dec fixture holds four branches only).
  const bee: BranchClosures = { name: 'Chicago Bee Branch, Chicago Public Library', lat: 41.82824306445502, lon: -87.6263495444489, dates: new Set() };
  const run = (title: string, earlyClose = LIBRARY_EARLY_CLOSE.chicago_il as typeof LIBRARY_EARLY_CLOSE.chicago_il | null, source = 'chicago_public_library') =>
    portalStories(FIX24.filter((r) => r.title!.startsWith(title)), [...branches, bee], { tz: TZ, from: FROM, cplSource: source, earlyClose }).stories;
  const on = (day: string) => (s: { occurs_at?: string | null }) => String(s.occurs_at).startsWith(day);
  it('ESL Practice at Bridgeport, 31 Dec 5:30 PM, is not listed; without the rule it was', () => {
    expect(run('ESL Practice', null).filter(on('2026-12-31'))).toHaveLength(1);
    expect(run('ESL Practice').filter(on('2026-12-31'))).toHaveLength(0);
  });
  it('Basic Computer Skills Help at Chicago Bee, 24 Dec noon to 5 PM, stays and ends at 3 PM', () => {
    expect(run('Basic Computer').find(on('2026-12-24'))!.ends_at).toBe('2026-12-24T21:00:00.000Z');
  });
  it('a park program is not one of the library (the same row read as another source)', () => {
    expect(run('ESL Practice', LIBRARY_EARLY_CLOSE.chicago_il, 'other').filter(on('2026-12-31'))).toHaveLength(1);
  });
});
