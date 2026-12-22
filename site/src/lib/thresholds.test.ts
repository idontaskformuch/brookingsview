import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { GLOBAL_THRESHOLDS, COUNTRY_THRESHOLD_KEYS, resolveThresholds, siteThresholds, thresholdsForTown, cityTier } from './thresholds.mjs';
import { ALL_CONFIGS } from './site-config';

const readJson = (rel: string) => JSON.parse(readFileSync(new URL(rel, import.meta.url), 'utf8'));
const TOWNS = ['brookings_sd', 'moreno_valley_ca', 'broomfield_co', 'glasgow'];
const COUNTRY = { us: readJson('../../../config/countries/us.json').thresholds, gb: readJson('../../../config/countries/gb.json').thresholds };

// The values the constants had before A5c (multi-authority, owner 2026-12-12), identical in every town. A resolved town that differs
// from this table changed behaviour; a deliberate change updates the table in the same commit.
const BEFORE_A5C = {
  evening: { nights: 14, enterItems: 6, exitItems: 5, openLateMinPlaces: 3, enterGroups: 3, exitGroups: 2.5, registerHorizonDays: 14, jsonLdMax: 60,
    highlights: 3, weekendRowsPerGroup: 8, lastStartHour: 23 },
  radius: { inTownMiles: 5, neighborhoodKm: 1.2, nearbyMiles: 25 },
  gigs: { aroundMiles: 15, days: 14, min: 10, minInTown: 5 },
  bigShows: { horizonDays: 60 },
  sports: { signLookaheadDays: 7, maxResults: 6, maxRows: 7, indexWindowDays: 60, indexMinGames: 5 },
  rail: { meetingDays: 45, holidayDays: 60 },
  ticketmaster: { horizonDays: 365, marqueeSize: 6, listJsonLdDays: 14 },
  university: { lookaheadDays: 7 },
  frontPage: { bigWithinDays: 3, minEvents: 3, secondaries: 4, guides: 2, weekendFromHour: 12 },
  digest: { compact: 5, nearbyPerDay: 3, nearbyTowns: 3 },
  openLate: { maxRows: 24, minPerArea: 2, maxPerArea: 4, pageMinPlaces: 5, afterMinutes: 23 * 60 },
  openTonight: { perGroup: 8, minPlaces: 3, afterMinutes: 18 * 60 },
  feed: { eventsPerWeek: 5 },
  restrictions: { shown: 3 },
  quickLinks: { max: 7 },
  tonightCards: { soonCards: 6, nightPairs: 3 },
  today: { shows: 3, later: 5 },
  events: { dayStripMin: 5 },
  help: { maxAgeDays: 45, minEntries: 6 },
  projects: { minUpdates: 2, minHub: 3 },
  month: { minModules: 4 },
  thisWeek: { minItems: 3, recentWeeksIndexed: 1 },
  traffic: { roadMinRows: 2 },
  tonight: { fromHour: 17, happyHourFromHour: 15, clubFromHour: 22 },
  airQuality: { showFrom: 101 },
};
const HOUSING_BEFORE = { moreno_valley_ca: { outlierPriceFloor: 150_000, smallSample: 15 } } as Record<string, unknown>;

describe('site thresholds: three tiers (global -> country profile -> configs/<town>.json)', () => {
  it.each(TOWNS)('%s resolves to exactly the values before A5c', (town) => {
    const t = thresholdsForTown(town);
    const { housing, ...rest } = t;
    expect(rest).toEqual(BEFORE_A5C);
    expect(housing).toEqual(HOUSING_BEFORE[town] ?? null);
  });

  it('greater_manchester: gigs.aroundMiles 18 (owner 22 Dec, Wigan ~17 mi out), everything else as the other towns', () => {
    const { housing, ...rest } = thresholdsForTown('greater_manchester');
    expect(rest).toEqual({ ...BEFORE_A5C, gigs: { ...BEFORE_A5C.gigs, aroundMiles: 18 } });
    expect(housing).toBeNull();
  });

  it('the build gets the town in SITE_CITY (vitest: brookings_sd) through __SITE_THRESHOLDS__', () => {
    expect(siteThresholds()).toEqual(thresholdsForTown(process.env.SITE_CITY ?? 'brookings_sd'));
  });

  it('every town in site-config has a configs/<town>.json that resolves', () => {
    for (const c of ALL_CONFIGS) expect(() => thresholdsForTown(c.townId)).not.toThrow();
  });

  it('the country tier holds exactly the cultural keys, and the global tier none of them', () => {
    for (const c of Object.values(COUNTRY)) {
      const keys = Object.fromEntries(Object.entries(c).filter(([g]) => !g.startsWith('_')).map(([g, o]) => [g, Object.keys(o as object).sort()]));
      expect(keys).toEqual(Object.fromEntries(Object.entries(COUNTRY_THRESHOLD_KEYS).map(([g, ks]) => [g, [...ks].sort()])));
    }
    for (const [g, ks] of Object.entries(COUNTRY_THRESHOLD_KEYS)) for (const k of ks) expect(GLOBAL_THRESHOLDS[g]?.[k]).toBeUndefined();
  });

  it('a city config holds only real overrides: no value equal to the tier above (owner 2026-12-12)', () => {
    const same: string[] = [];
    for (const town of TOWNS) {
      const cfg = readJson(`../../../configs/${town}.json`);
      const above = resolveThresholds(COUNTRY[(cfg.country ?? 'us') as 'us' | 'gb'], undefined, null, town);
      for (const [g, o] of Object.entries(cityTier(cfg))) {
        if (g.startsWith('_')) continue;
        for (const [k, v] of Object.entries(o as Record<string, number>)) if ((above as unknown as Record<string, Record<string, number>>)[g][k] === v) same.push(`${town}: ${g}.${k} = ${v}`);
      }
    }
    expect(same).toEqual([]);
  });

  it('refuses an unknown key, a non-number and a country profile missing a cultural key', () => {
    expect(() => resolveThresholds(COUNTRY.us, { evening: { nigths: 7 } }, null)).toThrow(/unknown key "evening.nigths"/);
    expect(() => resolveThresholds(COUNTRY.us, { gigs: { min: '10' as unknown as number } }, null)).toThrow(/"gigs.min" is not a number/);
    expect(() => resolveThresholds({ ...COUNTRY.us, tonight: { fromHour: 17 } }, undefined, null)).toThrow(/missing "tonight.happyHourFromHour"/);
    expect(() => resolveThresholds(COUNTRY.us, { nope: {} }, null)).toThrow(/unknown group "nope"/);
  });

  it('a city override wins over both tiers above, including a cultural key', () => {
    const t = resolveThresholds(COUNTRY.us, { gigs: { min: 4 }, tonight: { fromHour: 18 } }, null);
    expect(t.gigs.min).toBe(4);
    expect(t.gigs.days).toBe(14);
    expect(t.tonight.fromHour).toBe(18);
    expect(t.tonight.clubFromHour).toBe(22);
  });

  it('marquee size: the Python key features.whats_on.ticketmaster.marquee_size is the city override (one value for both pipelines)', () => {
    expect(cityTier({ features: { whats_on: { ticketmaster: { marquee_size: 4 } } } })).toEqual({ ticketmaster: { marqueeSize: 4 } });
  });

  it('the sitemap filter in astro.config.mjs reads recentWeeksIndexed from the same tiers (no hand-kept mirror)', () => {
    const cfg = readFileSync(new URL('../../astro.config.mjs', import.meta.url), 'utf8');
    expect(cfg).toContain('thresholdsForTown(townId).thisWeek.recentWeeksIndexed');
    expect(cfg).not.toContain('RECENT_WEEKS_OVERRIDE');
    expect(cfg).toContain('__SITE_THRESHOLDS__: JSON.stringify(SITE_THRESHOLDS)');
  });
});
