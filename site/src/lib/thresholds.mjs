/**
 * City-tunable thresholds, three tiers (multi-authority A5c, owner 2026-12-12):
 *
 *   global   GLOBAL_THRESHOLDS below: values that are the same everywhere until a town says otherwise.
 *   country  config/countries/<us|gb>.json "thresholds": the cultural values (when "tonight", happy hour and club night start, what counts
 *            as open late / open tonight, the evening's last start, when the weekend starts on the front page, the air-quality level shown).
 *            These keys have no global value: every country profile must set all of them.
 *   city     configs/<town>.json "site_thresholds": overrides only, any key of either tier above. housing (market-specific) lives in the town's
 *            features.housing_market block and has no default: a town without a housing source has housing = null.
 *
 * resolveThresholds() merges the tiers and refuses unknown keys, a country key in the global tier or a missing country key. The resolved
 * object for the town being built reaches every bundle (server, browser, vitest) as the compile-time constant __SITE_THRESHOLDS__ (Vite
 * define in astro.config.mjs); astro.config.mjs and plain Node scripts resolve it from SITE_CITY. Modules that astro.config.mjs or plain Node
 * load at import time (week-count.mjs, month-gate.mjs) read it inside functions, never at module level.
 * No static Node imports: the browser bundles this file too. Types: thresholds.d.mts.
 */

export const GLOBAL_THRESHOLDS = {
  evening: { nights: 14, enterItems: 6, exitItems: 5, openLateMinPlaces: 3, enterGroups: 3, exitGroups: 2.5, registerHorizonDays: 14, jsonLdMax: 60,
    highlights: 3, weekendRowsPerGroup: 8 },
  radius: { inTownMiles: 5, neighborhoodKm: 1.2, nearbyMiles: 25 },
  gigs: { aroundMiles: 15, days: 14, min: 10, minInTown: 5 },
  bigShows: { horizonDays: 60 },
  sports: { signLookaheadDays: 7, maxResults: 6, maxRows: 7, indexWindowDays: 60, indexMinGames: 5 },
  rail: { meetingDays: 45, holidayDays: 60 },
  ticketmaster: { horizonDays: 365, marqueeSize: 6, listJsonLdDays: 14 },
  university: { lookaheadDays: 7 },
  frontPage: { bigWithinDays: 3, minEvents: 3, secondaries: 4, guides: 2 },
  digest: { compact: 5, nearbyPerDay: 3, nearbyTowns: 3 },
  openLate: { maxRows: 24, minPerArea: 2, maxPerArea: 4, pageMinPlaces: 5 },
  openTonight: { perGroup: 8, minPlaces: 3 },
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
};

/** Keys every country profile sets (cultural); never in GLOBAL_THRESHOLDS. */
export const COUNTRY_THRESHOLD_KEYS = {
  tonight: ['fromHour', 'happyHourFromHour', 'clubFromHour'],
  evening: ['lastStartHour'],
  openLate: ['afterMinutes'],
  openTonight: ['afterMinutes'],
  frontPage: ['weekendFromHour'],
  airQuality: ['showFrom'],
};

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

function allowedKeys() {
  const out = {};
  for (const [g, o] of Object.entries(GLOBAL_THRESHOLDS)) out[g] = new Set(Object.keys(o));
  for (const [g, ks] of Object.entries(COUNTRY_THRESHOLD_KEYS)) { out[g] ??= new Set(); for (const k of ks) out[g].add(k); }
  return out;
}

function checkShape(label, tier, allowed, problems) {
  if (tier == null) return;
  if (!isObj(tier)) { problems.push(`${label}: not an object`); return; }
  for (const [g, o] of Object.entries(tier)) {
    if (g.startsWith('_')) continue; // "_note" keys in JSON
    if (!allowed[g]) { problems.push(`${label}: unknown group "${g}"`); continue; }
    if (!isObj(o)) { problems.push(`${label}: "${g}" is not an object`); continue; }
    for (const [k, v] of Object.entries(o)) {
      if (!allowed[g].has(k)) problems.push(`${label}: unknown key "${g}.${k}"`);
      else if (typeof v !== 'number' || !Number.isFinite(v)) problems.push(`${label}: "${g}.${k}" is not a number`);
    }
  }
}

/**
 * Merge global <- country <- city. `country` is the country profile's "thresholds" block, `city` the town's "site_thresholds" block (or
 * undefined), `housing` the town's market values or null. Throws with every problem listed.
 */
export function resolveThresholds(country, city, housing, label = 'town') {
  const allowed = allowedKeys();
  const problems = [];
  for (const [g, ks] of Object.entries(COUNTRY_THRESHOLD_KEYS)) for (const k of ks) {
    if (GLOBAL_THRESHOLDS[g] && k in GLOBAL_THRESHOLDS[g]) problems.push(`global tier sets country key "${g}.${k}"`);
    if (!isObj(country?.[g]) || typeof country[g][k] !== 'number') problems.push(`${label}: country profile is missing "${g}.${k}"`);
  }
  checkShape(`${label} country profile`, country, allowed, problems);
  checkShape(`${label} site_thresholds`, city, allowed, problems);
  if (housing != null && !(isObj(housing) && typeof housing.outlierPriceFloor === 'number' && typeof housing.smallSample === 'number')) {
    problems.push(`${label}: housing needs outlierPriceFloor and smallSample (numbers)`);
  }
  if (problems.length) throw new Error(['Invalid thresholds:', ...problems].join('\n'));
  const out = {};
  for (const g of Object.keys(allowed)) {
    out[g] = { ...(GLOBAL_THRESHOLDS[g] ?? {}) };
    for (const tier of [country, city]) if (isObj(tier?.[g])) Object.assign(out[g], tier[g]);
  }
  out.housing = housing ?? null;
  return out;
}

/** The town's housing-market values from configs/<town>.json features.housing_market, or null when the town sets none (no sales source).
 *  Independent of `enabled`: Moreno Valley's /home-sales/ is retired, but Month in Review still reads its past sales. */
export function housingFromTownConfig(townConfig) {
  const h = townConfig?.features?.housing_market;
  if (h?.outlier_price_floor == null && h?.small_sample == null) return null;
  return { outlierPriceFloor: h.outlier_price_floor, smallSample: h.small_sample };
}

/** City tier: configs/<town>.json site_thresholds, plus the one tunable the Python pipeline reads from its own place in the same file:
 *  features.whats_on.ticketmaster.marquee_size (ai_pipeline/event_deck_digest.py, default 6 there too) is ticketmaster.marqueeSize. */
export function cityTier(townConfig) {
  const tier = { ...(townConfig?.site_thresholds ?? {}) };
  const marquee = townConfig?.features?.whats_on?.ticketmaster?.marquee_size;
  if (marquee != null) tier.ticketmaster = { ...(tier.ticketmaster ?? {}), marqueeSize: marquee };
  return tier;
}

/** Resolve a town from its JSON config and its country profile (both already parsed). */
export function thresholdsFromConfigs(townConfig, countryProfile) {
  return resolveThresholds(countryProfile?.thresholds, cityTier(townConfig), housingFromTownConfig(townConfig), townConfig?.town_id ?? 'town');
}

/** Node only (astro.config.mjs, scripts): read configs/<town>.json and config/countries/<country>.json from the repo. */
export function thresholdsForTown(townId) {
  const fs = globalThis.process?.getBuiltinModule?.('node:fs');
  if (!fs) throw new Error('thresholdsForTown needs Node (node:fs)');
  const here = import.meta.url; // through a variable: Vite turns new URL(<literal>, import.meta.url) into bundled assets
  const read = (rel) => JSON.parse(fs.readFileSync(new URL(rel, here), 'utf8'));
  const town = read(`../../../configs/${townId}.json`);
  return thresholdsFromConfigs(town, read(`../../../config/countries/${town.country ?? 'us'}.json`));
}

/** The thresholds of the town being built: __SITE_THRESHOLDS__ in every Vite bundle (server, browser, vitest), globalThis in
 *  astro.config.mjs, and in a plain Node script the town in SITE_CITY. */
export function siteThresholds() {
  // eslint-disable-next-line no-undef
  if (typeof __SITE_THRESHOLDS__ !== 'undefined') return __SITE_THRESHOLDS__;
  if (globalThis.__SITE_THRESHOLDS__) return globalThis.__SITE_THRESHOLDS__;
  const town = globalThis.process?.env?.SITE_CITY;
  if (town) return (globalThis.__SITE_THRESHOLDS__ = thresholdsForTown(town));
  throw new Error('site thresholds are not resolved: no __SITE_THRESHOLDS__ (astro.config.mjs define) and no SITE_CITY');
}
