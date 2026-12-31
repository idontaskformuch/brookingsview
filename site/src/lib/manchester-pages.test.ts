/** Manchester's first pages with data (etapp 1, owner 31 Dec 2026): what was wrong when they were first read, and must not come back. The rows are stored
 *  Ticketmaster rows of 31 Dec 2026 (fixtures/tm-manchester-2026-12-31.json).
 *  QA build.premium-tickets-suffix, build.council-by-postcode, build.british-copy, build.flood-link-by-nation. */
import { describe, expect, it } from 'vitest';
import fixture from './fixtures/tm-manchester-2026-12-31.json';
import postcodes from '../data/postcodes/authorities.json';
import { normalizeTicketmasterRaw, venuePlaceLabel, withCouncils, type RawTicketmasterEvent } from './ticketmaster';
import { ALL_CONFIGS } from './site-config';
import { CLUSTERS, SPOKE_NAV_COPY } from '../config/clusters';
import { localCopy, localWeekLabel } from './british-copy';
import { metaDescription } from './meta-description';
import { EVENT_FACETS } from './event-facets';
import { resolvePageMeta } from './page-meta';
import { weatherOfficialLink } from './country-profile';

const gm = ALL_CONFIGS.find((c) => c.townId === 'greater_manchester')!;
const items = normalizeTicketmasterRaw(fixture.rows as unknown as RawTicketmasterEvent[], { includeSports: true });
const placed = withCouncils(items, gm.inTown!.authorities, (postcodes as unknown as { postcodes: Parameters<typeof withCouncils>[2] }).postcodes);
const at = (venue: string) => placed.find((i) => i.ticketmasterEvent.venueName === venue)!.ticketmasterEvent;

describe('Manchester, the seller\'s rows', () => {
  it('the match stays and its premium seats go, whatever the ending is', () => {
    const titles = items.map((i) => i.ticketmasterEvent.title);
    expect(titles).toContain('Manchester Storm vs Sheffield Steelers');
    expect(titles.filter((t) => /premium|vip/i.test(t))).toEqual([]);
  });
  it('lost characters and stray full stops are gone', () => {
    expect(items.map((i) => i.ticketmasterEvent.title)).toContain('Charlotte Wessels – the Obsession');
    expect(at('Band on the Wall')).toBeTruthy();
    expect(at('The Deaf Institute')).toBeTruthy();
  });
  it('a venue is in the council its postcode lies in; outside the ten it is so far away', () => {
    expect(venuePlaceLabel(at('Quays Theatre - The Lowry'), 'Manchester')).toBe('In Salford');
    expect(venuePlaceLabel(at('The Lowry'), 'Manchester')).toBe('In Salford'); // M50 2AZ, unknown to postcodes.io
    expect(venuePlaceLabel(at('O2 Victoria Warehouse Manchester'), 'Manchester')).toBe('In Trafford');
    expect(venuePlaceLabel(at('Toughsheet Community Stadium'), 'Manchester')).toBe('In Bolton');
    expect(venuePlaceLabel(at('Band on the Wall'), 'Manchester')).toBe('In Manchester');
    expect(venuePlaceLabel(at('Pyramid and Parr Hall'), 'Manchester')).toMatch(/^~\d+ miles away$/);
    expect(at('O2 Victoria Warehouse Manchester').venuePostTown).toBe('Manchester');
  });
  it('a town of one council is untouched', () => {
    expect(withCouncils(items, ['S12000049'])).toBe(items);
  });
});

describe('Manchester, the site\'s own words', () => {
  const NOT_BRITISH = /city hall|theater|ordinance|commission|library programs|\bcenter\b/i;
  it('headings, menus and descriptions', () => {
    const own = [...Object.values(CLUSTERS).map((c) => c.label), ...Object.values(SPOKE_NAV_COPY).filter((s) => ['/city-hall/archive/', '/city-hall/projects/', '/whats-on/', '/this-week/', '/today/'].includes(s.href)).map((s) => s.description),
      metaDescription('events', gm), ...EVENT_FACETS.map((f) => f.descriptionTemplate(gm.cityName))].map((t) => localCopy(t, gm.townId));
    const heads = ['city-hall', 'city-hall/archive', 'city-hall/projects', 'whats-on', 'tonight', 'this-weekend', 'events'].flatMap((k) => { const m = resolvePageMeta(k, gm); return [m.title, m.h1]; });
    expect([...own, ...heads].filter((t) => NOT_BRITISH.test(t))).toEqual([]);
  });
  it('other towns keep theirs', () => {
    for (const t of ['brookings_sd', 'glasgow']) expect(localCopy('City hall', t)).toBe('City hall');
  });
  it('a week is written day first', () => {
    const week = { label: 'December 28, 2026 – January 3, 2027', monday: { y: 2026, m: 12, d: 28 }, sunday: { y: 2027, m: 1, d: 3 } };
    expect(localWeekLabel(week, gm.townId)).toBe('28 December 2026 – 3 January 2027');
    expect(localWeekLabel(week, 'glasgow')).toBe(week.label);
    expect(localWeekLabel({ label: '', monday: { y: 2026, m: 8, d: 24 }, sunday: { y: 2026, m: 8, d: 30 } }, gm.townId)).toBe('24–30 August 2026');
  });
  it('flood warnings: the Environment Agency in England, SEPA in Scotland', () => {
    expect(weatherOfficialLink('gb', 'england').url).toBe('https://check-for-flooding.service.gov.uk/');
    expect(weatherOfficialLink('gb', 'scotland').label).toBe('SEPA Floodline');
  });
});
