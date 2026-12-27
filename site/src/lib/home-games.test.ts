/** Chicago gap (owner 23 Dec 2026): home games, New Year days and stored closures, on real rows (fixtures/chicago-gap-2026-12-23.json). */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import fixture from './fixtures/chicago-gap-2026-12-23.json';
import { gamesBetween, homeGames, sharedVenue, sidesOf, visitorName } from './home-games';
import { homeGamesHtml } from './home-games-page';
import { closureChange, closureMatrix, systemClosures } from './stored-closures';
import { LIBRARY_EARLY_CLOSE } from '../config/library-early-close';
import { EVE_TITLE } from './new-year-days';
import { groupRepeatSlots, normalizeTicketmasterRaw, type RawTicketmasterEvent } from './ticketmaster';
import { CHICAGO_HOME_TEAMS } from '../config/home-teams/chicago_il';
import { ALL_CONFIGS } from './site-config';
import { isSectionBuilt } from './sections';
import { resolveStaticGateRedirect } from '../../server/_shared';

const raw = fixture.events as unknown as RawTicketmasterEvent[];
const items = normalizeTicketmasterRaw(raw, { includeSports: true });
const list = homeGames(items, CHICAGO_HOME_TEAMS, '2026-12-23', 'Chicago');
const of = (name: string) => list.find((t) => t.team.name === name)!.games;

describe('home games', () => {
  it('a home game is the side before the "vs"; the visitor gets no home game', () => {
    expect(of('Chicago Bears').map((g) => [g.day, g.localTime, g.opponent, g.venue])).toEqual([['2026-12-25', '12:00:00', 'Green Bay Packers', 'Soldier Field']]);
    expect(of('Chicago Wolves').map((g) => g.opponent)).toEqual(['Rockford IceHogs', 'Rockford IceHogs']); // sent as "Icehogs"
    expect(of('Chicago Cubs').map((g) => g.opponent)).toEqual(['Chicago White Sox']);
    expect(of('Chicago White Sox')).toEqual([]);
  });
  it('the conditional playoff game, the watch party, the stadium tour and a neutral-site game are nobody’s home game', () => {
    const shown = list.flatMap((t) => t.games.map((g) => g.event.title)).join('\n');
    for (const t of ['TBD', 'WATCH PARTY', 'Stadium Tour', 'PWHL']) expect(shown).not.toMatch(new RegExp(t, 'i'));
    expect(items.some((i) => /TBD/.test(i.ticketmasterEvent.title))).toBe(true);
  });
  it('a cancelled game is left out (the real Bears row with only its status changed)', () => {
    const bears = raw.find((r) => r.name === 'Chicago Bears vs. Green Bay Packers')!;
    const off = { ...bears, dates: { ...bears.dates, status: { code: 'cancelled' } } };
    expect(homeGames(normalizeTicketmasterRaw([off], { includeSports: true }), CHICAGO_HOME_TEAMS, '2026-12-23', 'Chicago').every((t) => t.games.length === 0)).toBe(true);
  });
  it('the same visitor on two dates stays two games, in groupRepeats too (owner 26 Dec 2026: games are on /today/ and /events/, one row per date)', () => {
    expect(of('Chicago Wolves').map((g) => [g.day, g.city])).toEqual([['2027-01-06', 'Rosemont'], ['2027-01-09', 'Rosemont']]);
    expect(groupRepeatSlots(items).filter((i) => /Wolves/.test(i.ticketmasterEvent.title)).map((i) => [i.ticketmasterEvent.localDate, i.ticketmasterEvent.run])).toEqual([['2027-01-06', undefined], ['2027-01-09', undefined]]);
  });
  it('visitor names: without what the heading says; a time only when listed', () => {
    expect(of('DePaul men')[0].opponent).toBe('Seton Hall Pirates');
    expect(of('UIC men')[0]).toMatchObject({ opponent: 'Murray State', localTime: null });
    expect(visitorName('Northwestern Wildcats Women\'s Basketball', 'Basketball')).toBe('Northwestern Wildcats');
    expect(sidesOf('Ravefurrest Chicago - NYE')).toBeNull();
  });
  it('the week list keeps to its dates; past games are gone', () => {
    expect(gamesBetween(list, '2026-12-23', '2026-12-29').map((x) => x.team.name)).toEqual(['Chicago Bears']);
    expect(homeGames(items, CHICAGO_HOME_TEAMS, '2026-12-26', 'Chicago').find((t) => t.team.name === 'Chicago Bears')!.games).toEqual([]);
  });
  it('the page: ticket links, the shared venue said once, no picture', () => {
    const html = homeGamesHtml(list, 'Chicago sports: where to play, home games and tickets', 'en-US', '2026-12-23');
    expect(html).toContain('Football · Soldier Field · 1 home game listed');
    expect(sharedVenue(of('Chicago Wolves'))).toEqual({ venue: 'Allstate Arena', city: 'Rosemont' });
    expect(html.match(/data-home-game=/g)!.length).toBe(html.match(/>Tickets<\/a>/g)!.length);
    expect(html).not.toMatch(/<img|White Sox<\/h3>/);
  });
});

describe('/sports/ is built, in the sitemap mirror and not redirected exactly where a town has it', () => {
  it('Chicago', () => {
    const mirror = /path: '\/sports\/', activeFor: \[([^\]]*)\]/.exec(readFileSync(new URL('../../astro.config.mjs', import.meta.url), 'utf8'))![1];
    for (const c of ALL_CONFIGS.filter((x) => x.homeGames)) {
      expect(isSectionBuilt('sports', c)).toBe(true);
      expect(mirror).toContain(`'${c.townId}'`);
      expect(resolveStaticGateRedirect('/sports/', c.townId)).toBeNull();
    }
    expect(ALL_CONFIGS.filter((x) => x.homeGames).map((x) => x.townId)).toEqual(['moreno_valley_ca', 'chicago_il']);
  });
});

describe('New Year in a town without an evening layer', () => {
  it('titles that name the night, from the stored rows', () => {
    for (const t of ['Ravefurrest Chicago - NYE', "Noon Year's Eve Party", 'Reggies Rooftop New Years Eve Package', "New Year's at Noon"]) expect(EVE_TITLE.test(t), t).toBe(true);
    for (const t of ['Whethan', 'Chair Yoga', 'A Christmas Carol']) expect(EVE_TITLE.test(t), t).toBe(false);
  });
  it('a listing Ticketmaster marks cancelled never arrives, nor does a postponed one (ticketmaster-cancelled.test.ts)', () => {
    expect(raw.some((r) => /^Vape!/.test(r.name) && r.dates?.status?.code === 'cancelled')).toBe(true);
    expect(items.some((i) => /^Vape!/.test(i.ticketmasterEvent.title) && i.ticketmasterEvent.localDate === '2027-01-01')).toBe(false);
    const rave = raw.find((r) => /Ravefurrest/.test(r.name))!;
    expect(normalizeTicketmasterRaw([{ ...rave, dates: { ...rave.dates, status: { code: 'postponed' } } }])).toEqual([]);
    expect(items.find((i) => /Ravefurrest/.test(i.ticketmasterEvent.title))!.ticketmasterEvent).not.toHaveProperty('moved');
  });
});

describe('stored closure days', () => {
  const c = systemClosures(fixture.closures);
  it('the library’s "All CPL Locations Closed" days, in the window only', () => {
    const m = closureMatrix(c, { from: '2026-12-24', to: '2027-01-04' })!;
    expect(m.days.map((d) => `${d.weekday} ${d.label}`)).toEqual(['Fri Dec 25', 'Fri Jan 1']);
    expect(m.rows).toHaveLength(1);
    expect(m.rows[0].cells.every((x) => x.kind === 'closed')).toBe(true);
    expect(closureMatrix(c, { from: '2027-01-02', to: '2027-01-04' })).toBeNull();
  });
  it('Dec 24 and 31 are columns too: every branch closes at 3 PM (owner 24 Dec 2026)', () => {
    const m = closureMatrix(c, { from: '2026-12-24', to: '2027-01-04' }, LIBRARY_EARLY_CLOSE.chicago_il)!;
    expect(m.days.map((d) => `${d.weekday} ${d.label}`)).toEqual(['Thu Dec 24', 'Fri Dec 25', 'Thu Dec 31', 'Fri Jan 1']);
    expect(m.rows[0].cells.map((x) => x.text)).toEqual(['Closes 3 PM', 'Closed', 'Closes 3 PM', 'Closed']);
  });
  it('/holidays/: a line on those days, none on others', () => {
    expect(closureChange(c, '2027-01-18')!.line).toBe('Closed: all Chicago Public Library locations.');
    expect(closureChange(c, '2026-12-24')).toBeNull();
  });
  it('one branch closing is not the library closing (a real row with only its reason changed)', () => {
    expect(systemClosures([{ ...fixture.closures[0], reason: 'Galewood closed until further notice' }])).toBeNull();
    expect(systemClosures([])).toBeNull();
  });
});

describe('the page photo (Wintrust Arena, owner 23 Dec 2026)', () => {
  it('is shown with its linked credit, and not at all without one', async () => {
    const { photoHtml } = await import('./home-games-page');
    const { CATEGORY_IMAGES } = await import('../config/category-images');
    const img = CATEGORY_IMAGES.chicago_il.sports![0];
    expect(photoHtml(img)).toContain('Photo by Chris Rycroft, CC BY 2.0, via Wikimedia Commons</a>');
    expect(photoHtml({ ...img, attributionText: undefined })).toBe('');
  });
});
