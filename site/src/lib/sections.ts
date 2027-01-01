/** Whether a section's page is built in a town: the one rule the section pages gate on (a town where it is not built gets a
 *  redirect stub) and every link to the section asks first -- menu (lib/nav-sections.ts), cluster links (config/clusters.ts),
 *  footer, related cards, quick links (F18, owner 2026-11-13: Glasgow's footer linked /advertising/ and /jobs/, both redirect
 *  stubs).
 *
 *  Built = the section's own town gate passes AND the town has not switched it off in SiteConfig.disabledSections. Types
 *  only from site-config.ts, so the nav and cluster registries can import this without a cycle. */
import type { SiteConfig } from './site-config';
import { isSportsHub } from './sports-hub';
import { townSportsBlock } from './town-sports-config';
import { hasTownPage } from './town-pages';

export type SectionGate = Pick<SiteConfig, 'townId' | 'disabledSections' | 'trafficSource' | 'townPages'> & Partial<Pick<SiteConfig, 'transitAlerts' | 'homeGames' | 'openSessions'>>;

/** Each section's own town gate, before disabledSections. */
const GATES = {
  advertising: () => true,
  weather: () => true,
  facilities: () => true,
  // [traffic].astro builds no path without a source (owner 2026-11-07).
  // Or transit alerts for a town without a road source (Chicago: pages/[transit].astro builds /traffic/ instead).
  traffic: (c: SectionGate) => !!c.trafficSource || !!c.transitAlerts,
  // Each town's own local-life hub (SiteConfig.townPages, the same gate as its page).
  jackrabbits: (c: SectionGate) => hasTownPage(c, 'jackrabbits'),
  // A town whose sports config is a hub (lib/sports-hub.ts: enabled, register, teams with a group;
  // sports-deep S6, owner 2026-12-04). Glasgow's hub stays off until sports.enabled is true.
  sports: (c: SectionGate) => isSportsHub(townSportsBlock(c.townId))
    || !!c.openSessions // the leisure centres' sessions (Greater Manchester, owner 1 Jan 2027)
    || (c.homeGames?.teams.length ?? 0) > 0, // home games from the Ticketmaster listings (Chicago, owner 23 Dec 2026; Moreno Valley, 27 Dec)
} satisfies Record<string, (c: SectionGate) => boolean>;

export type SectionId = keyof typeof GATES;

export function isSectionBuilt(id: SectionId, c: SectionGate): boolean {
  return GATES[id](c) && !c.disabledSections?.includes(id);
}

const SECTION_BY_PATH = new Map(Object.keys(GATES).map((id) => [`/${id}/`, id as SectionId]));

/** False for a link to a section page the town does not build; true for every other link. For lists of links assembled
 *  from many branches (related cards), so a new branch cannot bring a dead section link back. */
/** Retired sections: no town builds them; the Worker answers 410 (GONE_SECTIONS / GONE_PREFIXES_ALL in server/_shared.ts).
 *  /jobs/: Adzuna off in every town (owner 4 dec (1), point 3). */
const GONE_SECTION_PATHS = new Set(['/recipes/', '/reviews/', '/columns/', '/editorials/', '/home-sales/', '/vail-resorts/', '/jobs/']);

export function linksToBuiltSection(href: string, c: SectionGate): boolean {
  if (GONE_SECTION_PATHS.has(href)) return false;
  const id = SECTION_BY_PATH.get(href);
  return id === undefined || isSectionBuilt(id, c);
}

/** The town's sports page (Jackrabbits in Brookings, Sports in Moreno Valley), or null where neither is built. */
export function sportsHref(c: SectionGate): string | null {
  return isSectionBuilt('jackrabbits', c) ? '/jackrabbits/' : isSectionBuilt('sports', c) ? '/sports/' : null;
}
