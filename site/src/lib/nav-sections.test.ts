import { describe, expect, it } from 'vitest';
import { enabledSections, resolveNav, SECTIONS, voteInNav, type NavConfig, type NavGate } from './nav-sections';
import { ALL_CONFIGS, ALL_SITES } from './site-config';

/** The town's real SiteConfig.townPages (A5d). */
const townPagesOf = (townId: string) => ALL_CONFIGS.find((c) => c.townId === townId)!.townPages;

// Pinned before Election Day 2026 so /vote/ is still in the nav (voteInNav); its removal is tested below.
const BEFORE = '2026-11-01';
const BROOKINGS: NavGate = { today: BEFORE, townId: 'brookings_sd', townPages: townPagesOf('brookings_sd'), hasWhatsOn: true, hasClosureWatch: true };
const MORENO: NavGate = { today: BEFORE, townId: 'moreno_valley_ca', townPages: townPagesOf('moreno_valley_ca'), homeGames: ALL_CONFIGS.find((c) => c.townId === 'moreno_valley_ca')!.homeGames, hasWhatsOn: true, hasClosureWatch: true, hasWorkplaceWatch: true, trafficSource: { name: 'DOT', url: 'https://example.org', scopeNote: '', heroScope: '', indexing: 'standing' } };
const BROOMFIELD: NavGate = { today: BEFORE, townId: 'broomfield_co', townPages: townPagesOf('broomfield_co'), hasWhatsOn: true, hasWorkplaceWatch: true, trafficSource: { name: 'DOT', url: 'https://example.org', scopeNote: '', heroScope: '', indexing: 'inertia' } };

const BROOKINGS_NAV: NavConfig = {
  tabs: ['today', 'events', 'university', 'jacks', 'cityhall', 'farm'],
  groups: {
    Now: ['today', 'events', 'whatson', 'thisweek', 'weather', 'vote'],
    Campus: ['gameday', 'university', 'jacks'],
    City: ['cityhall', 'closures', 'schoolcal', 'facilities', 'holidays'],
    More: ['play', 'farm'],
  },
};

describe('registry == the old nav array plus Holidays (footer links must not change: the footer lists its hrefs by hand)', () => {
  const hrefs = (c: NavGate) => enabledSections(c).map((s) => s.href);
  it('Brookings', () => expect(hrefs(BROOKINGS)).toEqual(['/today/', '/this-week/', '/events/', '/whats-on/', '/game-day/', '/university/', '/jackrabbits/', '/play/',
    '/city-hall/', '/closures/', '/facilities/', '/farm-report/', '/weather/', '/holidays/', '/school-calendar/', '/vote/'])); // no traffic source, no /traffic/ (owner 2026-11-07); /school-calendar/ owner 2026-12-05 p2b
  it('Moreno Valley', () => expect(hrefs(MORENO)).toEqual(['/today/', '/this-week/', '/events/', '/whats-on/', '/burro-bonanza/', '/city-hall/', '/closures/',
    '/facilities/', '/month/', '/sports/', '/workplace-watch/', '/traffic/', '/weather/', '/holidays/', '/vote/']));
  it('Broomfield', () => expect(hrefs(BROOMFIELD)).toEqual(['/today/', '/this-week/', '/events/', '/whats-on/', '/city-hall/', '/facilities/',
    '/workplace-watch/', '/traffic/', '/weather/', '/holidays/', '/vote/']));
  it('footer labels keep their old capitalisation', () => {
    const l = enabledSections(BROOKINGS).map((s) => s.label);
    expect(l).toContain('City hall');
    expect(l).toContain('Farm report');
  });
});

describe('resolveNav', () => {
  it('accepts the Brookings config and keeps tab order', () => {
    const r = resolveNav(BROOKINGS_NAV, BROOKINGS);
    expect(r.tabs.map((t) => t.id)).toEqual(BROOKINGS_NAV.tabs);
    expect(r.groups.map((g) => g.title)).toEqual(['Now', 'Campus', 'City', 'More']);
  });
  it('every enabled section is reachable from the sheet', () => {
    const r = resolveNav(BROOKINGS_NAV, BROOKINGS);
    const inSheet = new Set(r.groups.flatMap((g) => g.items.map((i) => i.href)));
    for (const s of enabledSections(BROOKINGS)) expect(inSheet.has(s.href), s.href).toBe(true);
  });
  it('FAILS when a tab is missing from groups', () => {
    expect(() => resolveNav({ ...BROOKINGS_NAV, groups: { ...BROOKINGS_NAV.groups, More: ['play'] } }, BROOKINGS)).toThrow(/"farm".*missing from groups|"farm" is missing/);
  });
  it('FAILS when a section is listed twice', () => {
    expect(() => resolveNav({ ...BROOKINGS_NAV, groups: { ...BROOKINGS_NAV.groups, More: ['play', 'farm', 'weather'] } }, BROOKINGS)).toThrow(/"weather" is listed twice/);
    expect(() => resolveNav({ ...BROOKINGS_NAV, tabs: ['today', 'today'] }, BROOKINGS)).toThrow(/tabs: "today" is listed twice/);
  });
  it('FAILS when an id points at a route disabled for the town', () => {
    const moreno: NavConfig = { tabs: ['today'], groups: { Now: ['today', 'university'] } };
    expect(() => resolveNav(moreno, MORENO)).toThrow(/"university" is disabled for moreno_valley_ca/);
    expect(() => resolveNav({ tabs: ['today'], groups: { Now: ['today', 'closures'] } }, BROOMFIELD)).toThrow(/"closures" is disabled for broomfield_co/);
  });
  it('FAILS on an unknown id and on an enabled section nobody lists', () => {
    expect(() => resolveNav({ tabs: ['today'], groups: { Now: ['today', 'nope'] } }, BROOKINGS)).toThrow(/unknown section id "nope"/);
    expect(() => resolveNav({ tabs: ['today'], groups: { Now: ['today'] } }, BROOKINGS)).toThrow(/enabled section "events"/);
  });
  it('omits groups with no sections', () => {
    const cfg: NavConfig = { tabs: ['today'], groups: { ...BROOKINGS_NAV.groups, Empty: [] } };
    expect(resolveNav(cfg, BROOKINGS).groups.map((g) => g.title)).not.toContain('Empty');
  });
});

describe('real town configs', () => {
  it('every town in site-config resolves against the registry, and its sheet reaches every enabled section', () => {
    expect(ALL_CONFIGS.length).toBe(6); // brookings, moreno, broomfield, glasgow, chicago, greater_manchester (M2 skeleton)
    for (const c of ALL_CONFIGS) {
      const r = resolveNav(c.nav, c);
      const inSheet = new Set(r.groups.flatMap((g) => g.items.map((i) => i.href)));
      for (const s of enabledSections(c)) expect(inSheet.has(s.href), `${c.townId} ${s.href}`).toBe(true);
      expect(r.tabs.length, c.townId).toBeLessThanOrEqual(7);
    }
  });
  it('/gigs/ (data-gated, owner 4 dec 2026): in Glasgow\'s sheet and desktop row only in a build where the page is built; never a failed build', () => {
    const glasgow = ALL_CONFIGS.find((c) => c.townId === 'glasgow')!;
    const has = (r: ReturnType<typeof resolveNav>) => ({
      sheet: r.groups.some((g) => g.items.some((i) => i.href === '/gigs/')), desktop: r.desktop.some((i) => i.href === '/gigs/'),
    });
    expect(has(resolveNav(glasgow.nav, { ...glasgow, gigsBuilt: false }))).toEqual({ sheet: false, desktop: false });
    expect(has(resolveNav(glasgow.nav, { ...glasgow, gigsBuilt: true }))).toEqual({ sheet: true, desktop: true });
    expect(enabledSections({ ...glasgow, gigsBuilt: false }).some((s) => s.href === '/gigs/')).toBe(false);
    // a town that does not list it: built or not, the build would fail only if it were on and unlisted (GIGS_TOWNS keeps it off there)
    for (const c of ALL_CONFIGS.filter((x) => x.townId !== 'glasgow')) expect(() => resolveNav(c.nav, { ...c, gigsBuilt: false })).not.toThrow();
  });
  it('every town in GIGS_TOWNS has /gigs/ in a nav group, so a built /gigs/ never fails the build (owner 5 dec p3: Broomfield)', async () => {
    // Born from the 5 dec battery: GIGS_TOWNS got broomfield_co, its nav groups had no 'gigs', the build threw "not in any group".
    const { GIGS_TOWNS } = await import('./gigs');
    for (const town of GIGS_TOWNS) {
      const c = ALL_CONFIGS.find((x) => x.townId === town)!;
      const r = resolveNav(c.nav, { ...c, gigsBuilt: true });
      expect(r.groups.some((g) => g.items.some((i) => i.href === '/gigs/')), town).toBe(true);
    }
  });
  it('no cross-town sections: University/Jackrabbits only Brookings, Worker Pulse never Brookings, Vail only Broomfield', () => {
    const hrefs = (id: string) => ALL_CONFIGS.filter((c) => resolveNav(c.nav, c).groups.some((g) => g.items.some((i) => i.id === id))).map((c) => c.townId);
    expect(hrefs('university')).toEqual(['brookings_sd']);
    expect(hrefs('jacks')).toEqual(['brookings_sd']);
    // Vail Resorts is Broomfield's only, and quiet there since owner B3 (2026-11-11): in no town's nav
    expect(hrefs('vail')).toEqual([]);
    // Home sales retired (owner 3 dec (10), A2): no nav item anywhere.
    expect(hrefs('homesales')).toEqual([]);
    // Broomfield's Worker Pulse is quiet (2026-10-23, SiteConfig.quietSections): out of the nav until it has content
    expect(hrefs('workplace').sort()).toEqual(['moreno_valley_ca']);
  });
  it('/help/ is in the All sheet exactly where help.enabled (owner 2026-11-28: Moreno Valley + Glasgow; Chicago 26 Dec 2026), never a tab', () => {
    const inSheet = ALL_CONFIGS.filter((c) => resolveNav(c.nav, c).groups.some((g) => g.items.some((i) => i.id === 'help'))).map((c) => c.townId);
    expect(inSheet.sort()).toEqual(ALL_CONFIGS.filter((c) => c.help?.enabled).map((c) => c.townId).sort());
    expect(inSheet.sort()).toEqual(['chicago_il', 'glasgow', 'moreno_valley_ca']);
    for (const c of ALL_CONFIGS) expect(c.nav?.tabs ?? []).not.toContain('help');
    const off = { ...MORENO, help: { enabled: false, foodTerm: 'Food pantries', postcodeSearch: false } };
    expect(enabledSections(off).some((s) => s.href === '/help/')).toBe(false);
    expect(enabledSections({ ...off, help: { ...off.help, enabled: true } }).some((s) => s.href === '/help/')).toBe(true);
  });
  it("astro.config.mjs's sitemap list for /help/ mirrors help.enabled", async () => {
    const { readFileSync } = await import('node:fs');
    const cfg = readFileSync(new URL('../../astro.config.mjs', import.meta.url), 'utf8');
    const m = /\{ path: '\/help\/', activeFor: \[([^\]]*)\] \}/.exec(cfg);
    expect(m).not.toBeNull();
    const listed = [...m![1].matchAll(/'(\w+)'/g)].map((x) => x[1]).sort();
    expect(listed).toEqual(ALL_CONFIGS.filter((c) => c.help?.enabled).map((c) => c.townId).sort());
  });
  it("the Worker 302s /help/ exactly where help is off (verify_stub_redirects: a stub must never be served as 200)", async () => {
    const { resolveStaticGateRedirect } = await import('../../server/_shared');
    for (const c of ALL_CONFIGS) expect(resolveStaticGateRedirect('/help/', c.townId) !== null, c.townId).toBe(!c.help?.enabled);
  });
  it('Brookings in site-config resolves', async () => {
    const { siteConfig } = await import('./site-config');
    if (siteConfig.nav) expect(() => resolveNav(siteConfig.nav!, siteConfig)).not.toThrow();
  });
  it('registry ids are unique', () => {
    expect(new Set(SECTIONS.map((s) => s.id)).size).toBe(SECTIONS.length);
    expect(ALL_SITES.length).toBeGreaterThan(0);
  });
});


/** Owner 2026-10-29: tabs follow intent, everything else lives in the All panel (clicks per tab and All opens are logged as
 *  nav_tab_click / nav_all_open; evaluate 2026-11-26). Facilities, council and traffic are linked from /today and the footer. */
describe('tabs by intent (all towns)', () => {
  const tabsOf = (id: string) => ALL_CONFIGS.find((c) => c.townId === id)!.nav!.tabs;
  it("Moreno Valley's sheet group for Worker Pulse is 'Work': home sales are gone (owner 4 dec (2))", () => {
    const nav = ALL_CONFIGS.find((c) => c.townId === 'moreno_valley_ca')!.nav!;
    expect(Object.keys(nav.groups)).toEqual(['Now', 'City', 'Work', 'More']);
    expect(nav.groups.Work).toEqual(['workplace']);
  });
  it('Glasgow and Moreno Valley: today, tonight, events', () => {
    expect(tabsOf('glasgow')).toEqual(['today', 'tonight', 'events']);
    expect(tabsOf('moreno_valley_ca')).toEqual(['today', 'tonight', 'events']);
  });
  it("Broomfield: today, tonight, What's On (its own /events/ is empty and quiet)", () => {
    expect(tabsOf('broomfield_co')).toEqual(['today', 'tonight', 'whatson']);
  });
  it('Brookings: today, events, game day', () => {
    expect(tabsOf('brookings_sd')).toEqual(['today', 'events', 'gameday']);
  });
  it('facilities, council/city hall and traffic are never tabs', () => {
    for (const c of ALL_CONFIGS) for (const id of ['facilities', 'cityhall', 'traffic']) expect(c.nav?.tabs ?? []).not.toContain(id);
  });
});

/** Owner B4 (2026-11-11): /vote/ leaves the nav and the footer the day after Election Day, and no town's real nav lists it any more. */
describe('Election 2026 in the nav', () => {
  it('is on through Election Day and off from the next local day', () => {
    expect(voteInNav({ ...BROOMFIELD, today: '2026-11-03' })).toBe(true);
    expect(voteInNav({ ...BROOMFIELD, today: '2026-11-04' })).toBe(false);
    expect(enabledSections({ ...BROOMFIELD, today: '2026-11-11' }).map((s) => s.href)).not.toContain('/vote/');
  });
  it('no real town config lists vote and every one resolves after the election', () => {
    for (const c of ALL_CONFIGS) {
      expect(Object.values(c.nav!.groups).flat()).not.toContain('vote');
      expect(() => resolveNav(c.nav!, { ...c, today: '2026-11-11' })).not.toThrow();
    }
  });
});
