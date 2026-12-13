/** Area hubs /area/<slug>/ (multi-authority A7a, owner 13 Dec 2026; spec .claude/specs/multi-authority-a7-proposal.md with the owner's
 *  decisions at the bottom). Pure rules, no database: which area a place or a meeting belongs to, whether a hub may be indexed, and the
 *  hub's template strings. The page (pages/area/[slug].astro) and the index (pages/area/index.astro) load data through lib/areas-data.ts.
 *
 *  Layout code: no town or country branches here (lib/ui/standard-layout.test.ts); every difference is SiteConfig.areas. */
import type { AreaRecord, AreasConfig } from './site-config';
import { DAY_MS } from './units';
import { inTownVerdict, normalizePostcode, postcodeAuthority, type PlaceLike, type PostcodeAuthority, type TownGeo } from './place-locality';

/** Decision 4 (owner 13 Dec, changed from 60): a verified hub drops to noindex after this many days without a held meeting
 *  (UK councils have summer recesses; no flapping in and out of the index). */
export const AREA_STALE_DAYS = 120;
/** Thin-page rule for a hub: at least this many of its content blocks (meetings, events, facilities) have rows. */
export const AREA_HUB_MIN_BLOCKS = 2;
/** Rows per block before "See all" (principle 10). */
export const AREA_BLOCK_MAX = 7;

/** The area a place lies in, or null when nothing places it in one.
 *  UK: the place's postcode -> its council (GSS) in the cache (data/postcodes/authorities.json, postcodes.io) -> the area with that GSS.
 *  A postcode of another council is in no area of this site (Bearsden's postcode on the Glasgow site), even when its address names the
 *  postal town.
 *  A single-area site: a place the in-town rule puts in town on a real signal (its address names the town, a postcode unknown to
 *  postcodes.io) is in the one area, as NULL = town-wide (migration 081). A place with no signal at all is in no area: never guessed.
 *  US community areas (point in polygon) come with A7c. */
export function areaOfPlace(
  place: PlaceLike, areas: AreasConfig, geo: TownGeo, cache?: Record<string, PostcodeAuthority>,
): AreaRecord | null {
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

export type HubIndexReason = 'site-noindex' | 'unverified' | 'no-meetings' | 'stale' | 'thin' | 'indexable';
export interface HubIndexDecision {
  indexable: boolean;
  reason: HubIndexReason;
  /** set when a VERIFIED source has gone quiet: the build prints it as ::error:: (source broken, not "quiet"). */
  alert: string | null;
}

/** D6 + D3 + decision 4 (owner 13 Dec). A hub is indexable only when
 *   - the site's hubs may be indexed at all (areas.indexable; false for a single-area site, decision 1),
 *   - the owner has verified the authority's meetings source (meetingsVerifiedOn),
 *   - the source is alive: a meeting held in the last AREA_STALE_DAYS days, OR -- once it has dropped -- a meeting row SCRAPED after
 *     the drop day (last held + AREA_STALE_DAYS). A row stored before the drop (a far-future date scraped long ago) never brings it
 *     back: only a new scrape does. Stateless: the drop day follows from the data, so every build reaches the same answer.
 *   - and the page is not thin (AREA_HUB_MIN_BLOCKS blocks with rows).
 *  A verified source that is not alive sets `alert`. */
export function hubIndexDecision(input: {
  areas: AreasConfig; area: AreaRecord; stats: AuthorityMeetingStats; todayYmd: string; blocksWithRows: number;
}): HubIndexDecision {
  const { areas, area, stats, todayYmd, blocksWithRows } = input;
  if (!areas.indexable) return { indexable: false, reason: 'site-noindex', alert: null };
  if (!area.meetingsVerifiedOn) return { indexable: false, reason: 'unverified', alert: null };
  if (stats.meetings === 0) {
    return { indexable: false, reason: 'no-meetings', alert: `[area] ${area.slug}: verified meetings source (${area.authorityId}) has no meetings; hub is noindex` };
  }
  const recent = stats.lastHeldYmd == null || daysBetween(stats.lastHeldYmd, todayYmd) <= AREA_STALE_DAYS;
  const rescraped = stats.lastHeldYmd != null && stats.newestScrapedYmd != null
    && stats.newestScrapedYmd > addDays(stats.lastHeldYmd, AREA_STALE_DAYS);
  if (!recent && !rescraped) {
    return {
      indexable: false, reason: 'stale',
      alert: `[area] ${area.slug}: verified meetings source (${area.authorityId}) has no meeting since ${stats.lastHeldYmd} (over ${AREA_STALE_DAYS} days); hub is noindex until a new meeting is scraped`,
    };
  }
  if (blocksWithRows < AREA_HUB_MIN_BLOCKS) return { indexable: false, reason: 'thin', alert: null };
  return { indexable: true, reason: 'indexable', alert: null };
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

/** The hub's <title>: the area and what the page actually offers. */
export function hubTitle(area: AreaRecord, has: { meetings: boolean; binFinder: boolean; events: boolean }): string {
  const offers = [has.meetings ? 'council meetings' : null, has.binFinder ? 'bin day' : null, has.events ? 'events' : null].filter(Boolean) as string[];
  if (offers.length === 0) return area.name;
  const list = offers.length === 1 ? offers[0] : `${offers.slice(0, -1).join(', ')} and ${offers[offers.length - 1]}`;
  return `${area.name}: ${list}`;
}

/** Areas A-Z for the index and the sibling strip. */
export const areasAZ = (areas: AreasConfig): AreaRecord[] => [...areas.list].sort((a, b) => a.name.localeCompare(b.name, 'en'));

