/** Manchester's first pages with data (etapp 1, owner 31 Dec 2026): what was wrong when they were first read, and must not come back. The rows are stored
 *  Ticketmaster rows of 31 Dec 2026 (fixtures/tm-manchester-2026-12-31.json).
 *  QA build.one-row-per-event-and-day, build.premium-tickets-suffix, build.council-by-postcode, build.british-copy, build.flood-link-by-nation. */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import fixture from './fixtures/tm-manchester-2026-12-31.json';
import kinds from './fixtures/tm-manchester-ticket-kinds-2026-12-31.json';
import postcodes from '../data/postcodes/authorities.json';
import { normalizeTicketmasterRaw, oneRowPerDay, venuePlaceLabel, withCouncils, type RawTicketmasterEvent } from './ticketmaster';
import { ALL_CONFIGS } from './site-config';
import { CLUSTERS, SPOKE_NAV_COPY } from '../config/clusters';
import { localCopy, localWeekLabel, titleWeekLabel } from './british-copy';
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

describe('Manchester, one row per event and day (owner 31 Dec 2026)', () => {
  const cache = (postcodes as unknown as { postcodes: Parameters<typeof withCouncils>[2] }).postcodes;
  const all = withCouncils(normalizeTicketmasterRaw(kinds.rows as unknown as RawTicketmasterEvent[]), gm.inTown!.authorities, cache);
  const rows = oneRowPerDay(all).map((i) => i.ticketmasterEvent);
  const named = (re: RegExp) => rows.filter((e) => re.test(e.title));
  it('the town asks for it, and no other town does', () => {
    expect(ALL_CONFIGS.filter((c) => c.ticketmaster?.oneRowPerDay).map((c) => c.townId)).toEqual(['greater_manchester']);
  });
  it('Parklife: one row, the link is the ordinary (GA) ticket, in Manchester', () => {
    expect(all.filter((i) => /parklife/i.test(i.ticketmasterEvent.title))).toHaveLength(3);
    expect(named(/parklife/i).map((e) => [e.title, e.localDate, venuePlaceLabel(e, 'Manchester')])).toEqual([['Parklife 2027', '2027-07-10', 'In Manchester']]);
    expect(named(/parklife/i)[0].ticketUrl).toMatch(/parklife-2027-weekend-ga/);
  });
  it('Tinlicker: one row, Ticketmaster\'s own listing', () => {
    expect(named(/tinlicker/i).map((e) => [e.title, e.run])).toEqual([['NYE w/ Tinlicker (DJ Set)', undefined]]);
    expect(named(/tinlicker/i)[0].ticketUrl).toMatch(/ticketmaster\.co\.uk/);
  });
  it('two start times on one day are both on the row', () => {
    expect(named(/^dynamo/i).map((e) => [e.title, e.run?.days, e.run?.dayTimes])).toEqual([['Dynamo', 1, ['17:30:00', '20:15:00']]]);
  });
  it('a festival day is one row; its parking and lockers are none', () => {
    expect(named(/creamfields|locker/i).map((e) => [e.title, e.localDate])).toEqual([['Creamfields 2027', '2027-08-28']]);
    expect(named(/creamfields/i)[0].ticketUrl).toMatch(/standard/);
    expect(named(/olly murs/i).map((e) => e.title)).toHaveLength(1);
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
    for (const t of ['brookings_sd', 'chicago_il']) expect(localCopy('City hall', t)).toBe('City hall');
  });
  it('a week is written day first', () => {
    const week = { label: 'December 28, 2026 – January 3, 2027', monday: { y: 2026, m: 12, d: 28 }, sunday: { y: 2027, m: 1, d: 3 } };
    expect(localWeekLabel(week, gm.townId)).toBe('28 December 2026 – 3 January 2027');
    expect(localWeekLabel(week, 'brookings_sd')).toBe(week.label);
    expect(localWeekLabel({ label: '', monday: { y: 2026, m: 8, d: 24 }, sunday: { y: 2026, m: 8, d: 30 } }, gm.townId)).toBe('24–30 August 2026');
  });
  it('Glasgow has the British words, and its titles and H1s as before (owner 31 Dec 2026)', () => {
    const week = { label: 'December 28, 2026 – January 3, 2027', monday: { y: 2026, m: 12, d: 28 }, sunday: { y: 2027, m: 1, d: 3 } };
    expect(localWeekLabel(week, 'glasgow')).toBe('28 December 2026 – 3 January 2027');
    expect(titleWeekLabel(week, 'glasgow')).toBe(week.label);
    expect(titleWeekLabel(week, gm.townId)).toBe('28 December 2026 – 3 January 2027');
    for (const [us, gb] of [['City hall', 'Council'], ['Active city hall projects', 'Active projects'], ['Real developments and ordinances, tracked meeting by meeting.', 'Real developments, tracked meeting by meeting.'],
      ['Council and commission decisions on roads, permits and closures.', 'Council and committee decisions on roads, permits and closures.'],
      ['Agendas for Glasgow council, commission and committee meetings, and how to follow or speak.', 'Agendas for Glasgow council and committee meetings, and how to follow or speak.']]) expect(localCopy(us, 'glasgow')).toBe(gb);
  });
  it('/tonight/: the note has its day as "1 January 2027" and no drive times, which the cards with city labels never show (owner 1 Jan 2027)', () => {
    expect(gm.eveningLayer).toMatchObject({ plainNotes: true, cards: { cityLabels: true } });
    const src = readFileSync(new URL('../components/town-evening/TownTonight.astro', import.meta.url), 'utf8');
    expect(src).toContain("{!layer.plainNotes && 'Drive times are estimates");
    expect(src).toContain('read {layer.plainNotes ? updatedLabel : checked}.');
  });
  it('flood warnings: the Environment Agency in England, SEPA in Scotland', () => {
    expect(weatherOfficialLink('gb', 'england').url).toBe('https://check-for-flooding.service.gov.uk/');
    expect(weatherOfficialLink('gb', 'scotland').label).toBe('SEPA Floodline');
  });
});

describe('no words of Glasgow on Manchester\'s about and contact pages (owner 2 Jan 2027)', () => {
  const read = (f: string) => readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');
  it('the line on court reporting names Scotland for Scottish towns alone', () => {
    const body = read('components/legal/gb/AboutBody.astro');
    expect(body).toContain("siteConfig.region === 'Scotland' ? 'Scotland' : 'the UK'");
    expect(body.match(/Scotland/g)).toHaveLength(2);
    expect([gm.region, ALL_CONFIGS.find((c) => c.townId === 'glasgow')!.region]).toEqual(['England', 'Scotland']);
  });
  it('the contact page says what Manchester covers', () => {
    expect(read('pages/contact.astro')).toContain("siteConfig.content?.contactCoverage ?? 'Glasgow City Council");
    expect(gm.content!.contactCoverage).toContain('Greater Manchester');
  });
});
