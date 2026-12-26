/** "Open late" for the evening layer (step 5, spec .claude/specs/weekend-layer.md T2): pubs, bars, nightclubs and restaurants whose
 *  OpenStreetMap `opening_hours` keep them open past 11 pm on a given evening. Read from the weekly snapshot in osm_places
 *  (scripts/refresh_osm_places.py): builds never call Overpass. No snapshot, or one older than 14 days, means no block (freshness rule,
 *  spec Skydd punkt 4). Data © OpenStreetMap contributors, ODbL: the page credits and links it.
 *
 *  Places whose hours we cannot read exactly (lib/osm-hours.ts) are left out. Open-late places are NOT events and never count toward the
 *  indexing threshold. */
import { osmLink } from './osm-links';
import { parseOpeningHoursLoose, lateRange, closingLabel, type WeekHours } from './osm-hours';
import { localMidnightIso } from './local-day';
import { canonicalVenue } from './evening-names';
import { nearestNeighborhood, normVenue, type NeighborhoodData } from './neighborhoods';
import { SNAPSHOT_MAX_AGE_DAYS, CHECK_DATE_MAX_MONTHS, LAST_EDIT_MAX_MONTHS } from './constants';
import { DAY_MS } from './units';
import { siteThresholds } from './thresholds.mjs';
export { SNAPSHOT_MAX_AGE_DAYS, CHECK_DATE_MAX_MONTHS, LAST_EDIT_MAX_MONTHS };

/** Cafe is in the snapshot for the daytime "open now" list on /today (lib/open-tonight.ts); it never joins Open late or Open tonight. */
export type OpenLateKind = 'Pub' | 'Bar' | 'Nightclub' | 'Restaurant' | 'Cafe';

export interface OsmPlace {
  /** `node/123`, `way/456`: links the row back to its OpenStreetMap page. */
  osmId: string;
  name: string;
  kind: OpenLateKind;
  week: WeekHours;
  website: string | null;
  /** From the snapshot's `center` (or `lat`/`lon` on a node); null in snapshots written before the refresh asked for coordinates. */
  lat: number | null;
  lon: number | null;
  /** OSM `check_date` tag (YYYY-MM-DD, the mapper's own "I checked this") and the element's last edit in OSM (`out meta` timestamp); null when the snapshot predates them. */
  checkDate: string | null;
  editedAt: string | null;
  /** The hours string carried a public/school-holiday rule we read around: the weekly pattern counts, the times are never shown. */
  holidayRule: boolean;
  /** "2050 West Division Street" from the addr tags; null when either is missing. */
  address: string | null;
}

export interface OpenLateRow {
  osmId: string;
  name: string;
  kind: OpenLateKind;
  /** "until midnight" on Open late rows; "Open until 23:00" on Open tonight rows, empty when the time is not trusted or hidden. */
  closing: string;
  website: string | null;
  lat?: number | null;
  lon?: number | null;
  /** Neighbourhood from the static area file (lib/neighborhoods.ts), null when the place has none. */
  area?: string | null;
  /** ISO instants the browser sweep hides the row by: opening time and closing time of the late range. */
  start?: string;
  end?: string;
}

export const OPEN_LATE_MAX_ROWS = siteThresholds().openLate.maxRows;
/** A neighbourhood gets its own heading only with at least this many places open late; the rest go under "Elsewhere". */
export const OPEN_LATE_MIN_PER_AREA = siteThresholds().openLate.minPerArea;
export const OPEN_LATE_MAX_PER_AREA = siteThresholds().openLate.maxPerArea;
const KINDS: Record<string, OpenLateKind> = { pub: 'Pub', bar: 'Bar', nightclub: 'Nightclub', restaurant: 'Restaurant', cafe: 'Cafe' };

export interface OverpassElement { type: string; id: number; timestamp?: string; tags?: Record<string, string>; lat?: number; lon?: number; center?: { lat: number; lon: number }; /** the day the weekly read checked its link */ link_checked?: string }

function coordOf(el: OverpassElement): { lat: number | null; lon: number | null } {
  const lat = el.center?.lat ?? el.lat;
  const lon = el.center?.lon ?? el.lon;
  return typeof lat === 'number' && typeof lon === 'number' && Number.isFinite(lat) && Number.isFinite(lon) ? { lat, lon } : { lat: null, lon: null };
}

function safeWebsite(raw: string | undefined): string | null {
  if (!raw) return null;
  try {
    const u = new URL(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`);
    return u.protocol === 'http:' || u.protocol === 'https:' ? u.href : null;
  } catch { return null; }
}

/** One element as a place, its hours aside (`week` empty when they cannot be read exactly); null when it is no named place of our kinds. */
export function placeOf(el: OverpassElement): OsmPlace | null {
  const t = el.tags;
  if (!t?.name || !t.amenity || !KINDS[t.amenity]) return null;
  const hours = parseOpeningHoursLoose(t.opening_hours);
  return { osmId: `${el.type}/${el.id}`, name: t.name, kind: KINDS[t.amenity], week: hours?.week ?? Array.from({ length: 7 }, () => []), website: safeWebsite(osmLink(el)), ...coordOf(el),
    checkDate: /^\d{4}-\d{2}-\d{2}$/.test(t.check_date ?? '') ? (t.check_date ?? null) : null, editedAt: el.timestamp ?? null, holidayRule: hours?.holidayRule ?? false,
    address: t['addr:housenumber'] && t['addr:street'] ? `${t['addr:housenumber']} ${t['addr:street']}` : null };
}

/** Two elements of one name and kind are the same place unless they stand apart: another street address, or more than this many metres. */
const SAME_PLACE_M = 150;
function samePlace(a: OsmPlace, b: OsmPlace): boolean {
  if (a.address && b.address) return a.address === b.address;
  if (a.lat == null || a.lon == null || b.lat == null || b.lon == null) return true;
  return Math.hypot((a.lat - b.lat) * 111_200, (a.lon - b.lon) * 111_200 * Math.cos((a.lat * Math.PI) / 180)) <= SAME_PLACE_M;
}

/** Overpass elements to places we can read. One row per place: OSM often maps the same pub as a node and a building way. Every branch of a chain
 *  is a place of its own (owner 26 Dec 2026; until then only the first of a name was kept). */
export function placesFromOverpass(elements: OverpassElement[]): OsmPlace[] {
  const seen = new Map<string, OsmPlace[]>();
  const out: OsmPlace[] = [];
  for (const el of elements) {
    const place = placeOf(el);
    if (!place || !parseOpeningHoursLoose(el.tags!.opening_hours)) continue;
    const key = `${place.name.toLowerCase()}|${place.kind}`;
    const same = seen.get(key) ?? [];
    if (same.some((p) => samePlace(p, place))) continue;
    seen.set(key, [...same, place]);
    out.push(place);
  }
  return out;
}

/** Weekday of a day number (days since epoch) as 0 = Monday. 1970-01-01 was a Thursday. */
export const weekdayOf = (day: number) => (((day + 3) % 7) + 7) % 7;

export const KIND_RANK: Record<OpenLateKind, number> = { Nightclub: 0, Bar: 1, Pub: 2, Restaurant: 3, Cafe: 4 };

/** Places open past 11 pm on the local calendar `day`, latest closing first (then nightclubs, bars, pubs, restaurants, then name). */
export function openLateRows(places: OsmPlace[], day: number, tz: string, max = OPEN_LATE_MAX_ROWS): OpenLateRow[] {
  const date = new Date(day * 86_400_000);
  const midnight = new Date(localMidnightIso({ y: date.getUTCFullYear(), m: date.getUTCMonth() + 1, d: date.getUTCDate() }, tz)).getTime();
  const rows: Array<OpenLateRow & { endMin: number }> = [];
  for (const p of places) {
    // Open late is the exact-hours, no-cafe list the threshold has always counted: places read around a holiday rule and cafes belong to Open tonight only.
    if (p.kind === 'Cafe' || p.holidayRule) continue;
    const r = lateRange(p.week, weekdayOf(day));
    if (!r) continue;
    rows.push({
      osmId: p.osmId, name: p.name, kind: p.kind, closing: closingLabel(r), website: p.website, lat: p.lat, lon: p.lon,
      start: new Date(midnight + r.start * 60_000).toISOString(), end: new Date(midnight + r.end * 60_000).toISOString(), endMin: r.end,
    });
  }
  rows.sort((a, b) => b.endMin - a.endMin || KIND_RANK[a.kind] - KIND_RANK[b.kind] || a.name.localeCompare(b.name));
  return rows.slice(0, max).map(({ endMin: _e, ...row }) => row);
}

/** Canonical venue spelling (lib/evening-names.ts) and neighbourhood for each row. `areas.places` is keyed by the normalised OSM name. */
export function decorateOpenLate(rows: OpenLateRow[], townId: string, areaData: NeighborhoodData | null | undefined): OpenLateRow[] {
  // `places` knows a name once, so a chain's branches each take the neighbourhood of their own point.
  const branches = (name: string) => rows.filter((r) => normVenue(r.name) === normVenue(name)).length;
  const areaOf = (r: OpenLateRow) => (areaData && r.lat != null && r.lon != null && branches(r.name) > 1
    ? nearestNeighborhood(r.lat, r.lon, areaData.areas) : areaData?.places?.[normVenue(r.name)] ?? null);
  return rows.map((r) => ({ ...r, name: canonicalVenue(r.name, townId) ?? r.name, area: areaOf(r) }));
}

export interface OpenLateGroup { area: string | null; rows: OpenLateRow[] }

/** Open late as shown: neighbourhoods with at least OPEN_LATE_MIN_PER_AREA places keep their OPEN_LATE_MAX_PER_AREA latest-closing ones,
 *  every other place (single-place or unmapped neighbourhoods) goes under "Elsewhere" (area null, last), OPEN_LATE_MAX_ROWS in all,
 *  latest closing first. `rows` must be in that order (openLateRows) and carry their area (decorateOpenLate). */
export function groupOpenLateByArea(rows: OpenLateRow[], maxRows = OPEN_LATE_MAX_ROWS): OpenLateGroup[] {
  const perArea = new Map<string, number>();
  for (const r of rows) if (r.area) perArea.set(r.area, (perArea.get(r.area) ?? 0) + 1);
  const taken = new Map<string, number>();
  const chosen = rows.filter((r) => {
    if (!r.area || (perArea.get(r.area) ?? 0) < OPEN_LATE_MIN_PER_AREA) return true;
    const n = taken.get(r.area) ?? 0;
    taken.set(r.area, n + 1);
    return n < OPEN_LATE_MAX_PER_AREA;
  }).slice(0, maxRows);
  const groups: OpenLateGroup[] = [];
  const elsewhere: OpenLateRow[] = [];
  for (const r of chosen) {
    if (!r.area || (perArea.get(r.area) ?? 0) < OPEN_LATE_MIN_PER_AREA) { elsewhere.push(r); continue; }
    const at = groups.find((g) => g.area === r.area);
    if (at) at.rows.push(r); else groups.push({ area: r.area, rows: [r] });
  }
  return elsewhere.length ? [...groups, { area: null, rows: elsewhere }] : groups;
}


function monthsBefore(now: Date, months: number): number {
  const d = new Date(now);
  d.setUTCMonth(d.getUTCMonth() - months);
  return d.getTime();
}

/** The freshness rule (owner 2026-11-07): the hours are believed only with a check_date <= 12 months old OR an OSM last edit <= 24 months old. A place
 *  that fails it is not listed anywhere (Open tonight, Open late, cafes open now, /open-late/). */
export function hoursFresh(p: Pick<OsmPlace, 'checkDate' | 'editedAt'>, now: Date): boolean {
  const checked = p.checkDate ? Date.parse(p.checkDate) : NaN;
  if (Number.isFinite(checked) && checked >= monthsBefore(now, CHECK_DATE_MAX_MONTHS) && checked <= now.getTime() + DAY_MS) return true;
  const edited = p.editedAt ? Date.parse(p.editedAt) : NaN;
  return Number.isFinite(edited) && edited >= monthsBefore(now, LAST_EDIT_MAX_MONTHS);
}

export interface OsmSnapshot { fetchedAt: string; elements: unknown[] }

/** The stored snapshot as places, or null when there is none or it is older than SNAPSHOT_MAX_AGE_DAYS (then the page has no Open late block). */
/** Places open late per local day number for `days` evenings from `fromDay` (feeds the threshold's Open late group, never its items). */
export function openLateCounts(places: OsmPlace[], fromDay: number, days: number, tz: string): Record<number, number> {
  const out: Record<number, number> = {};
  for (let d = fromDay; d < fromDay + days; d++) out[d] = openLateRows(places, d, tz, Number.MAX_SAFE_INTEGER).length;
  return out;
}

export function placesFromSnapshot(snapshot: OsmSnapshot | null, now: Date): OsmPlace[] | null {
  if (!snapshot) return null;
  const age = now.getTime() - new Date(snapshot.fetchedAt).getTime();
  if (Number.isNaN(age) || age > SNAPSHOT_MAX_AGE_DAYS * 86_400_000) return null;
  return placesFromOverpass(snapshot.elements as OverpassElement[]).filter((p) => hoursFresh(p, now));
}
