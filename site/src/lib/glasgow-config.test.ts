import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { ALL_CONFIGS, ALL_SITES } from './site-config';
import { enabledSections, resolveNav } from './nav-sections';
import { assertAccentContrast } from './accent-contrast';
import { validatePlaceConfig, placeLabel, countryProfile } from './country-profile';
import { aboutSourcesFor } from './about-sources';
import { findSpellingViolations } from './spelling-gate';
import { TOWN_REGISTRY } from './town-registry.mjs';

const glasgow = ALL_CONFIGS.find((c) => c.townId === 'glasgow')!;
const read = (rel: string) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf-8');

describe('Glasgow skeleton config', () => {
  it('is a gb/scotland town with no state, and passes the place gate', () => {
    expect(glasgow).toBeDefined();
    expect(glasgow.country).toBe('gb');
    expect(glasgow.nation).toBe('scotland');
    expect(glasgow.stateName).toBeUndefined();
    expect(validatePlaceConfig(glasgow)).toEqual([]);
    expect(placeLabel(glasgow)).toBe('Glasgow, Scotland');
    expect(glasgow.timezone).toBe(countryProfile('gb').defaultTimezone);
    expect(glasgow.domain).toBe('glasgowloop.co.uk');
  });

  it('is launched (indexable, listed as a sibling site on the other towns) and has its own GA4 id, loaded only after opt-in', () => {
    expect(glasgow.noindexSite).toBe(false);
    expect(glasgow.listedInNetwork).not.toBe(false);
    expect(ALL_SITES.map((s) => s.townId)).toContain('glasgow');
    expect(glasgow.ga4MeasurementId).toBe('G-FHNM6DZ8PQ'); // owner 2026-11-24, Glasgow's own GA4 property
  });

  it("has every feature off except What's On", () => {
    for (const k of ['hasClosureWatch', 'hasNewInTown', 'hasWorkplaceWatch', 'hasPlaces', 'hasHeatAdvisory'] as const) {
      expect(!!(glasgow as unknown as Record<string, unknown>)[k], k).toBe(false);
    }
    // Audit decision 1 (2026-11-16): Glasgow Life is a town-wide events source; no 'alerts' (US warnings table).
    expect(glasgow.hasEventsSource).toBe(true);
    expect(glasgow.statusModules).toEqual(['events_today', 'next_meeting', 'whats_on']);
    // What's On is the one feature switched on (owner 2026-10-28)
    expect(glasgow.hasWhatsOn).toBe(true);
    expect(glasgow.ticketmaster).toMatchObject({ enabled: true, radiusMiles: 15 });
  });

  it('resolves its nav; sections with no source yet are off; cityhall is labelled Council', () => {
    const nav = resolveNav(glasgow.nav, glasgow);
    expect(nav.tabs.map((t) => t.id)).toEqual(['today', 'tonight', 'events']);
    const ids = enabledSections(glasgow).map((s) => s.id);
    // 'sports' since S7 (owner 2026-12-05: sports.enabled true); 'schoolholidays' since the term dates were pasted (owner 2026-12-08)
    expect(ids).toEqual(['today', 'thisweek', 'events', 'tonight', 'whatson', 'cityhall', 'help', 'facilities', 'sports', 'weather', 'holidays', 'schoolholidays']);
    expect(enabledSections(glasgow).find((s) => s.id === 'cityhall')!.label).toBe('Council');
    expect(nav.groups.flatMap((g) => g.items).find((t) => t.id === 'cityhall')!.label).toBe('Council');
  });

  it('keeps US nav labels untouched', () => {
    for (const c of ALL_CONFIGS.filter((x) => x.country === 'us')) {
      expect(enabledSections(c).find((s) => s.id === 'cityhall')!.label).toBe('City hall');
    }
  });

  it('has a contrast-verified accent', () => {
    expect(() => assertAccentContrast('glasgow', glasgow.brand)).not.toThrow();
    const others = ALL_CONFIGS.filter((c) => c.townId !== 'glasgow').map((c) => c.brand?.accent);
    expect(others).not.toContain(glasgow.brand?.accent);
  });

  // Adzuna jobs left the list when Glasgow's collection was switched off (owner 3 dec (11), point 3).
  it('lists only the enabled sources on /about (meetings, Met Office forecast and warnings, Glasgow Life events, Ticketmaster, the S7 sport sources)', () => {
    expect(aboutSourcesFor('glasgow')).toEqual([
      {
        name: 'Glasgow City Council committees and councillors',
        url: 'https://onlineservices.glasgow.gov.uk/councillorsandcommittees/',
      },
      { name: 'Met Office forecast', url: 'https://www.metoffice.gov.uk' },
      { name: 'Met Office weather warnings', url: 'https://www.metoffice.gov.uk/weather/warnings-and-advice/uk-warnings' },
      { name: "Glasgow Life what's on", url: 'https://www.glasgowlife.org.uk' },
      { name: 'Ticketmaster (concerts & tickets)', url: 'https://www.ticketmaster.co.uk' },
      // pre-written sport credits, shown since S7 (owner 2026-12-05)
      { name: 'Sportmonks football data (Celtic and Rangers)', url: 'https://www.sportmonks.com' },
      { name: "Queen's Park FC fixtures", url: 'https://www.queensparkfc.co.uk/' },
      { name: 'Glasgow Clan fixtures and results', url: 'https://clanihc.com/games/fixtures/' },
      { name: 'Caledonia Gladiators fixtures', url: 'https://www.caledoniagladiators.com/' },
    ]);
  });

  it('mirrors its identity in astro.config.mjs (url, accent, zone, noindex set)', () => {
    const cfg = read('../../astro.config.mjs');
    expect(cfg).toContain("glasgow: 'https://glasgowloop.co.uk'");
    expect(cfg).toContain(`glasgow: { accent: '${glasgow.brand!.accent}', accentInk: '${glasgow.brand!.accentInk}', accentDark: '${glasgow.brand!.accentDark}', accentInkDark: '${glasgow.brand!.accentInkDark}' }`);
    expect(cfg).toContain("glasgow: 'Europe/London'");
    // Glasgow launched (not in the set); the set mirrors town-registry.mjs noindexSite (Chicago C2: chicago_il until C4).
    const m = cfg.match(/NOINDEX_SITE_TOWNS = new Set\((\[[^\]]*\])\)/);
    expect(m).not.toBeNull();
    const set = (Function(`return ${m![1]}`)() as string[]).sort();
    expect(set).not.toContain('glasgow');
    expect(set).toEqual(Object.values(TOWN_REGISTRY).filter((t) => t.noindexSite).map((t) => t.townId).sort());
  });

  it('gb legal/about components are British-spelled', () => {
    for (const f of ['PrivacyBody', 'CookiesBody', 'TermsBody', 'AboutBody']) {
      const text = read(`../components/legal/gb/${f}.astro`).replace(/^---[\s\S]*?---/, '');
      expect(findSpellingViolations(text, 'british'), f).toEqual([]);
    }
  });
});
