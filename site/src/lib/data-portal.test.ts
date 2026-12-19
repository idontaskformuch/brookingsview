/** City of Chicago Data Portal terms on the page (owner 18 Dec 2026; QA build.portal-disclaimer-and-credit).
 *  Rows: tests/fixtures/chicago_park_events/cpd_activities_events_2026-12-18.json (rule 15), activity 628456
 *  "Skate-N-Peace at Hamilton", Hamilton (Alexander) Park, 2026-12-18T19:00, its information_link below. */
import { describe, expect, it } from 'vitest';
import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import chicagoConfig from '../../../configs/chicago_il.json';
import {
  CITY_DATA_PORTAL_DISCLAIMER, portalCredit, portalPlaceCredit, portalFooterFor, portalSourceForUrl, runningPortalSources,
} from './data-portal';
import EventRow from '../components/ui/EventRow.astro';
import EventFeature from '../components/ui/EventFeature.astro';
import StoryCard from '../components/StoryCard.astro';
import PlaceSourceCredit from '../components/ui/PlaceSourceCredit.astro';
import type { Story } from './db';

const ROW_URL = 'https://www.chicagoparkdistrict.com/events/skate-n-peace-hamilton-18'; // activity 628456
/** The credit as rendered (scoped components add their data-astro-cid attribute to the <a>). */
const linked = /data-portal-credit[^>]*>Listing: <a href="https:\/\/www\.chicagoparkdistrict\.com\/events\/skate-n-peace-hamilton-18" rel="noopener"[^>]*>Chicago Park District<\/a>/;

/** chicago_il.json with the named portal sources set to `paused` (the one changed field). */
function withPause(paused: unknown, names = ['chicago_park_district', 'chicago_public_library']): any {
  const c = chicagoConfig as any;
  return { ...c, data_sources: { ...c.data_sources, events: { ...c.data_sources.events,
    sources: c.data_sources.events.sources.map((s: any) => (names.includes(s.name) ? { ...s, paused } : s)) } } };
}
const running = withPause(undefined);

describe('the City disclaimer (verbatim, footer of every page while a portal source runs)', () => {
  it('is the City\'s own wording, unchanged', () => {
    expect(CITY_DATA_PORTAL_DISCLAIMER).toBe(
      'This site provides applications using data that has been modified for use from its original source, www.cityofchicago.org, '
      + 'the official website of the City of Chicago. The City of Chicago makes no claims as to the content, accuracy, timeliness, or '
      + 'completeness of any of the data provided at this site.');
  });
  it('shows when the Park District and CPL sources run, with the linked attributions', () => {
    const f = portalFooterFor('chicago_il', { chicago_il: running });
    expect(f?.disclaimer).toBe(CITY_DATA_PORTAL_DISCLAIMER);
    expect(f?.sources.map((s) => [s.name, s.homeUrl])).toEqual([['Chicago Park District', 'https://www.chicagoparkdistrict.com/'],
      ['Chicago Public Library', 'https://www.chipublib.org/']]);
    const onlyPark = portalFooterFor('chicago_il', { chicago_il: withPause({ since: '2026-12-18' }, ['chicago_public_library']) });
    expect(onlyPark?.sources.map((s) => s.name)).toEqual(['Chicago Park District']);
  });
  it('is absent while both portal sources are paused, and in towns without a portal source', () => {
    expect(portalFooterFor('chicago_il', { chicago_il: withPause({ since: '2026-12-18' }) })).toBeNull();
    expect(runningPortalSources({ ...running, data_sources: { ...running.data_sources,
      events: { ...running.data_sources.events, enabled: false } } })).toEqual([]);
    for (const town of ['brookings_sd', 'moreno_valley_ca', 'broomfield_co', 'glasgow']) expect(portalFooterFor(town)).toBeNull();
  });
  it('follows the committed chicago_il.json (shown exactly when the runner reads the source)', () => {
    const block = (chicagoConfig as any).data_sources.events;
    const src = block.sources.find((s: any) => s.name === 'chicago_park_district');
    expect(portalFooterFor('chicago_il') !== null).toBe(block.enabled === true && !block.paused && !src.paused);
  });
});

describe('per-event credit: "Chicago Park District", linked to the event\'s own Park District page', () => {
  it('credits a Park District link, any subdomain, and nothing else', () => {
    expect(portalCredit(ROW_URL)).toEqual({ name: 'Chicago Park District', url: ROW_URL });
    expect(portalSourceForUrl('https://chicagoparkdistrict.com/events/skate-n-peace-hamilton-18')?.name).toBe('Chicago Park District');
    expect(portalCredit('https://www.glasgowlife.org.uk/event/1')).toBeNull();
    expect(portalCredit('https://notchicagoparkdistrict.com/x')).toBeNull();
    expect(portalCredit(null)).toBeNull();
  });

  const row = { start: '2026-12-19T01:00:00.000Z', end: null, time: '7 PM', title: 'Skate-N-Peace at Hamilton', href: '/s/event-1',
    rel: null, place: ['Hamilton (Alexander) Park'], extra: [], category: null, credit: portalCredit(ROW_URL) };

  it('EventRow and EventFeature (/events, /this-week, area hubs, Today) print it linked', async () => {
    const c = await AstroContainer.create();
    for (const comp of [EventRow, EventFeature]) {
      const html = await c.renderToString(comp, { props: { row } });
      expect(html).toMatch(linked);
      expect(html).toContain('data-portal-credit');
      const plain = await c.renderToString(comp, { props: { row: { ...row, credit: null } } });
      expect(plain).not.toContain('data-portal-credit');
    }
  });

  it('StoryCard prints it for a story whose source_url is the Park District page', async () => {
    const story = {
      id: 1, title: 'Skate-N-Peace at Hamilton', slug: 'event-1', body: '', source_type: 'event', source_url: ROW_URL,
      occurs_at: '2026-12-19T01:00:00Z', published_at: '2026-12-18T12:00:00Z', generated_by: 'template', byline: null,
      image_path: null, image_alt: null, rating: null, ingredients: null, instructions: null,
    } as unknown as Story;
    const c = await AstroContainer.create();
    const html = await c.renderToString(StoryCard, { props: { story } });
    expect(html).toMatch(linked);
  });
});

/** CPL (owner 19 Dec): row 6b0f3d42821b6e002c0d82a5 "Creating Better Resumes", West Englewood, 2026-12-18T13:00, from
 *  tests/fixtures/chicago_library_events/cpl_events_2026-12-18.json (rule 15); its event_page.url below. */
describe('Chicago Public Library (vsdy-d8k7): credited the same way, shown only while its source runs', () => {
  const CPL_URL = 'https://chipublib.bibliocommons.com/events/6b0f3d42821b6e002c0d82a5';
  /** chicago_il.json with BOTH portal sources running (the changed fields: the two `paused`). */
  const both = (() => {
    const c = chicagoConfig as any;
    return { ...c, data_sources: { ...c.data_sources, events: { ...c.data_sources.events,
      sources: c.data_sources.events.sources.map((s: any) => ({ ...s, paused: undefined })) } } };
  })();

  it('credits a BiblioCommons event link as "Chicago Public Library", linked to that page', () => {
    expect(portalCredit(CPL_URL)).toEqual({ name: 'Chicago Public Library', url: CPL_URL });
    expect(portalCredit('https://www.chipublib.org/events/')).toBeNull(); // only the event pages the rows link
  });

  it('footer: both publishers, linked, with the one City disclaimer; CPL absent while paused (committed config)', () => {
    const f = portalFooterFor('chicago_il', { chicago_il: both });
    expect(f?.sources.map((s) => [s.name, s.homeUrl])).toEqual([
      ['Chicago Park District', 'https://www.chicagoparkdistrict.com/'], ['Chicago Public Library', 'https://www.chipublib.org/']]);
    expect(f?.disclaimer).toBe(CITY_DATA_PORTAL_DISCLAIMER);
    const cpl = (chicagoConfig as any).data_sources.events.sources.find((s: any) => s.name === 'chicago_public_library');
    expect(portalFooterFor('chicago_il')?.sources.some((s) => s.kind === 'cpl_portal_events') ?? false).toBe(!cpl.paused);
  });

  it('EventRow prints "Listing: Chicago Public Library" linked to the row\'s own page', async () => {
    const c = await AstroContainer.create();
    const row = { start: '2026-12-18T19:00:00.000Z', end: '2026-12-18T20:00:00.000Z', time: '1 PM', title: 'Creating Better Resumes',
      href: '/s/event-2', rel: null, place: ['West Englewood'], extra: [], category: null, credit: portalCredit(CPL_URL) };
    const html = await c.renderToString(EventRow, { props: { row } });
    expect(html).toMatch(/data-portal-credit[^>]*>Listing: <a href="https:\/\/chipublib\.bibliocommons\.com\/events\/6b0f3d42821b6e002c0d82a5" rel="noopener"[^>]*>Chicago Public Library<\/a>/);
  });
});

/** Branch pages (owner 19 Dec, fourth message; QA build.portal-place-credit). Row: places cpl-albany-park (written 19 Dec, backup
 *  .claude/backups/2026-12-19_chicago_library_branches.json): source_url the x8fc-8rcq dataset, website its branch page. */
describe('CPL branch pages: "Chicago Public Library" linked, via the City of Chicago Data Portal', () => {
  const SRC = 'https://data.cityofchicago.org/d/x8fc-8rcq';
  const SITE = 'https://www.chipublib.org/locations/3/';
  it('credits the dataset to its publisher, linked to the branch page; other sources are not portal places', () => {
    expect(portalPlaceCredit(SRC, SITE)).toEqual({ name: 'Chicago Public Library', url: SITE, portalUrl: SRC });
    expect(portalPlaceCredit(SRC, null)?.url).toBe('https://www.chipublib.org/');
    expect(portalPlaceCredit('https://www.broomfield.org/1452/x', SITE)).toBeNull();
    expect(portalPlaceCredit(null, SITE)).toBeNull();
  });
  it('the Source value prints both links (was the bare host "data.cityofchicago.org")', async () => {
    const c = await AstroContainer.create();
    const html = await c.renderToString(PlaceSourceCredit, { props: { sourceUrl: SRC, website: SITE } });
    expect(html).toMatch(/data-portal-credit[^>]*><a href="https:\/\/www\.chipublib\.org\/locations\/3\/" rel="noopener"[^>]*>Chicago Public Library<\/a>, via the <a href="https:\/\/data\.cityofchicago\.org\/d\/x8fc-8rcq" rel="noopener"[^>]*>City of Chicago Data Portal<\/a>/);
    expect(html).not.toMatch(/>data\.cityofchicago\.org</);
    const other = await c.renderToString(PlaceSourceCredit, { props: { sourceUrl: 'https://www.broomfield.org/1452/x', website: null } });
    expect(other).toContain('City and County of Broomfield website');
  });
});
