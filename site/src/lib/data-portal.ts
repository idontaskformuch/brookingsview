/**
 * City of Chicago Data Portal terms on the page (owner 18 Dec 2026, .claude/specs/chicago-a9-plan.md "Data Portal decision").
 *
 * Resident question: where do these listings come from, and who stands behind them?
 *
 * Two things, both derived from config or the row itself so they cannot drift:
 *  - the City's own disclaimer, verbatim, on EVERY page of a town while one of its portal event sources runs (enabled, not paused):
 *    portalDisclaimerFor(). BaseLayout prints it in the footer, so no page that shows portal data can be without it.
 *  - the linked attribution per event: a story whose source_url is on a portal source's own site (each Park District row's url is
 *    its information_link, the event's page on chicagoparkdistrict.com) credits that publisher, linked to that page: portalCredit().
 *    The portal reader is the only way such a URL gets into an event (www.chicagoparkdistrict.com itself is never fetched).
 *
 * CPL (vsdy-d8k7) added 19 Dec: shows only once its source runs (runningPortalSources); the enable is the owner's own yes.
 */
import chicagoConfig from '../../../configs/chicago_il.json';
import { TOWN_CONFIGS } from './town-sports-config';

/** webapps1.chicago.gov/ChicagoTif/disclaimer.html, verbatim (owner 18 Dec). Never edited. */
export const CITY_DATA_PORTAL_DISCLAIMER =
  'This site provides applications using data that has been modified for use from its original source, www.cityofchicago.org, ' +
  'the official website of the City of Chicago. The City of Chicago makes no claims as to the content, accuracy, timeliness, or ' +
  'completeness of any of the data provided at this site.';

export const CITY_DATA_PORTAL_URL = 'https://data.cityofchicago.org/';

export interface PortalSource {
  /** scrapers/event_sources.py kind. */
  kind: string;
  /** The publisher's own site: rows link their pages there. A host matches itself or any subdomain. */
  host: string;
  /** The dataset's attribution (portal metadata), as the owner set it. */
  name: string;
  /** The attribution link from the dataset's metadata. */
  homeUrl: string;
  /** The dataset on the portal. */
  datasetUrl: string;
}

export const PORTAL_SOURCES: PortalSource[] = [
  // tn7v-6rnw metadata (18 Dec): attribution "Chicago Park District", attributionLink http://www.chicagoparkdistrict.com/.
  { kind: 'cpd_portal_events', host: 'chicagoparkdistrict.com', name: 'Chicago Park District',
    homeUrl: 'https://www.chicagoparkdistrict.com/', datasetUrl: 'https://data.cityofchicago.org/d/tn7v-6rnw' },
  // vsdy-d8k7 (owner 18 + 19 Dec): name "Chicago Public Library" (the metadata's attribution field says "City of Chicago"), link the
  // metadata's attributionLink https://www.chipublib.org. Each row links its BiblioCommons event page (event_page.url), never fetched.
  { kind: 'cpl_portal_events', host: 'chipublib.bibliocommons.com', name: 'Chicago Public Library',
    homeUrl: 'https://www.chipublib.org/', datasetUrl: 'https://data.cityofchicago.org/d/vsdy-d8k7' },
];

/** Place datasets on the portal (owner 19 Dec 2026): a place whose source_url is one of these datasets credits its publisher
 *  the same way the events do, plus the portal. CPL branches (x8fc-8rcq, scrapers/chicago_library_branches.py SOURCE_URL). */
export interface PortalPlaceDataset { datasetUrl: string; name: string; homeUrl: string; siteHost: string }
export const PORTAL_PLACE_DATASETS: PortalPlaceDataset[] = [
  { datasetUrl: 'https://data.cityofchicago.org/d/x8fc-8rcq', name: 'Chicago Public Library', homeUrl: 'https://www.chipublib.org/',
    siteHost: 'chipublib.org' },
];

/** Chicago Park District parks (ejsh-fztr "CPD_Parks", scrapers/chicago_parks.py), listed on the area pages only (owner 19 Dec 2026):
 *  credit "Chicago Park District" linked to the metadata's attributionLink, the dataset's licence (Public Domain) said, and the portal. */
export const CPD_PARKS_CREDIT = {
  name: 'Chicago Park District', url: 'https://www.chicagoparkdistrict.com/parks-facilities', licence: 'Public Domain',
  datasetUrl: 'https://data.cityofchicago.org/d/ejsh-fztr',
} as const;

/** "Chicago Public Library" linked to the branch's own page on its site (the place's website when it is there, else the
 *  publisher's home), and the dataset as "City of Chicago Data Portal". null for any other source_url. */
export function portalPlaceCredit(sourceUrl: string | null | undefined, website: string | null | undefined):
  { name: string; url: string; portalUrl: string } | null {
  if (!sourceUrl) return null;
  const norm = (u: string) => u.replace(/^http:/, 'https:').replace(/\/+$/, '').toLowerCase();
  const d = PORTAL_PLACE_DATASETS.find((x) => norm(x.datasetUrl) === norm(sourceUrl));
  if (!d) return null;
  const wh = hostOf(website);
  const own = wh && (wh === d.siteHost || wh.endsWith(`.${d.siteHost}`)) ? website! : d.homeUrl;
  return { name: d.name, url: own, portalUrl: d.datasetUrl };
}

const CONFIGS: Record<string, any> = { ...TOWN_CONFIGS, chicago_il: chicagoConfig };

function hostOf(url: string | null | undefined): string | null {
  if (!url) return null;
  try {
    return new URL(url).hostname.toLowerCase().replace(/^www\./, '');
  } catch {
    return null;
  }
}

/** The portal source a link belongs to, by host; null for any other link. */
export function portalSourceForUrl(url: string | null | undefined): PortalSource | null {
  const host = hostOf(url);
  if (!host) return null;
  return PORTAL_SOURCES.find((p) => host === p.host || host.endsWith(`.${p.host}`)) ?? null;
}

/** "Chicago Park District", linked to the event's own page there. null when the link is not a portal source's. */
export function portalCredit(url: string | null | undefined): { name: string; url: string } | null {
  const p = portalSourceForUrl(url);
  return p && url ? { name: p.name, url } : null;
}

/** The portal event sources that RUN in this config: events block enabled and not paused, the sub-source not paused
 *  (the runner's and EventsParser's rule, as lib/about-sources.ts). */
export function runningPortalSources(config: any): PortalSource[] {
  const block = config?.data_sources?.events;
  if (!block || block.enabled !== true || block.paused) return [];
  const kinds = new Set<string>((block.sources ?? []).filter((s: any) => s && !s.paused).map((s: any) => s.kind));
  return PORTAL_SOURCES.filter((p) => kinds.has(p.kind));
}

/** The events.source names (config source `name`) of the portal sources that run in a town, with their kind: what
 *  lib/portal-events.ts lists. Same running rule as runningPortalSources. */
export function runningPortalSourceNames(townId: string, configs: Record<string, any> = CONFIGS): { name: string; kind: string }[] {
  const block = configs[townId]?.data_sources?.events;
  if (!block || block.enabled !== true || block.paused) return [];
  const kinds = new Set(PORTAL_SOURCES.map((p) => p.kind));
  return (block.sources ?? []).filter((s: any) => s && !s.paused && kinds.has(s.kind)).map((s: any) => ({ name: s.name, kind: s.kind }));
}

/** The footer note for a town: the disclaimer and who the portal listings come from, or null when no portal source runs there. */
export function portalFooterFor(townId: string, configs: Record<string, any> = CONFIGS):
  { disclaimer: string; sources: PortalSource[] } | null {
  const sources = runningPortalSources(configs[townId]);
  return sources.length > 0 ? { disclaimer: CITY_DATA_PORTAL_DISCLAIMER, sources } : null;
}
