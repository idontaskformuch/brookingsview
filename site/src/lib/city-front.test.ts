/** Chicago's front page (owner 23-24 Dec 2026, .claude/specs/chicago-front-page-23dec.md). Every show is a stored Ticketmaster row: 26 Dec 2026
 *  (fixtures/tm-chicago-evenings-2026-12-23.json, tm-chicago-weekend-2026-12-24.json with the 27th) and 31 Dec (fixtures/tm-chicago-new-year-2026-12-24.json). */
import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import evenings from './fixtures/tm-chicago-evenings-2026-12-23.json';
import newYear from './fixtures/tm-chicago-new-year-2026-12-24.json';
import weekend from './fixtures/tm-chicago-weekend-2026-12-24.json';
import { ALL_CONFIGS } from './site-config';
import { HOME_SECTIONS_BY_TOWN } from '../config/home-sections';
import { LAUNCH_ALLOWLIST, launchAllowed } from '../config/launch-allowlist.mjs';
import { enabledSections, resolveNav } from './nav-sections';
import { isPastUntil } from './client/city-front';

vi.mock('./site-config', async (orig) => {
  const real = await orig<typeof import('./site-config')>();
  return { ...real, siteConfig: real.ALL_CONFIGS.find((c) => c.townId === 'chicago_il')! };
});

const { goingOut } = await import('./city-days');
const { cityFront, openAreaItems, townFacts } = await import('./city-front');
const { dayRowBuilder } = await import('./new-year-days');
const { normalizeTicketmasterRaw, withoutPlaceholderPoints } = await import('./ticketmaster');

type Raw = import('./ticketmaster').RawTicketmasterEvent;
const TZ = 'America/Chicago';
const chicago = ALL_CONFIGS.find((c) => c.townId === 'chicago_il')!;
const raw = [...evenings.events, ...weekend.events, ...newYear.events] as unknown as Raw[];
const unique = [...new Map(raw.map((r) => [r.id, r])).values()];
const ticketmaster = goingOut(withoutPlaceholderPoints(normalizeTicketmasterRaw(unique, { includeSports: true }), chicago.ticketmaster!.placeholderPoints));
const at = (iso: string) => {
  const now = new Date(iso);
  return cityFront({ ticketmaster, programs: [], rowsFor: dayRowBuilder([], now), tz: TZ, now }, 'New Year’s Eve', townFacts('chicago_il'));
};
const titles = (b: { items: { title: string }[] } | null) => (b?.items ?? []).map((i) => i.title);

describe('the blocks', () => {
  const sat = at('2026-12-26T18:00:00Z'); // noon in Chicago
  it('Saturday 26 Dec: New Year with both fireworks and three shows; tonight opens with the Bulls', () => {
    expect(titles(sat.newYear).slice(0, 2)).toEqual(['Navy Pier fireworks', 'Chicago River fireworks']);
    expect(sat.newYear!.items).toHaveLength(5);
    expect(sat.tonight!.items[0].title).toMatch(/^Chicago Bulls/);
    expect(sat.tonight!.items.length).toBeLessThanOrEqual(5);
    expect(sat.tonight!.items[0].meta).toContain('United Center');
  });
  it('an event is on the page once: the Bulls are under Tonight, not again under This weekend', () => {
    const all = [sat.newYear, sat.tonight, sat.weekend].flatMap((b) => (b?.items ?? []).map((i) => `${i.title}|${i.meta?.split(' · ')[0]}`));
    expect(new Set(all).size).toBe(all.length);
    expect(titles(sat.weekend).join()).not.toContain('Chicago Bulls');
  });
  it('a sold-out show is not one of New Year\'s three', () => expect(titles(sat.newYear)).not.toContain('Whethan'));
  it('what is over at the build is left out', () => {
    const late = at('2026-12-27T05:30:00Z'); // 11:30 PM
    expect(titles(late.tonight).join()).not.toContain('Chicago Bulls');
  });
  it('New Year: Dec 20 to Jan 1, then gone; on Jan 1 no fireworks from the night before', () => {
    expect(at('2026-12-19T18:00:00Z').newYear).toBeNull();
    expect(at('2026-12-20T18:00:00Z').newYear?.title).toBe('New Year’s Eve');
    expect(at('2026-12-31T18:00:00Z').newYear?.until).toBe('2026-12-31');
    expect(titles(at('2027-01-01T18:00:00Z').newYear).join()).not.toContain('fireworks');
    expect(at('2027-01-02T18:00:00Z').newYear).toBeNull();
  });
  it('a block without shows is not there', () => expect(at('2027-06-01T18:00:00Z')).toEqual({ newYear: null, tonight: null, weekend: null }));
  it('the browser hides a block after its last day, on the town clock', () => {
    expect(isPastUntil('2026-12-26', new Date('2026-12-27T05:59:00Z'), TZ)).toBe(false);
    expect(isPastUntil('2026-12-26', new Date('2026-12-27T06:01:00Z'), TZ)).toBe(true);
  });
});

describe('the largest venues, by capacity (owner 24 Dec 2026)', () => {
  it('New Year\'s Eve: Arie Crown, Radius and the Salt Shed, not House of Blues and Ramova at an earlier hour', () => {
    expect(at('2026-12-24T18:00:00Z').newYear!.items.slice(2).map((i) => i.meta!.split(' · ')[0])).toEqual(['Arie Crown Theater', 'Radius - Chicago', 'The Salt Shed Indoors (Shed)']);
  });
  it('This weekend: the Bulls, the Blackhawks, the Globetrotters, Green Velvet, The Nutcracker; one show at Radius, both games at the United Center', () => {
    expect(titles(at('2026-12-24T18:00:00Z').weekend)).toEqual([expect.stringMatching(/^Chicago Bulls/), expect.stringMatching(/^Chicago Blackhawks/),
      expect.stringMatching(/^Harlem Globetrotters/), expect.stringMatching(/^Green Velvet/), expect.stringMatching(/Nutcracker/)]);
  });
});

describe('neighborhoods', () => {
  it('the twelve open ones, A-Z, with the names residents use', () => {
    const items = openAreaItems(chicago.areas!.list, chicago.areas!.aliases, (p) => launchAllowed('chicago_il', p));
    expect(items.map((i) => i.href).sort()).toEqual(LAUNCH_ALLOWLIST.chicago_il.filter((p: string) => /^\/area\/.+/.test(p)).sort());
    expect(items).toHaveLength(12);
    expect(items.find((i) => i.title === 'West Town')!.meta).toBe('Wicker Park, Ukrainian Village, East Village');
  });
});

describe('menu and footer, Chicago only', () => {
  const on = (today: string) => ({ ...chicago, today, openLateBuilt: true, liveMusicBuilt: true });
  it('Tonight in the top menu, This week only under All', () => {
    const nav = resolveNav(chicago.nav, on('2026-12-24'));
    expect(nav.tabs.map((t) => t.id)).toEqual(['today', 'events', 'tonight']);
    expect(nav.desktop.slice(-2).map((t) => t.id)).toEqual(['warming', 'thisweek']); // Warming centers: owner 26 Dec 2026, in the All menu
  });
  it('/open-late/ is in the All menu and the footer only in a build that has the page (owner 26 Dec 2026)', () => {
    const ids = (openLateBuilt: boolean) => resolveNav(chicago.nav, { ...chicago, today: '2026-12-29', openLateBuilt }).groups.flatMap((g) => g.items.map((i) => i.id));
    expect(ids(true)).toContain('openlate');
    expect(ids(false)).not.toContain('openlate');
    expect(enabledSections({ ...chicago, today: '2026-12-29' }).some((s) => s.href === '/open-late/')).toBe(false);
  });
  it('/live-music/ likewise, and never in the top menu (owner 26 Dec 2026)', () => {
    const nav = (liveMusicBuilt: boolean) => resolveNav(chicago.nav, { ...chicago, today: '2026-12-29', liveMusicBuilt });
    expect(nav(true).groups.flatMap((g) => g.items.map((i) => i.id))).toContain('livemusic');
    expect(nav(true).tabs.map((t) => t.id)).not.toContain('livemusic');
    expect(nav(false).groups.flatMap((g) => g.items.map((i) => i.id))).not.toContain('livemusic');
  });
  it('Christmas tree recycling leaves the All menu and the footer after January 23 (owner 26 Dec 2026)', () => {
    const inMenu = (d: string) => resolveNav(chicago.nav, on(d)).groups.flatMap((g) => g.items.map((i) => i.id)).includes('trees');
    const inFooter = (d: string) => enabledSections(on(d)).some((s) => s.id === 'trees');
    for (const d of ['2026-12-26', '2027-01-23']) expect([inMenu(d), inFooter(d)], d).toEqual([true, true]);
    for (const d of ['2027-01-24', '2027-06-01']) expect([inMenu(d), inFooter(d)], d).toEqual([false, false]);
  });
  it('footer, City: Warming centers right after Facilities (owner 26 Dec 2026)', () => {
    const ids = enabledSections(on('2026-12-29')).map((s) => s.id);
    expect(ids[ids.indexOf('facilities') + 1]).toBe('warming');
    expect(ids[ids.indexOf('facilities') - 1]).toBe('help');
    expect(chicago.footerExtra!.City).toContain('warming');
  });
  it('every footer addition is in the All menu too; New Year until Jan 1', () => {
    const ids = Object.values(chicago.footerExtra!).flat();
    expect(ids.sort()).toEqual(['areas', 'help', 'holidays', 'livemusic', 'newyear', 'openlate', 'schoolcal', 'tonight', 'trees', 'warming', 'weekend', 'winterparking']);
    const all = (d: string) => resolveNav(chicago.nav, on(d)).groups.flatMap((g) => g.items.map((i) => i.id));
    for (const id of ids) expect(all('2027-01-01'), id).toContain(id);
    expect(all('2027-01-02')).not.toContain('newyear');
    expect(enabledSections(on('2027-01-02')).map((s) => s.id)).not.toContain('newyear');
  });
  it('no other town gets the front page, the footer rows or the New Year link', () => {
    expect(Object.entries(HOME_SECTIONS_BY_TOWN).filter(([, s]) => s.cityFront).map(([t]) => t)).toEqual(['chicago_il']);
    for (const c of ALL_CONFIGS.filter((x) => x.townId !== 'chicago_il')) {
      expect(c.footerExtra, c.townId).toBeUndefined();
      expect(enabledSections({ ...c, today: '2026-12-24' }).map((s) => s.id), c.townId).not.toContain('newyear');
    }
  });
  it('the front page has no lead photo', () => {
    const page = readFileSync(new URL('../components/evening/CityFront.astro', import.meta.url), 'utf8');
    expect(page).not.toMatch(/FrontPageLead|CityPhoto/);
  });
});
