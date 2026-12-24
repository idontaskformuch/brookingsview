/** City Data Portal event records as listings (owner 19 Dec 2026, fourth message; .claude/specs/chicago-a9-plan.md).
 *
 * Resident question: what is on at my park or library branch, and where do I sign up?
 *
 * Park District (tn7v-6rnw) and Chicago Public Library (vsdy-d8k7) records are stored in `events` by their portal readers. They are
 * never published as stories and get no /s/ page: each occurrence becomes a story-shaped feed item (generated_by PORTAL_GENERATED_BY)
 * that only the list pages read (/events/, /today, /this-week, the area hubs). Its link is the publisher's own event page
 * (source_url, lib/ai-text.ts ownPageHref returns null for these), its credit is lib/data-portal.ts portalCredit of that link,
 * as a Ticketmaster card links its ticket page. No model call, no text but the record's own fields.
 *
 *  - one item per occurrence (raw_data.occurrences [start, end, url], else the row's own start/end/url); the /events/ series
 *    grouping (lib/event-entries.ts) puts a repeating program back into one row, as it does for every town's per-date stories.
 *  - area: the record's own map point (raw_data.lat/lon), read by the area hub through areaOfPlace, as Ticketmaster; no point or
 *    raw_data.citywide = no area (the city-wide list only).
 *  - price: none. The Park District's `fee` column has no empty value (0 nulls in 8,502 rows, portal metadata 18 Dec), so 0 cannot
 *    be told from "not entered" and is never shown as "Free" (owner's rule (b)). CPL records have no fee field.
 *  - a CPL occurrence on a day its branch is closed (place_hours_exceptions written from the CPL "Library Closures" records) is
 *    dropped. The branch is the place whose name is the venue ("Albany Park" -> "Albany Park Branch, Chicago Public Library") or
 *    whose point is within BRANCH_RADIUS_M of the record's; an off-site venue ("Map Room") matches neither and is kept.
 *  - title: a trailing " at <place>" that only repeats the venue is dropped ("Cookies, Cocoa, and Crafts at Rutherford Sayre" at
 *    Rutherford Sayre Park -> "Cookies, Cocoa, and Crafts"), since the row prints the venue beside it. */
import type { LibraryEarlyClose } from '../config/library-early-close';
import type { Story } from './db';

export const PORTAL_GENERATED_BY = 'portal';
export const BRANCH_RADIUS_M = 100;
/** How far ahead the lists read (the /events/ page renders every later row behind its fold): the dry run's 30 days. */
export const PORTAL_HORIZON_DAYS = 30;

export const isPortalStory = (s: { generated_by?: string | null }): boolean => s.generated_by === PORTAL_GENERATED_BY;

export interface PortalEventRecord {
  id: number;
  source: string;
  title: string | null;
  starts_at: string | Date | null;
  ends_at: string | Date | null;
  venue: string | null;
  url: string | null;
  raw_data: Record<string, any> | null;
}

/** A CPL branch (places, verification_method cpl_portal) and the town days it is closed all day. */
export interface BranchClosures { name: string; lat: number | null; lon: number | null; dates: Set<string> }

const iso = (v: string | Date | null | undefined): string | null => (v == null ? null : new Date(v).toISOString());
const words = (s: string): string[] =>
  s.toLowerCase().replace(/\bmt\.?(?=\s)/g, 'mount').replace(/\bst\.?(?=\s)/g, 'saint').match(/[\p{L}\p{N}]+/gu) ?? [];

/** Every word of `suffix` is a word of the venue, or the initials of consecutive venue words ("SC" = Sports Center, "NPV" = North
 *  Park Village). */
export function suffixRepeatsVenue(suffix: string, venue: string): boolean {
  const v = words(venue);
  const s = words(suffix);
  if (s.length === 0 || v.length === 0) return false;
  const initials = (w: string) => w.length >= 2 && v.some((_, i) => v.slice(i, i + w.length).map((x) => x[0]).join('') === w);
  return s.every((w) => v.includes(w) || initials(w));
}

/** The title without a trailing " at <place>" that repeats the venue; unchanged otherwise. */
export function titleWithoutVenue(title: string, venue: string | null): string {
  if (!venue) return title;
  // The last " at " is the place ("New Year's Eve At Noon Party at Lincoln" keeps "At Noon").
  const cut = title.trim().toLowerCase().lastIndexOf(' at ');
  if (cut <= 0) return title;
  const head = title.trim().slice(0, cut).trim();
  const tail = title.trim().slice(cut + 4).trim();
  return head && suffixRepeatsVenue(tail, venue) ? head : title;
}

function meters(a: { lat: number; lon: number }, b: { lat: number; lon: number }): number {
  const rad = Math.PI / 180;
  const x = (b.lon - a.lon) * rad * Math.cos(((a.lat + b.lat) / 2) * rad);
  const y = (b.lat - a.lat) * rad;
  return 6_371_000 * Math.hypot(x, y);
}

const branchKey = (name: string): string => name.split(', Chicago Public Library')[0].trim().toLowerCase();

/** The branch a CPL record is held at, or null (an off-site venue). */
export function branchOf(venue: string | null, point: { lat: number; lon: number } | null, branches: BranchClosures[]): BranchClosures | null {
  const v = (venue ?? '').trim().toLowerCase();
  if (v) {
    const byName = branches.find((b) => { const k = branchKey(b.name); return k === v || k.startsWith(`${v} `); });
    if (byName) return byName;
  }
  if (!point) return null;
  let best: BranchClosures | null = null;
  let bestM = Infinity;
  for (const b of branches) {
    if (b.lat == null || b.lon == null) continue;
    const m = meters(point, { lat: b.lat, lon: b.lon });
    if (m < bestM) { bestM = m; best = b; }
  }
  return bestM <= BRANCH_RADIUS_M ? best : null;
}

/** "YYYY-MM-DD" of an instant in the town zone. */
const townDay = (instant: string, tz: string): string =>
  new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(instant));

/** CPL "Audiences" ("Teens (Teens: 13 to 19 years)") -> "Teens"; Park District age_range ("At least 6 but less than 13") ->
 *  "Ages 6-12", ("18 and up") -> "Ages 18+". Anything else is left out. */
export function audienceOf(raw: Record<string, any>): string | null {
  if (Array.isArray(raw.audiences) && raw.audiences.length > 0) {
    const labels = raw.audiences.map((a: unknown) => String(a).split('(')[0].trim()).filter(Boolean);
    return labels.length ? [...new Set(labels)].join(', ') : null;
  }
  const age = typeof raw.age_range === 'string' ? raw.age_range.trim() : '';
  let m = /^At least (\d+) but less than (\d+)$/i.exec(age);
  if (m) return `Ages ${m[1]}–${Number(m[2]) - 1}`;
  m = /^(\d+) and up$/i.exec(age);
  if (m) return `Ages ${m[1]}+`;
  return null;
}

export interface PortalBuildResult { stories: Story[]; closedDropped: number; closedRecords: number }

/** A CPL branch page's own upcoming listings (owner 19 Dec 2026, batch 2 prep): the feed items matched to that branch, soonest
 *  first (portalStories sorts), at most `max`. */
export function branchListings(stories: Story[], branchName: string, max: number): Story[] {
  return stories.filter((s) => (s.meta as Record<string, unknown> | null | undefined)?.cplBranch === branchName).slice(0, max);
}

/** The instant every branch closes on the day of `start` when that is an early-closing day, else null. */
function earlyCloseAt(start: string, early: LibraryEarlyClose | null | undefined, tz: string): number | null {
  if (!early?.days.includes(townDay(start, tz))) return null;
  const at = new Date(start);
  const [h, m] = new Intl.DateTimeFormat('en-GB', { timeZone: tz, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(at).split(':').map(Number);
  return at.getTime() + (early.hour * 60 - h * 60 - m) * 60_000;
}

/** The feed items of the stored portal records: one per occurrence starting at or after `from`. `cplSource` names the CPL source
 *  (events.source) whose occurrences are checked against branch closures. */
export function portalStories(
  records: PortalEventRecord[], branches: BranchClosures[], opts: { tz: string; from: Date; cplSource: string | null; earlyClose?: LibraryEarlyClose | null },
): PortalBuildResult {
  const out: Story[] = [];
  let closedDropped = 0;
  const closedRecords = new Set<number>();
  for (const r of records) {
    const raw = r.raw_data ?? {};
    const venue = (r.venue ?? '').trim() || null;
    const point = typeof raw.lat === 'number' && typeof raw.lon === 'number' && !raw.citywide ? { lat: raw.lat, lon: raw.lon } : null;
    const occ: [string, string | null, string | null][] = Array.isArray(raw.occurrences) && raw.occurrences.length > 0
      ? raw.occurrences.map((o: any[]) => [o[0], o[1] ?? null, o[2] ?? r.url])
      : [[iso(r.starts_at)!, iso(r.ends_at), r.url]];
    const branch = r.source === opts.cplSource ? branchOf(venue, point ?? (typeof raw.lat === 'number' ? { lat: raw.lat, lon: raw.lon } : null), branches) : null;
    const title = titleWithoutVenue((r.title ?? '').trim(), venue);
    const audience = audienceOf(raw);
    occ.forEach(([start, listedEnd, url], i) => {
      if (!start || Date.parse(start) < opts.from.getTime()) return;
      if (branch && branch.dates.has(townDay(start, opts.tz))) { closedDropped++; closedRecords.add(r.id); return; }
      const shut = branch ? earlyCloseAt(start, opts.earlyClose, opts.tz) : null;
      if (shut !== null && Date.parse(start) >= shut) { closedDropped++; closedRecords.add(r.id); return; }
      const end = shut !== null && listedEnd && Date.parse(listedEnd) > shut ? new Date(shut).toISOString() : listedEnd;
      out.push({
        id: -(r.id * 1000 + i), title, slug: `portal-${r.id}-${i}`, body: '', source_type: 'event',
        source_url: url, occurs_at: iso(start), ends_at: iso(end), published_at: iso(start)!,
        generated_by: PORTAL_GENERATED_BY, byline: null, image_path: null, image_alt: null, rating: null, ingredients: null,
        instructions: null, venue_raw: venue, is_recurring_series: false,
        meta: {
          ...(venue ? { venue } : {}), ...(raw.address ? { address: raw.address } : {}), ...(audience ? { audience } : {}),
          ...(point ? { lat: point.lat, lon: point.lon } : {}),
          // The CPL branch the record is held at (branchOf: its name or within BRANCH_RADIUS_M), so the branch page lists it.
          ...(branch ? { cplBranch: branch.name } : {}),
        },
      } as Story);
    });
  }
  out.sort((a, b) => Date.parse(a.occurs_at!) - Date.parse(b.occurs_at!));
  return { stories: out, closedDropped, closedRecords: closedRecords.size };
}
