/** Section registry + nav config resolver for the shared section navigation
 *  (components/SectionNav.astro). Spec: .claude/spec-section-nav.md.
 *
 *  The registry is the ONE place that says which sections exist, their route,
 *  label and per-town gating (moved here from BaseLayout.astro's old `nav`
 *  array; the footer still reads the same list, so footer links are unchanged).
 *  A town's `nav: { tabs, groups }` (site-config.ts) only orders and groups
 *  section ids; resolveNav() throws -- failing the build -- when that config
 *  disagrees with the registry. */
import { TREE_PATH, treeLinkShown } from './tree-recycling';
import type { SiteConfig } from './site-config';
import { ELECTION_BY_TOWN } from '../config/election';
import { townHasHolidayData, townHasHolidayPages } from '../config/holiday-pages/registry';
import { newYearFrontDay } from './new-year';
import { townHasSchoolCalendar } from './school-calendar';
import { schoolPageHref } from './school-holidays';
import { isVoteOver, todayIn } from './election';
import { isSectionBuilt } from './sections';
import { hasTownPage, type TownPageId } from './town-pages';

export type NavGate = Pick<SiteConfig, 'townId' | 'cityEvenings' | 'townPages' | 'hasWhatsOn' | 'hasClosureWatch' | 'hasNewInTown' | 'hasWorkplaceWatch' | 'disabledSections' | 'quietSections' | 'navLabels' | 'eveningLayer' | 'safetyNotices' | 'trafficSource' | 'help' | 'areas' | 'warmingCenters' | 'winterParking'>
  & Partial<Pick<SiteConfig, 'timezone' | 'homeGames'>> & {
    /** YYYY-MM-DD; tests pin it, the build uses the town's today. */ today?: string;
    /** /gigs/ is built in this build (lib/gigs.ts: GIGS_TOWNS and at least GIGS_MIN gigs); BaseLayout passes it from lib/evening-load.ts. */
    gigsBuilt?: boolean;
    /** A big city's /open-late/ is built in this build (lib/city-open-late-load.ts). The other towns reach theirs from /today/. */
    openLateBuilt?: boolean;
    /** /live-music/ is built in this build (lib/live-music.ts). */
    liveMusicBuilt?: boolean;
  };

/** Sections whose page exists only when the build's data says so (/gigs/, owner 4 dec 2026: no page and no link under the threshold). A
 *  town lists them in its nav config; resolveNav() drops them silently while they are off instead of failing the build. */
const DATA_GATED = new Set(['gigs', 'newyear', 'warming', 'openlate', 'livemusic', 'trees']);

/** Election 2026 (/vote) is in the nav until Election Day is over in the town (owner B4, 2026-11-11). */
/** Area hubs (A7a): in the nav only on a site with 2+ areas; a single-area site's one hub has no nav entry. */
export const areasInNav = (c: Pick<NavGate, 'areas'>): boolean => (c.areas?.list.length ?? 0) > 1;

export function voteInNav(c: NavGate): boolean {
  const election = ELECTION_BY_TOWN[c.townId];
  return !!election?.enabled && !isVoteOver(c.today ?? todayIn(c.timezone ?? 'UTC'), election.election_date);
}

export interface NavSection {
  id: string;
  /** Route; a function when the route differs per town (Play). */
  href: string | ((c: NavGate) => string);
  label: string;
  /** Footer keeps the label it always had where it differs from the nav label. */
  footerLabel?: string;
  /** Label from the town's config, where the section names itself per site (areas: SiteConfig.areas.label, "Councils"; M1).
   *  navLabels still wins. */
  labelOf?: (c: NavGate) => string | undefined;
  enabled: (c: NavGate) => boolean;
}

/** A section is on when its own gate passes and the town has not switched it off (SiteConfig.disabledSections). A section with
 *  a page of its own gates on lib/sections.ts's isSectionBuilt, the rule its page uses. */
const isOn = (s: NavSection, c: NavGate) => s.enabled(c) && !c.disabledSections?.includes(s.id) && !c.quietSections?.includes(s.id);

const townPage = (id: TownPageId) => (c: NavGate) => hasTownPage(c, id);

/** Order = the order the old nav array (and so the footer) listed them. */
export const SECTIONS: NavSection[] = [
  { id: 'today', href: '/today/', label: 'Today', enabled: () => true },
  { id: 'thisweek', href: '/this-week/', label: 'This week', enabled: () => true },
  { id: 'events', href: '/events/', label: 'Events', enabled: () => true },
  // Evening layer: towns with mode 'threshold' only (Brookings is 'never'; its /tonight/ page still builds, noindex, unlinked from the nav).
  { id: 'tonight', href: '/tonight/', label: 'Tonight', enabled: (c) => c.eveningLayer?.mode === 'threshold' || !!c.cityEvenings },
  // Only where the big-city pages are on (siteConfig.cityEvenings); the other towns reach it from /tonight/.
  { id: 'weekend', href: '/this-weekend/', label: 'This weekend', enabled: (c) => !!c.cityEvenings },
  // Chicago (owner 26 Dec 2026): both in the All menu and the footer.
  { id: 'livemusic', href: '/live-music/', label: 'Live music', enabled: (c) => !!c.liveMusicBuilt },
  { id: 'openlate', href: '/open-late/', label: 'Open late', enabled: (c) => !!c.openLateBuilt },
  // A big city's New Year page, Dec 20 to Jan 1 (owner 24 Dec 2026); the page itself is permanent.
  { id: 'newyear', href: '/new-year/', label: 'New Year', enabled: (c) => !!c.cityEvenings && newYearFrontDay(c.today ?? todayIn(c.timezone ?? 'UTC')) !== null },
  { id: 'gigs', href: '/gigs/', label: 'Gigs', enabled: (c) => !!c.gigsBuilt },
  { id: 'whatson', href: '/whats-on/', label: "What's On", enabled: (c) => !!c.hasWhatsOn },
  { id: 'gameday', href: '/game-day/', label: 'Game day', enabled: townPage('game-day') },
  { id: 'university', href: '/university/', label: 'University', enabled: townPage('university') },
  { id: 'jacks', href: '/jackrabbits/', label: 'Jackrabbits', enabled: (c) => isSectionBuilt('jackrabbits', c) },
  { id: 'play', href: (c) => (hasTownPage(c, 'burro-bonanza') ? '/burro-bonanza/' : '/play/'), label: 'Play', enabled: (c) => hasTownPage(c, 'play') || hasTownPage(c, 'burro-bonanza') },
  { id: 'cityhall', href: '/city-hall/', label: 'City Hall', footerLabel: 'City hall', enabled: () => true },
  { id: 'closures', href: '/closures/', label: 'Closure Watch', enabled: (c) => !!c.hasClosureWatch },
  { id: 'newintown', href: '/new-in-town/', label: 'New in Town', enabled: (c) => !!c.hasNewInTown },
  // /help/ (spec help-resources Phase 3): the All sheet only, never a tab; same flag as the page (siteConfig.help.enabled).
  { id: 'help', href: '/help/', label: 'Food & help', enabled: (c) => !!c.help?.enabled },
  { id: 'facilities', href: '/facilities/', label: 'Facilities', enabled: (c) => isSectionBuilt('facilities', c) },
  // Chicago (owner 25 Dec 2026): in the All sheet once the owner has read and approved the page. Stands here so the footer has it right after Facilities (owner 26 Dec 2026).
  { id: 'warming', href: '/warming-centers/', label: 'Warming centers', enabled: (c) => !!c.warmingCenters?.indexApproved },
  // Chicago (owner 26 Dec 2026): the All menu and the footer, right after Warming centers, through the last drop-off day; the page stays.
  { id: 'trees', href: TREE_PATH, label: 'Christmas tree recycling', enabled: (c) => treeLinkShown(c.townId, c.today ?? todayIn(c.timezone ?? 'UTC')) },
  { id: 'winterparking', href: '/winter-parking-ban/', label: 'Winter parking ban', enabled: (c) => !!c.winterParking },
  // Area hubs (A7a, owner 13 Dec 2026): the All sheet only, never a tab, and only on a site with 2+ areas.
  { id: 'areas', href: '/area/', label: 'Areas', labelOf: (c) => c.areas?.label, enabled: areasInNav },
  { id: 'farm', href: '/farm-report/', label: 'Farm Report', footerLabel: 'Farm report', enabled: townPage('farm-report') },
  { id: 'month', href: '/month/', label: 'Month in review', enabled: townPage('month') },
  { id: 'sports', href: '/sports/', label: 'Sports', enabled: (c) => isSectionBuilt('sports', c) },
  { id: 'workplace', href: '/workplace-watch/', label: 'Worker Pulse', enabled: (c) => !!c.hasWorkplaceWatch },
  { id: 'traffic', href: '/traffic/', label: 'Traffic', enabled: (c) => isSectionBuilt('traffic', c) }, // no source, no page (owner 2026-11-07)
  { id: 'weather', href: '/weather/', label: 'Weather', enabled: (c) => isSectionBuilt('weather', c) },
  // Wildfires near the town and the air-quality index (Moreno Valley, Broomfield; public-safety plan, owner 2026-10-29).
  { id: 'safety', href: '/safety/', label: 'Fire & air', enabled: (c) => !!c.safetyNotices },
  // Election 2026 (/vote): temporary, see voteInNav. Once it is off, resolveNav() fails the build while 'vote' is
  // still in a town's nav groups -- deliberate, so it can't be forgotten. For the next election: add 'vote' back to
  // the groups in site-config.ts when the new election block goes in.
  // Holiday pages (/thanksgiving/, /veterans-day/, ...): one entry in the All sheet, never a tab (owner 2026-11-04).
  // On only for a town with at least one holiday page (a confirmed row from an official source).
  { id: 'holidays', href: '/holidays/', label: 'Holidays', enabled: (c) => townHasHolidayPages(c.townId) || (!!c.cityEvenings && townHasHolidayData(c.townId)) },
  // /school-calendar/ (owner 2026-12-05 p2b): on for a town with a school-calendar snapshot (config/school-calendar/<town>.json), or a US district in config/school-holidays/ whose dates the owner approved (Chicago).
  { id: 'schoolcal', href: '/school-calendar/', label: 'School calendar', enabled: (c) => townHasSchoolCalendar(c.townId) || schoolPageHref(c.townId) === '/school-calendar/' },
  // /school-holidays/ (owner 2026-12-08, Glasgow): on once config/school-holidays/<town>.json has dates.
  { id: 'schoolholidays', href: '/school-holidays/', label: 'School holidays', enabled: (c) => schoolPageHref(c.townId) === '/school-holidays/' },
  { id: 'vote', href: '/vote/', label: 'Election 2026', footerLabel: 'How to vote', enabled: voteInNav },
];

export interface NavConfig {
  /** The swipe row, priority order, ~7. */
  tabs: string[];
  /** The All sheet: group title -> section ids. Must contain EVERY enabled section. */
  groups: Record<string, string[]>;
  /** Desktop row priority after the tabs (Fas 2, owner 2026-11-19): every active section in one row, the ones that do not fit go under All.
   *  Omitted: the groups' order. Ids not listed come after the listed ones, in group order. */
  desktop?: string[];
}

export interface ResolvedSection { id: string; href: string; label: string }
export interface ResolvedNav {
  tabs: ResolvedSection[];
  /** Desktop row: the tabs first, then every other active section in priority order (`NavConfig.desktop`, else group order). */
  desktop: ResolvedSection[];
  groups: { title: string; items: ResolvedSection[] }[];
}

const hrefOf = (s: NavSection, c: NavGate) => (typeof s.href === 'function' ? s.href(c) : s.href);

/** Enabled sections of a town in registry order, as the footer/legacy nav list them. */
export function enabledSections(c: NavGate): ResolvedSection[] {
  return SECTIONS.filter((s) => isOn(s, c)).map((s) => ({ id: s.id, href: hrefOf(s, c), label: c.navLabels?.[s.id] ?? s.labelOf?.(c) ?? s.footerLabel ?? s.label }));
}

/** Validate a town's nav config against the registry and the town's gating; throws on any problem. */
export function resolveNav(navConfig: NavConfig, c: NavGate): ResolvedNav {
  const byId = new Map(SECTIONS.map((s) => [s.id, s]));
  // A data-gated section that is off in this build is left out of the config before it is checked (DATA_GATED).
  const off = (id: string) => DATA_GATED.has(id) && !isOn(byId.get(id)!, c);
  const cfg: NavConfig = {
    tabs: navConfig.tabs.filter((id) => !off(id)),
    groups: Object.fromEntries(Object.entries(navConfig.groups).map(([t, ids]) => [t, ids.filter((id) => !off(id))])),
    ...(navConfig.desktop ? { desktop: navConfig.desktop.filter((id) => !off(id)) } : {}),
  };
  const problems: string[] = [];
  const known = (id: string, where: string): NavSection | null => {
    const s = byId.get(id);
    if (!s) { problems.push(`${where}: unknown section id "${id}"`); return null; }
    if (!isOn(s, c)) { problems.push(`${where}: "${id}" is disabled for ${c.townId}`); return null; }
    return s;
  };
  const dup = (ids: string[], where: string) => {
    const seen = new Set<string>();
    for (const id of ids) { if (seen.has(id)) problems.push(`${where}: "${id}" is listed twice`); seen.add(id); }
  };

  dup(cfg.tabs, 'tabs');
  const allGrouped = Object.values(cfg.groups).flat();
  dup(allGrouped, 'groups');
  const grouped = new Set(allGrouped);
  for (const id of cfg.tabs) {
    known(id, 'tabs');
    if (!grouped.has(id)) problems.push(`tabs: "${id}" is missing from groups`);
  }
  for (const [title, ids] of Object.entries(cfg.groups)) for (const id of ids) known(id, `groups.${title}`);
  if (cfg.desktop) { dup(cfg.desktop, 'desktop'); for (const id of cfg.desktop) known(id, 'desktop'); }
  for (const s of SECTIONS) {
    if (isOn(s, c) && !grouped.has(s.id)) problems.push(`groups: enabled section "${s.id}" (${hrefOf(s, c)}) is not in any group`);
  }
  if (problems.length) {
    throw new Error(`Invalid nav config for ${c.townId}:\n  ` + problems.join('\n  '));
  }

  const resolve = (id: string): ResolvedSection => {
    const s = byId.get(id)!;
    return { id, href: hrefOf(s, c), label: c.navLabels?.[id] ?? s.labelOf?.(c) ?? s.label };
  };
  const desktopIds = [...new Set([...cfg.tabs, ...(cfg.desktop ?? []), ...allGrouped])];
  return {
    tabs: cfg.tabs.map(resolve),
    desktop: desktopIds.map(resolve),
    groups: Object.entries(cfg.groups)
      .map(([title, ids]) => ({ title, items: ids.map(resolve) }))
      .filter((g) => g.items.length > 0),
  };
}
