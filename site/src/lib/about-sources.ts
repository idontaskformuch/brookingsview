/**
 * Curated public source links for /about -- see NEEDS-HUMAN-REVIEW.md
 * "Liveliness Spec" §5: "An actual list, per town, with links... Generate
 * it from config so it cannot drift."
 *
 * Display name and public-facing URL are hand-curated here (configs/
 * <town>.json's own url/endpoint fields are frequently API roots or raw
 * ICS/KML feeds -- exactly the wrong thing to hand a reader). WHETHER a row
 * is shown is derived from config only (owner 2026-12-02): each row names
 * the config sources it credits (`refs`) and is shown only while one of
 * them actually runs.
 *
 * A ref is one of:
 *   '<key>'            data_sources[key] (a block without sub-sources)
 *   '<key>.<name>'     one sub-source in data_sources[key].sources (e.g. 'events.library')
 *   'sports.<program>' one entry in the top-level sports.sources (local sports, sports/runner.py)
 *   'ticketmaster'     features.whats_on.ticketmaster
 *   'open_sessions.x'  features.open_sessions.feeds (scrapers/openactive_sessions.py)
 *   'evening_register.<venue_id>'  one venue in the /tonight register (read while ai.generators.evening_register is on);
 *                      these rows are generated from the register itself (registerRows) and listed separately on /about
 *
 * The footer's source sentence (sourceBlurbFor) follows the same rule, see BLURB_BODIES.
 *
 * A source RUNS when its block is enabled, not paused, not manual curation
 * (facilities: hand-checked facts, nothing is fetched) and not a stub parser
 * (StubParser: fetches nothing). A sub-source additionally runs only when it
 * is not `paused` (the only switch EventsParser honours on a sub-source) and
 * its kind is not one that is never fetched ('blocked', 'unconfirmed').
 *
 * creditProblems() is the build check (owner 2026-12-02): it fails when a
 * running source has no credit row, when a row points at a paused, blocked
 * or unconfirmed source, when a ref names a source that does not exist, or
 * when a row credits a whole multi-source block without naming the
 * sub-source. It runs on all four real configs when this module is loaded,
 * so every build of every city (and every test importing it) throws on a
 * problem. Rows for sources that are merely disabled, or stubs, may stay
 * pre-written: they are hidden and appear when the source starts running.
 */
import brookingsConfig from '../../../configs/brookings_sd.json';
import morenoValleyConfig from '../../../configs/moreno_valley_ca.json';
import broomfieldConfig from '../../../configs/broomfield_co.json';
import glasgowConfig from '../../../configs/glasgow.json';
import chicagoConfig from '../../../configs/chicago_il.json';
import manchesterConfig from '../../../configs/greater_manchester.json';

export interface AboutSource { name: string; url: string; }

export interface CuratedSource { refs: string[]; name: string; url: string; }

const NEVER_FETCHED_KINDS = new Set(['blocked', 'unconfirmed']);

// Mirror of scrapers/runner.py REGISTRY keys and the subset whose parser is a StubParser.
// tests/test_about_sources_registry_mirror.py fails when either drifts from the Python side.
export const RUNNER_KEYS = [
  'noaa', 'nws', 'met_office_warnings', 'met_office_datahub', 'legistar', 'escribe', 'agendalink', 'coins', 'jobs',
  'rivco_assessor', 'pro_sports', 'school_alerts', 'sdsu_events', 'traffic', 'cdot', 'vail_news', 'usda',
  'alert_center_restrictions', 'capital_projects', 'smartgov', 'civicengage_agenda_center', 'sd_dot_511', 'county_alerts',
  'chicago_elms', 'cta_alerts',
  'events',
];
export const STUB_RUNNER_KEYS = ['sd_dot_511', 'smartgov'];
const RUNNER = new Set(RUNNER_KEYS);
const STUBS = new Set(STUB_RUNNER_KEYS);

// URLs verified live elsewhere in this codebase (data/facilities/*.json,
// or the config's own already-human-facing url/endpoint field) -- never
// guessed here.
const BROOKINGS_CURATED: CuratedSource[] = [
  { refs: ['city_meetings'], name: 'City Council agendas (Legistar)', url: 'https://cityofbrookings.legistar.com' },
  { refs: ['county_meetings'], name: 'Brookings County Commission agendas', url: 'https://www.brookingscountysd.gov/AgendaCenter' },
  { refs: ['events.library'], name: 'Brookings Public Library events calendar', url: 'https://www.brookingslibrary.org/' },
  // events.chamber_business: link-only since 2026-12-18 (GrowthZone bot challenge, rule 13), no longer fetched, so no credit row.
  // Visit Brookings moved to growthalliance.org (owner 2026-12-18); the same pages also carry Jacks Club Hockey (sports program sdsu-club-hockey).
  { refs: ['events.chamber', 'sports.sdsu-club-hockey'], name: 'Visit Brookings events calendar (Brookings Regional Growth Alliance)', url: 'https://growthalliance.org/events/' },
  { refs: ['sdsu_events'], name: 'SDSU campus events calendar', url: 'https://www.sdstate.edu/event-calendar' },
  { refs: ['sports.sdsu'], name: 'SDSU Jackrabbits athletics', url: 'https://gojacks.com' },
  // Owner 2026-12-02: the school closures/alerts feed was running uncredited. URL = config's own public_url.
  { refs: ['school_alerts'], name: 'Brookings School District alerts', url: 'https://www.brookings.k12.sd.us/' },
  { refs: ['weather'], name: 'National Weather Service forecast', url: 'https://www.weather.gov' },
  { refs: ['weather_alerts'], name: 'National Weather Service alerts', url: 'https://alerts.weather.gov' },
  { refs: ['county_alerts'], name: 'Brookings County alerts', url: 'https://www.brookingscountysd.gov' },
  { refs: ['ag_markets'], name: 'USDA market prices', url: 'https://www.ams.usda.gov/market-news' },
  // SmartGovParser is a stub (fetches nothing): hidden until it is built.
  { refs: ['business_licenses'], name: 'City of Brookings business & liquor licenses (SmartGov)', url: 'https://ci-brookings-sd.smartgovcommunity.com/' },
  { refs: ['ticketmaster'], name: 'Ticketmaster (concerts & tickets)', url: 'https://www.ticketmaster.com' },
];

const MORENO_VALLEY_CURATED: CuratedSource[] = [
  { refs: ['city_meetings'], name: 'City Council & Planning Commission agendas (eSCRIBE)', url: 'https://pub-morenovalley.escribemeetings.com' },
  // Owner 2026-12-02: the city and library Tockify calendars are paused (waiting for permission), so they are not
  // credited; when a pause is lifted the build check demands a credit row for it. Farm House Collective is the events
  // sub-source that runs. URL = the site's root (the config holds only the ?ical=1 export).
  { refs: ['events.farm_house_collective'], name: 'Farm House Collective events (Riverside)', url: 'https://farmhousecollective.com/' },
  // Owner 2026-12-03: the Business & Employment Resource Center's workshop calendar (config holds only the ?ical=1 export).
  { refs: ['events.berc'], name: 'Moreno Valley Economic Development', url: 'https://morenovalleybusiness.com/events/' },
  { refs: ['property_sales'], name: "Riverside County Assessor's property sales report", url: 'https://www.rivcoacr.org/property-sales-report' },
  { refs: ['weather'], name: 'National Weather Service forecast', url: 'https://www.weather.gov' },
  { refs: ['weather_alerts'], name: 'National Weather Service alerts', url: 'https://alerts.weather.gov' },
  { refs: ['school_alerts'], name: 'Moreno Valley Unified School District news', url: 'https://www.mvusd.net/engage/news' },
  { refs: ['traffic'], name: 'Caltrans QuickMap', url: 'https://quickmap.dot.ca.gov' },
  { refs: ['workplace_watch'], name: 'Glassdoor and Indeed (via aggregated search summaries)', url: 'https://www.glassdoor.com' },
  { refs: ['ticketmaster'], name: 'Ticketmaster (concerts & tickets)', url: 'https://www.ticketmaster.com' },
];

// Rows for disabled sources (school_alerts_*, vail_news) are pre-written and appear when their config is enabled.
const BROOMFIELD_CURATED: CuratedSource[] = [
  { refs: ['city_meetings'], name: 'City Council agendas (AgendaLink)', url: 'https://horizon.agendalink.app/engage/broomfield/' },
  { refs: ['school_alerts_adams12'], name: 'Adams 12 Five Star Schools closures', url: 'https://www.adams12.org/our-district/communications/weather-delays-and-closures' },
  { refs: ['school_alerts_bvsd'], name: 'Boulder Valley School District', url: 'https://www.bvsd.org' },
  // Owner 2026-12-02: the events credit names the sub-sources that are actually fetched. The city's WebTrac/calendar
  // entries are kind "blocked" and never fetched. broomfield_chamber is paused and has no row: lifting the pause makes
  // the build check demand one.
  { refs: ['events.chippers_100_nickel'], name: "100 Nickel at Chipper's Lanes events", url: 'https://chipperslanes.com/' },
  { refs: ['events.four_noses_broomfield', 'evening_register.four-noses'], name: '4 Noses Brewing (Broomfield taproom) events', url: 'https://www.4nosesbrewing.com/broomfield-events' },
  { refs: ['events.broomfield_symphony'], name: 'Broomfield Symphony Orchestra concerts', url: 'https://broomfieldsymphony.org/' },
  // Owner 2026-12-02: the city's own restrictions and capital projects sources get their own rows. URLs = the config's
  // own page URLs (the fire category page of the Alert Center; the capital projects list).
  { refs: ['restrictions'], name: 'Broomfield fire and water restrictions (city Alert Center)', url: 'https://broomfield.org/AlertCenter.aspx?CID=Fire-Alerts-and-Restrictions-8' },
  { refs: ['capital_projects'], name: 'Broomfield current capital improvement projects', url: 'https://www.broomfield.org/3763/Current-Capital-Improvement-Projects' },
  { refs: ['weather'], name: 'National Weather Service forecast', url: 'https://www.weather.gov' },
  { refs: ['weather_alerts'], name: 'National Weather Service alerts', url: 'https://alerts.weather.gov' },
  { refs: ['traffic'], name: 'CDOT / COtrip', url: 'https://www.cotrip.org' },
  { refs: ['workplace_watch'], name: 'Glassdoor and Indeed (via aggregated search summaries)', url: 'https://www.glassdoor.com' },
  { refs: ['vail_news'], name: 'Vail Resorts news & stories (regional roundup)', url: 'https://news.vailresorts.com/news-and-stories' },
  { refs: ['ticketmaster'], name: 'Ticketmaster (concerts & tickets)', url: 'https://www.ticketmaster.com' },
];

const GLASGOW_CURATED: CuratedSource[] = [
  { refs: ['city_meetings'], name: 'Glasgow City Council committees and councillors', url: 'https://onlineservices.glasgow.gov.uk/councillorsandcommittees/' },
  { refs: ['weather'], name: 'Met Office forecast', url: 'https://www.metoffice.gov.uk' },
  { refs: ['weather_alerts'], name: 'Met Office weather warnings', url: 'https://www.metoffice.gov.uk/weather/warnings-and-advice/uk-warnings' },
  { refs: ['traffic'], name: 'Traffic Scotland', url: 'https://www.trafficscotland.org' },
  { refs: ['events.glasgow_life'], name: "Glasgow Life what's on", url: 'https://www.glasgowlife.org.uk' },
  { refs: ['ticketmaster'], name: 'Ticketmaster (concerts & tickets)', url: 'https://www.ticketmaster.co.uk' },
  // Sports hub (S6, 2026-12-04): pre-written, hidden until sports.enabled is true (the sources then run on the site).
  { refs: ['sports.scottish-premiership'], name: 'Sportmonks football data (Celtic and Rangers)', url: 'https://www.sportmonks.com' },
  { refs: ['sports.queens-park', 'sports.queens-park-women'], name: "Queen's Park FC fixtures", url: 'https://www.queensparkfc.co.uk/' },
  { refs: ['sports.glasgow-clan'], name: 'Glasgow Clan fixtures and results', url: 'https://clanihc.com/games/fixtures/' },
  { refs: ['sports.gladiators-men', 'sports.gladiators-women'], name: 'Caledonia Gladiators fixtures', url: 'https://www.caledoniagladiators.com/' },
];

// Chicago C3 (owner 18 Dec 2026): the Park District's events via the City Data Portal (tn7v-6rnw). Name and link = the dataset's
// attribution + attributionLink; the City's disclaimer and per-event credit: lib/data-portal.ts.
const CHICAGO_CURATED: CuratedSource[] = [
  { refs: ['events.chicago_park_district'], name: 'Chicago Park District events (via the City of Chicago Data Portal)',
    url: 'https://www.chicagoparkdistrict.com/' },
  { refs: ['events.chicago_public_library'], name: 'Chicago Public Library events (via the City of Chicago Data Portal)',
    url: 'https://www.chipublib.org/' },
  { refs: ['city_meetings'], name: "City Council and committee meetings (Office of the City Clerk, eLMS)",
    url: 'https://chicityclerkelms.chicago.gov/Meetings/' },
  // CTA Developer License (owner 19 Dec): their suggested credit wording; no logo, no wording that suggests affiliation.
  { refs: ['transit_alerts'], name: 'Bus and train service alerts: data provided by CTA',
    url: 'https://www.transitchicago.com/' },
  { refs: ['weather'], name: 'National Weather Service forecast', url: 'https://www.weather.gov' },
  { refs: ['weather_alerts'], name: 'National Weather Service alerts', url: 'https://alerts.weather.gov' },
];

// Manchester View, etapp 1 (owner 31 Dec 2026).
const MANCHESTER_CURATED: CuratedSource[] = [
  // The sport sessions (OpenActive, CC BY 4.0), owner 1 Jan 2027.
  { refs: ['open_sessions.trafford'], name: 'Trafford Community Leisure Trust (sport sessions)', url: 'https://twmove.co.uk/' },
  { refs: ['open_sessions.wigan'], name: 'Wigan Leisure and Culture Trust (sport sessions)', url: 'https://bewellwigan.org/' },
  { refs: ['open_sessions.oldham'], name: 'Oldham Community Leisure (sport sessions)', url: 'https://www.oldhamactive.co.uk/' },
  { refs: ['open_sessions.netball'], name: 'England Netball (netball sessions)', url: 'https://www.englandnetball.co.uk/' },
  { refs: ['ticketmaster'], name: 'Ticketmaster (concerts & tickets)', url: 'https://www.ticketmaster.co.uk' },
  { refs: ['weather'], name: 'Met Office forecast', url: 'https://www.metoffice.gov.uk' },
  { refs: ['weather_alerts'], name: 'Met Office weather warnings', url: 'https://www.metoffice.gov.uk/weather/warnings-and-advice/uk-warnings' },
];

const CURATED_BY_TOWN: Record<string, { config: any; curated: CuratedSource[] }> = {
  brookings_sd: { config: brookingsConfig, curated: BROOKINGS_CURATED },
  moreno_valley_ca: { config: morenoValleyConfig, curated: MORENO_VALLEY_CURATED },
  broomfield_co: { config: broomfieldConfig, curated: BROOMFIELD_CURATED },
  glasgow: { config: glasgowConfig, curated: GLASGOW_CURATED },
  chicago_il: { config: chicagoConfig, curated: CHICAGO_CURATED },
  greater_manchester: { config: manchesterConfig, curated: MANCHESTER_CURATED },
};

// 'live' = runs; 'off' = disabled, stub or manual curation (a pre-written row may wait for it);
// 'paused' / 'never_fetched' = a credit row must not point at it; 'missing' = no such source in config.
export type RefStatus = 'live' | 'off' | 'paused' | 'never_fetched' | 'missing';

// Mirrors scrapers/runner.py _resolve_key: provider, type, parser, (type=api -> provider), then the data_sources key.
function runnerKey(block: any, key: string): string | null {
  for (const c of [block.provider, block.type, block.parser]) if (c && RUNNER.has(c)) return c;
  return RUNNER.has(key) ? key : null;
}

function blockRuns(block: any, key: string): boolean {
  if (!block || block.enabled !== true || block.paused) return false;
  if (block.type === 'manual_curation') return false;
  const rk = runnerKey(block, key);
  return !(rk && STUBS.has(rk));
}

// Mirrors scripts/refresh_evening_register.py towns_with_register(): the register is read when it has venues and the
// ai.generators.evening_register switch is on (ai_pipeline/generator_switch.py).
function registerRuns(config: any): boolean {
  const g = config.ai?.generators?.evening_register;
  const on = typeof g === 'object' && g !== null ? g.enabled === true : g === true;
  return on && (config.evening_register?.venues ?? []).length > 0;
}

function subSources(block: any): any[] {
  return (Array.isArray(block?.sources) ? block.sources : []).filter((s: any) => s && typeof s === 'object');
}

function subStatus(s: any): RefStatus {
  if (s.paused) return 'paused';
  if (NEVER_FETCHED_KINDS.has(s.kind)) return 'never_fetched';
  return 'live';
}

export function refStatus(config: any, ref: string): RefStatus {
  if (ref.startsWith('open_sessions.')) {
    const o = config.features?.open_sessions;
    return !o?.feeds?.includes(ref.slice('open_sessions.'.length)) ? 'missing' : o.enabled === true ? 'live' : 'off';
  }
  if (ref === 'ticketmaster') {
    const tm = config.features?.whats_on?.ticketmaster;
    if (tm === undefined) return 'missing';
    return (tm === true || tm?.enabled === true) ? 'live' : 'off';
  }
  const dot = ref.indexOf('.');
  const key = dot < 0 ? ref : ref.slice(0, dot);
  const sub = dot < 0 ? null : ref.slice(dot + 1);
  if (key === 'evening_register') {
    const v = (config.evening_register?.venues ?? []).find((x: any) => x?.venue_id === sub);
    if (!v) return 'missing';
    return v.reader || registerRuns(config) ? 'live' : 'off'; // a `reader` venue needs no model (scripts/refresh_club_calendars.py)
  }
  if (key === 'sports') {
    const s = (config.sports?.sources ?? []).find((x: any) => x?.program === sub);
    if (!s) return 'missing';
    return config.sports?.enabled === true ? 'live' : 'off';
  }
  const block = config.data_sources?.[key];
  if (!block) return 'missing';
  if (sub === null) return blockRuns(block, key) ? 'live' : 'off';
  const s = subSources(block).find((x) => x.name === sub);
  if (!s) return 'missing';
  const st = subStatus(s);
  if (st !== 'live') return st;
  return blockRuns(block, key) ? 'live' : 'off';
}

/** Every source in the config that actually runs, as refs. */
export function runningRefs(config: any): string[] {
  const out: string[] = [];
  for (const [key, block] of Object.entries<any>(config.data_sources ?? {})) {
    if (!blockRuns(block, key)) continue;
    const subs = subSources(block);
    if (subs.length === 0) out.push(key);
    else for (const s of subs) if (subStatus(s) === 'live') out.push(`${key}.${s.name}`);
  }
  if (config.sports?.enabled === true) {
    for (const s of config.sports.sources ?? []) if (s?.program) out.push(`sports.${s.program}`);
  }
  if (refStatus(config, 'ticketmaster') === 'live') out.push('ticketmaster');
  if (config.features?.open_sessions?.enabled === true) for (const f of config.features.open_sessions.feeds) out.push(`open_sessions.${f}`);
  for (const v of config.evening_register?.venues ?? []) if (v?.venue_id && (v.reader || registerRuns(config))) out.push(`evening_register.${v.venue_id}`);
  return out;
}

/**
 * Credit rows for the evening register (/tonight), owner 2026-12-02: one per venue, name and page URL straight from the
 * register entry in config (the venue's own events page, the URL the register reads). A venue already credited by a
 * curated row (4 Noses: also an events sub-source) gets no second row.
 */
export function registerRows(config: any, curated: CuratedSource[]): CuratedSource[] {
  const covered = new Set(curated.flatMap((c) => c.refs));
  return (config.evening_register?.venues ?? [])
    .filter((v: any) => v?.venue_id && !covered.has(`evening_register.${v.venue_id}`))
    .map((v: any) => ({ refs: [`evening_register.${v.venue_id}`], name: String(v.name), url: String(v.url) }));
}

/** The build check: an empty list means every running source is credited and no credit points at a stopped source.
 *  Register rows are generated by registerRows() and checked together with the hand-curated rows. */
export function creditProblems(config: any, curated: CuratedSource[]): string[] {
  const problems: string[] = [];
  const town = config.town_id ?? '?';
  const all = [...curated, ...registerRows(config, curated)];
  const credited = new Set(all.flatMap((c) => c.refs));
  for (const ref of runningRefs(config)) {
    if (!credited.has(ref)) problems.push(`${town}: source ${ref} runs but has no credit row`);
  }
  for (const c of all) {
    if (c.refs.some((r) => r.startsWith('evening_register.')) && !/^https:\/\//.test(c.url)) {
      problems.push(`${town}: credit "${c.name}" has no https URL`);
    }
    if (c.refs.length === 0) problems.push(`${town}: credit "${c.name}" names no source`);
    for (const ref of c.refs) {
      const st = refStatus(config, ref);
      if (st === 'missing') problems.push(`${town}: credit "${c.name}" points at ${ref}, which is not in config`);
      if (st === 'paused') problems.push(`${town}: credit "${c.name}" points at paused source ${ref}`);
      if (st === 'never_fetched') problems.push(`${town}: credit "${c.name}" points at blocked/unconfirmed source ${ref}`);
      if (!ref.includes('.') && subSources(config.data_sources?.[ref]).length > 0) {
        problems.push(`${town}: credit "${c.name}" credits the whole block ${ref}; name the sub-source (${ref}.<name>)`);
      }
    }
  }
  return problems;
}

function enabledSources(config: any, curated: CuratedSource[]): AboutSource[] {
  return curated
    .filter((c) => c.refs.some((r) => refStatus(config, r) === 'live'))
    .map((c) => ({ name: c.name, url: c.url }));
}

// ---- Footer / "how we gather this" / llms.txt source sentence (owner 2026-12-02: derived from config, same rule) -----
// A short summary naming the publishers behind the main sources, not every source (the full list is /about). Each body is
// named only while one of its refs runs, and the build check refuses a body that points at a paused, blocked,
// unconfirmed or missing source (Moreno Valley's library calendar is paused, so the library is not named).
export interface BlurbBody { refs: string[]; label: string; }

const BLURB_BODIES: Record<string, BlurbBody[]> = {
  brookings_sd: [
    { refs: ['city_meetings'], label: 'the City of Brookings' },
    { refs: ['county_meetings', 'county_alerts'], label: 'Brookings County' },
    { refs: ['sdsu_events', 'sports.sdsu'], label: 'South Dakota State University' },
    { refs: ['school_alerts'], label: 'the Brookings School District' },
    { refs: ['events.library'], label: 'Brookings Public Library' },
  ],
  moreno_valley_ca: [
    { refs: ['city_meetings'], label: 'the City of Moreno Valley' },
    { refs: ['property_sales'], label: 'Riverside County' },
  ],
  broomfield_co: [
    { refs: ['city_meetings', 'restrictions', 'capital_projects'], label: 'the City and County of Broomfield' },
    { refs: ['weather', 'weather_alerts'], label: 'the National Weather Service' },
    { refs: ['traffic'], label: 'the Colorado Department of Transportation' },
  ],
  glasgow: [
    { refs: ['city_meetings'], label: 'Glasgow City Council' },
    { refs: ['events.glasgow_life'], label: 'Glasgow Life' },
    { refs: ['weather', 'weather_alerts'], label: 'the Met Office' },
  ],
  chicago_il: [
    { refs: ['events.chicago_park_district'], label: 'the Chicago Park District' },
    { refs: ['events.chicago_public_library'], label: 'the Chicago Public Library' },
    { refs: ['city_meetings'], label: 'the Office of the City Clerk' },
    { refs: ['transit_alerts'], label: 'the Chicago Transit Authority' },
    { refs: ['weather', 'weather_alerts'], label: 'the National Weather Service' },
  ],
  greater_manchester: [
    { refs: ['weather', 'weather_alerts'], label: 'the Met Office' },
    { refs: ['ticketmaster'], label: 'Ticketmaster' },
    { refs: ['open_sessions.trafford'], label: 'Trafford Community Leisure Trust' },
    { refs: ['open_sessions.wigan'], label: 'Wigan Leisure and Culture Trust' },
    { refs: ['open_sessions.oldham'], label: 'Oldham Community Leisure' },
    { refs: ['open_sessions.netball'], label: 'England Netball' },
  ],
};

function joinList(items: string[]): string {
  if (items.length <= 1) return items.join('');
  if (items.length === 2) return `${items[0]} and ${items[1]}`;
  return `${items.slice(0, -1).join(', ')}, and ${items[items.length - 1]}`;
}

export function blurbProblems(config: any, bodies: BlurbBody[]): string[] {
  const town = config.town_id ?? '?';
  const problems: string[] = [];
  for (const b of bodies) {
    for (const ref of b.refs) {
      const st = refStatus(config, ref);
      if (st === 'missing') problems.push(`${town}: source sentence names "${b.label}" for ${ref}, which is not in config`);
      if (st === 'paused') problems.push(`${town}: source sentence names "${b.label}" for paused source ${ref}`);
      if (st === 'never_fetched') problems.push(`${town}: source sentence names "${b.label}" for blocked/unconfirmed source ${ref}`);
    }
  }
  // A town where nothing runs yet (a pre-launch skeleton) has no sentence at all (sourceBlurbFrom returns ''); once one source runs,
  // the sentence must name it.
  if (runningRefs(config).length > 0 && !bodies.some((b) => b.refs.some((r) => refStatus(config, r) === 'live'))) {
    problems.push(`${town}: source sentence names no running source`);
  }
  return problems;
}

/** "<Site> gathers public information from A, B, and C." -- only bodies with a running source. '' when none runs (a pre-launch
 *  skeleton, Chicago C2): the sentence is left out, never "gathers public information from ." */
export function sourceBlurbFor(townId: string, siteName: string): string {
  const entry = CURATED_BY_TOWN[townId];
  return entry ? sourceBlurbFrom(entry.config, BLURB_BODIES[townId] ?? [], siteName) : '';
}

/** sourceBlurbFor on a given config (tests: a town with no running source). */
export function sourceBlurbFrom(config: any, allBodies: BlurbBody[], siteName: string): string {
  const bodies = allBodies.filter((b) => b.refs.some((r) => refStatus(config, r) === 'live'));
  if (bodies.length === 0) return '';
  return `${siteName} gathers public information from ${joinList(bodies.map((b) => b.label))}.`;
}

/** Problems across all four real configs; the module throws on load if there are any. */
export function allCreditProblems(): string[] {
  return Object.entries(CURATED_BY_TOWN).flatMap(([town, e]) => [
    ...creditProblems(e.config, e.curated),
    ...blurbProblems(e.config, BLURB_BODIES[town] ?? []),
  ]);
}

const LOAD_PROBLEMS = allCreditProblems();
if (LOAD_PROBLEMS.length > 0) {
  throw new Error(`about-sources: source credits do not match config (owner 2026-12-02):\n  ${LOAD_PROBLEMS.join('\n  ')}`);
}

/** Closure Watch (owner 2026-12-05 p2): the data_sources key of the town's school_alerts block for `district`, and whether it runs
 *  (enabled, not paused -- the same rule as /about). null when the town has no such block. */
export function schoolAlertsSourceFor(townId: string, district: string): { key: string; runs: boolean } | null {
  const config = CURATED_BY_TOWN[townId]?.config;
  for (const [key, block] of Object.entries<any>(config?.data_sources ?? {})) {
    if (block?.type === 'school_alerts' && block.district === district) return { key, runs: blockRuns(block, key) };
  }
  return null;
}

// A binary (townId === 'brookings_sd' ? A : B) ternary here would silently
// hand a THIRD town whichever list happens to be the ":" branch -- exactly
// the class of bug found during Broomfield's launch survey (would have
// misattributed Moreno Valley's Riverside County/Caltrans sources to
// Broomfield's /about page). A real per-town lookup instead, so an unlisted
// town_id gets an empty list rather than someone else's sources.
export function aboutSourcesFor(townId: string): AboutSource[] {
  const entry = CURATED_BY_TOWN[townId];
  return entry ? enabledSources(entry.config, entry.curated) : [];
}

/** The evening register's venue credits for /about. `okVenueIds` = venues whose last check passed robots and the identity
 *  check (db.getEveningRegisterOkVenueIds, status 'ok', the same rule /tonight uses): a skipped or flagged venue is not
 *  read and is never linked. */
export function eveningVenueSourcesFor(townId: string, okVenueIds: Set<string>): AboutSource[] {
  const entry = CURATED_BY_TOWN[townId];
  if (!entry) return [];
  return registerRows(entry.config, entry.curated)
    .filter((c) => refStatus(entry.config, c.refs[0]) === 'live' && okVenueIds.has(c.refs[0].slice('evening_register.'.length)))
    .map((c) => ({ name: c.name, url: c.url }));
}
