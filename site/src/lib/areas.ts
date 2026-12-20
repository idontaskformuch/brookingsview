/** Area hubs /area/<slug>/ (multi-authority A7a, owner 13 Dec 2026; spec .claude/specs/multi-authority-a7-proposal.md with the owner's
 *  decisions at the bottom). Pure rules, no database: which area a place or a meeting belongs to, whether a hub may be indexed, and the
 *  hub's template strings. The page (pages/area/[slug].astro) and the index (pages/[area].astro) load data through lib/areas-data.ts.
 *
 *  Layout code: no town or country branches here (lib/ui/standard-layout.test.ts); every difference is SiteConfig.areas. */
import type { AreaRecord, AreasConfig } from './site-config';
import { DAY_MS } from './units';
import { nameWithAliases, titleWithAliases, type AreaAlias } from './chicago-areas';
import { areaAt } from './client/area-lookup-us';
import { inTownVerdict, normalizePostcode, postcodeAuthority, type PlaceLike, type PostcodeAuthority, type TownGeo } from './place-locality';

/** Decision 4 (owner 13 Dec, changed from 60): a verified hub drops to noindex after this many days without a held meeting
 *  (UK councils have summer recesses; no flapping in and out of the index). */
export const AREA_STALE_DAYS = 120;
/** Thin-page rule for a hub: at least this many of its content blocks (meetings, events, facilities) have rows. */
export const AREA_HUB_MIN_BLOCKS = 2;
/** Rows per block before "See all" (principle 10). */
export const AREA_BLOCK_MAX = 7;
/** How far ahead an area hub's events block looks (owner 19 Dec 2026): the next AREA_BLOCK_MAX listings within 30 days. */
export const AREA_EVENTS_HORIZON_DAYS = 30;

/** One row of an area hub's "Places in <area>" block: a facility links to its /facilities/ page; an area-only place (a Chicago Park
 *  District park, owner 19 Dec 2026) has no page, so no link, and its amenity line ("Playground · Outdoor pool") from places.services. */
export interface AreaPlaceRow { key: string; name: string; href: string | null; kind: string; detail: string | null }

/** Is an area-only place listed on this area's page? Its stored area list when it has one (a park in every area holding >= 10 % of
 *  it, owner 19 Dec 2026), else the area its point lies in (rows written before the list existed). */
export function areaListedIn(place: { areas: string[] | null }, areaSlug: string, areaOfPoint: () => string | null | undefined): boolean {
  if (Array.isArray(place.areas) && place.areas.length > 0) return place.areas.includes(areaSlug);
  return areaOfPoint() === areaSlug;
}

/** Facilities first (they have a page), then the area-only places (largest first, as read), AREA_BLOCK_MAX in all. */
export function areaPlaceRows(
  facilities: { slug: string; name: string; category: string }[],
  parks: { slug: string; name: string; category: string; services: string[] | null }[],
  labels: Record<string, string>,
): AreaPlaceRow[] {
  const rows: AreaPlaceRow[] = [
    ...facilities.map((f) => ({ key: f.slug, name: f.name, href: `/facilities/${f.slug}/`, kind: labels[f.category] ?? f.category, detail: null })),
    // One park per row, and its name often does not say "park" ("McGuane"): the singular, not the /facilities/ group heading "Parks".
    ...parks.map((p) => ({ key: p.slug, name: p.name, href: null, kind: p.category === 'park' ? 'Park' : labels[p.category] ?? p.category,
      detail: p.services && p.services.length > 0 ? p.services.join(' · ') : null })),
  ];
  return rows.slice(0, AREA_BLOCK_MAX);
}

/** The rows an area hub's events block takes from (owner 19 Dec 2026): the /events/ days, then every later row within
 *  AREA_EVENTS_HORIZON_DAYS from any source, soonest first. The hub keeps its own area's first AREA_BLOCK_MAX. */
export function areaEventCandidates<R extends { offset: number }>(windowRows: R[], laterRows: R[]): R[] {
  return [...windowRows, ...laterRows.filter((r) => r.offset < AREA_EVENTS_HORIZON_DAYS)];
}

/** The area a place lies in, or null when nothing places it in one.
 *  UK: the place's postcode -> its council (GSS) in the cache (data/postcodes/authorities.json, postcodes.io) -> the area with that GSS.
 *  A postcode of another council is in no area of this site (Bearsden's postcode on the Glasgow site), even when its address names the
 *  postal town.
 *  A single-area site: a place the in-town rule puts in town on a real signal (its address names the town, a postcode unknown to
 *  postcodes.io) is in the one area, as NULL = town-wide (migration 081). A place with no signal at all is in no area: never guessed.
 *  US community areas (A9 C3, `areas.polygons`): the area whose polygon holds the place's coordinates; none without coordinates. */
export function areaOfPlace(
  place: PlaceLike, areas: AreasConfig, geo: TownGeo, cache?: Record<string, PostcodeAuthority>,
): AreaRecord | null {
  if (areas.polygons) {
    // US community areas (A9 C3): the point decides; no coordinates, or a point outside every area = no area (never guessed).
    if (place.lat == null || place.lon == null) return null;
    const slug = areaAt(place.lat, place.lon, areas.polygons);
    return slug ? areas.list.find((a) => a.slug === slug) ?? null : null;
  }
  const auth = postcodeAuthority(normalizePostcode(place.postal_code) ?? normalizePostcode(place.address), cache);
  if (auth) return areas.list.find((a) => a.gss != null && a.gss === auth.gss) ?? null;
  if (areas.list.length === 1) {
    const v = inTownVerdict(place, geo, cache ? { postcodes: cache } : {});
    return v.inTown && v.reason !== 'none' ? areas.list[0] : null;
  }
  return null;
}

/** A meeting belongs to the area whose authority held it; a NULL authority_id is town-wide, so it belongs to the one area of a
 *  single-area site and to no hub of a multi-area site (it stays on /city-hall/). */
export function meetingInArea(authorityId: string | null | undefined, area: AreaRecord, areas: AreasConfig): boolean {
  if (authorityId == null) return areas.list.length === 1;
  return authorityId === area.authorityId;
}

/** One row of db.getMeetingAuthorityStats(): per meetings.authority_id, the last held meeting date and the newest scrape (both
 *  YYYY-MM-DD in the town's zone). */
export interface AuthorityMeetingStats {
  authorityId: string | null;
  meetings: number;
  /** newest meeting_date on or before today; null when every row is still to come */
  lastHeldYmd: string | null;
  /** newest created_at (when the scraper first stored the row) */
  newestScrapedYmd: string | null;
}

/** The stats of one area: the rows of every authority that belongs to it (meetingInArea), merged. */
export function areaMeetingStats(rows: AuthorityMeetingStats[], area: AreaRecord, areas: AreasConfig): AuthorityMeetingStats {
  const mine = rows.filter((r) => meetingInArea(r.authorityId, area, areas));
  const max = (xs: (string | null)[]) => xs.reduce<string | null>((m, x) => (x != null && (m == null || x > m) ? x : m), null);
  return {
    authorityId: area.authorityId,
    meetings: mine.reduce((n, r) => n + r.meetings, 0),
    lastHeldYmd: max(mine.map((r) => r.lastHeldYmd)),
    newestScrapedYmd: max(mine.map((r) => r.newestScrapedYmd)),
  };
}

const ymdMs = (ymd: string) => Date.UTC(+ymd.slice(0, 4), +ymd.slice(5, 7) - 1, +ymd.slice(8, 10));
export const daysBetween = (fromYmd: string, toYmd: string) => Math.round((ymdMs(toYmd) - ymdMs(fromYmd)) / DAY_MS);
const addDays = (ymd: string, n: number) => new Date(ymdMs(ymd) + n * DAY_MS).toISOString().slice(0, 10);

export type HubIndexReason = 'site-noindex' | 'thin' | 'indexable';
export interface HubIndexDecision {
  indexable: boolean;
  reason: HubIndexReason;
  /** set when a VERIFIED source has gone quiet: the build prints it as ::error:: (source broken, not "quiet"). */
  alert: string | null;
}

/** The ::error:: alert for an owner-verified meetings source (meetingsVerifiedOn) that has gone quiet, else null (decision 4):
 *  no meetings at all, or no meeting held in the last AREA_STALE_DAYS days and -- once past the drop day (last held +
 *  AREA_STALE_DAYS) -- no meeting row SCRAPED after it. A row stored before the drop (a far-future date scraped long ago) never
 *  clears it: only a new scrape does. Stateless: the drop day follows from the data, so every build reaches the same answer. */
function quietSourceAlert(area: AreaRecord, stats: AuthorityMeetingStats, todayYmd: string): string | null {
  if (!area.meetingsVerifiedOn) return null;
  if (stats.meetings === 0) return `[area] ${area.slug}: verified meetings source (${area.authorityId}) has no meetings`;
  const recent = stats.lastHeldYmd == null || daysBetween(stats.lastHeldYmd, todayYmd) <= AREA_STALE_DAYS;
  const rescraped = stats.lastHeldYmd != null && stats.newestScrapedYmd != null
    && stats.newestScrapedYmd > addDays(stats.lastHeldYmd, AREA_STALE_DAYS);
  if (recent || rescraped) return null;
  return `[area] ${area.slug}: verified meetings source (${area.authorityId}) has no meeting since ${stats.lastHeldYmd} (over ${AREA_STALE_DAYS} days); check the scraper`;
}

/** D6 AMENDED (owner 16 Dec 2026, specs/tm-rollout-and-multi-council-plan.md M0 decision 2): a hub is indexable when
 *   - the site's hubs may be indexed at all (areas.indexable; false for a single-area site, decision 1),
 *   - and the page passes the A5 thin-page rule: AREA_HUB_MIN_BLOCKS of its blocks (meetings, events, facilities) have rows.
 *  Verified meetings are NOT required (link-only launch: the hub's events and places carry it). A meetings LINK (meetingsUrl) is not
 *  a block with rows, so it never lifts a thin hub. A verified source gone quiet only sets `alert` (quietSourceAlert); it no longer
 *  takes the hub out of the index. */
export function hubIndexDecision(input: {
  areas: AreasConfig; area: AreaRecord; stats: AuthorityMeetingStats; todayYmd: string; blocksWithRows: number;
}): HubIndexDecision {
  const { areas, area, stats, todayYmd, blocksWithRows } = input;
  if (!areas.indexable) return { indexable: false, reason: 'site-noindex', alert: null };
  const alert = quietSourceAlert(area, stats, todayYmd);
  if (blocksWithRows < AREA_HUB_MIN_BLOCKS) return { indexable: false, reason: 'thin', alert };
  return { indexable: true, reason: 'indexable', alert };
}

/** The per-site invariants of an areas config (M1), [] when it is sound. The build fails on any (lib/areas-data.ts), the tests run
 *  it on every site and on a multi-area test config. inTownAuthorities: SiteConfig.inTown.authorities (one source of truth with the
 *  areas' GSS codes). */
export function areasProblems(areas: AreasConfig, inTownAuthorities: readonly string[] | undefined): string[] {
  const problems: string[] = [];
  const gss = areas.list.map((a) => a.gss).filter((g): g is string => !!g).sort();
  const auth = [...(inTownAuthorities ?? [])].sort();
  if (auth.join(',') !== gss.join(',')) problems.push(`inTown.authorities [${auth.join(', ')}] is not the areas' GSS list [${gss.join(', ')}]`);
  const seen = new Set<string>();
  for (const a of areas.list) {
    if (seen.has(a.slug)) problems.push(`area slug "${a.slug}" is listed twice`);
    seen.add(a.slug);
    if (!/^[a-z0-9-]+$/.test(a.slug)) problems.push(`area slug "${a.slug}" is not URL-safe`);
    // The bin-finder link is a UK council's (gss set). A US community area has none: Chicago's collection lookup is on chicago.gov,
    // which answered 403 in C0 (rule 13), so no link is guessed (C2, 2026-12-17).
    if (a.gss && !a.binFinder) problems.push(`${a.slug}: no binFinder`);
    if (a.meetingsUrl !== undefined && !/^https:\/\/[^\s/]+\.[^\s]+$/.test(a.meetingsUrl)) problems.push(`${a.slug}: meetingsUrl is not https`);
  }
  return problems;
}

/** The council's own meetings page as a plain link (M1; link only, never fetched, D10), or null without meetingsUrl. */
export function hubMeetingsLink(area: AreaRecord): { href: string; text: string } | null {
  return area.meetingsUrl ? { href: area.meetingsUrl, text: `${area.council} meetings, agendas and minutes` } : null;
}

/** The source line in a LINK-ONLY hub's "About this page" (a meetings link, no meeting rows): it names its links, since nothing on
 *  it comes from the council's agendas. null otherwise: the page keeps the A7a sentence ("Meetings come from the council's own
 *  published agendas..."), written in the template so Glasgow's HTML stays byte-identical. */
export function hubLinkOnlySourcesLine(area: AreaRecord, has: { hasMeetings: boolean; binFinder: boolean }): string | null {
  if (has.hasMeetings || !area.meetingsUrl) return null;
  return has.binFinder
    ? "The meetings and bin-day links go to the council's own pages, which we do not copy."
    : "The meetings link goes to the council's own page, which we do not copy.";
}

/** The /area/ index: indexable when at least one hub is (it lists them); never on a site whose hubs are all noindex. */
export function indexPageIndexable(decisions: HubIndexDecision[]): boolean {
  return decisions.some((d) => d.indexable);
}

/** The hub's summary sentence (meta description and the first line of "About this page"; never under the H1: content-first rule,
 *  owner 2026-11-11), built from what the page shows: "Glasgow City is run by Glasgow City Council. Here is what's coming up and where to
 *  check your bin day." Each half only when its block is on the page. */
export function hubLead(area: AreaRecord, has: { comingUp: boolean; binFinder: boolean }): string {
  const parts = [has.comingUp ? "what's coming up" : null, has.binFinder ? 'where to check your bin day' : null].filter(Boolean);
  const first = `${area.name} is run by ${area.council}.`;
  return parts.length ? `${first} Here is ${parts.join(' and ')}.` : first;
}

/** The hub's <title>: the area and what the page actually offers. With C-3 aliases (Chicago, owner 17 Dec 2026) the name carries
 *  the first ALIAS_TITLE_MAX of them, largest overlap first: "West Town (Wicker Park, Ukrainian Village, East Village): events". */
export function hubTitle(area: AreaRecord, has: { meetings: boolean; binFinder: boolean; events: boolean }, aliases?: readonly AreaAlias[]): string {
  const name = titleWithAliases(area.name, aliases);
  const offers = [has.meetings ? 'council meetings' : null, has.binFinder ? 'bin day' : null, has.events ? 'events' : null].filter(Boolean) as string[];
  if (offers.length === 0) return name;
  const list = offers.length === 1 ? offers[0] : `${offers.slice(0, -1).join(', ')} and ${offers[offers.length - 1]}`;
  return `${name}: ${list}`;
}

/** The hub's first line (H1): the area with EVERY C-3 alias, "Near North Side (River North, Streeterville, Old Town, Gold Coast,
 *  Rush & Division)"; the plain name where there are none (every UK hub). */
export function hubHeading(area: AreaRecord, aliases?: readonly AreaAlias[]): string {
  return nameWithAliases(area.name, aliases);
}

/** Areas A-Z for the index and the sibling strip. */
/** /area/'s H1 and title: "Councils in Greater Manchester" (areas.placeName, owner 20 Dec 2026), "Neighborhoods in Chicago", and
 *  "Your council in Glasgow" for a single-area site. */
export function areaIndexH1(areas: AreasConfig, cityName: string): string {
  const place = areas.placeName ?? cityName;
  return areas.list.length === 1 ? `Your council in ${place}` : `${areas.label} in ${place}`;
}

/** The Chicago /area/ index's lead (pages/[area].astro): the count is the configured list's, never typed. "Find your neighborhood by ZIP code or location, or
 *  pick it from Chicago's 77 community areas." */
export function areaIndexLead(areas: AreasConfig, cityName: string): string {
  const unit = areas.lookup === 'us-chicago' ? 'community areas' : areas.label.toLowerCase();
  const how = areas.lookup === 'us-chicago' ? 'by ZIP code or location, or pick it' : areas.lookup === 'uk-postcode' ? 'by postcode, or pick it' : 'and pick it';
  return `Find your ${areas.label === 'Neighborhoods' ? 'neighborhood' : 'area'} ${how} from ${cityName}'s ${areas.list.length} ${unit}.`;
}

export const areasAZ = (areas: AreasConfig): AreaRecord[] => [...areas.list].sort((a, b) => a.name.localeCompare(b.name, 'en'));

