/** The Park District's activity list (tn7v-6rnw) against its register of parks (ejsh-fztr, places verification_method 'cpd_portal'); owner 28 Dec 2026.
 *  The list has Amundsen Park, 6200 W. Bloomingdale Ave., 4 miles east of itself, and ZIP codes of other parts of the city. Pure.
 *
 *  - More than REGISTER_MILES apart: the register's point and the community area it lies in.
 *  - The ZIP code is the source's (owner 28 Dec 2026: the register's are old for Eckhart, Pulaski and Gage Park). The register's is taken only when the
 *    source has none or one more than ZIP_MILES from the park, and only when it is one of the city's. Fixed ones: SiteConfig.parkSports.zips.
 *  - The District's events (chicago_park_events.py) come from the same list: their point is checked too (eventsAtRegister).
 *  - A park is matched by its name, else by its street address, and only to one park. No match (Maggie Daley Park): the row as it came. */
import type { ParkActivity } from './park-sports';
import type { PortalEventRecord } from './portal-events';
import { distanceKm } from './help-geo';

export interface RegisterPark { park: string | null; street: string | null; zip: string | null; lat: number | null; lon: number | null }
export const REGISTER_MILES = 0.5;
/** As MAX_ZIP_MILES in scrapers/chicago_park_sports.py, which has already taken away a ZIP code far from the row's own point. */
export const ZIP_MILES = 4;

/** "Tom (Ping) Memorial Park" and "TOM (PING) MEML." -> "tom ping meml". */
const nameKey = (s: string): string => s.toLowerCase().replace(/\(park no\. \d+\)/, '').replace(/[^a-z0-9]+/g, ' ')
  .replace(/\bmemorial\b/, 'meml').replace(/\bcommunity center\b/, 'comm ctr').replace(/ and /g, ' ').trim().replace(/ park$/, '');
/** "6200 W. Bloomingdale Ave." and "6200 W BLOOMINGDALE AVE" -> "6200 w bloomingdale". */
const streetKey = (s: string): string => s.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()
  .replace(/ (?:street|st|avenue|ave|av|boulevard|blvd|drive|dr|road|rd|place|pl)$/, '');

/** key -> its one park; a key that two parks have is none. */
function index(register: RegisterPark[], key: (p: RegisterPark) => string): Map<string, RegisterPark | null> {
  const out = new Map<string, RegisterPark | null>();
  for (const p of register) { const k = key(p); if (k) out.set(k, out.has(k) ? null : p); }
  return out;
}

type Finder = (facility: string | null | undefined, address: string | null | undefined) => RegisterPark | null;
function finder(register: RegisterPark[]): Finder {
  const names = index(register, (p) => nameKey(p.park ?? '')), streets = index(register, (p) => streetKey(p.street ?? ''));
  return (facility, address) => names.get(nameKey(facility ?? '')) ?? streets.get(streetKey(address ?? '')) ?? null;
}
/** The register's point when the row's is missing or more than REGISTER_MILES from it, else null. */
function otherPoint(p: RegisterPark, lat: number | null, lon: number | null): { lat: number; lon: number } | null {
  if (p.lat == null || p.lon == null) return null;
  const at = { lat: p.lat, lon: p.lon };
  return lat == null || lon == null || distanceKm({ lat, lon }, at) / 1.609 > REGISTER_MILES ? at : null;
}

/** `zipPoints`: a point for each ZIP code of the city. `fixedZips`: park as the source writes it -> its ZIP code, before every rule. */
export function withRegister(rows: ParkActivity[], register: RegisterPark[], areaSlugAt: (lat: number, lon: number) => string | null, zipPoints: Record<string, number[]>, fixedZips: Record<string, string> = {}): ParkActivity[] {
  const find = finder(register);
  const far = (zip: string, p: RegisterPark) => {
    const at = Object.hasOwn(zipPoints, zip) ? zipPoints[zip] : null;
    return !at || (p.lat != null && p.lon != null && distanceKm({ lat: at[0], lon: at[1] }, { lat: p.lat, lon: p.lon }) / 1.609 > ZIP_MILES);
  };
  return rows.map((r) => {
    const fixed = r.location_facility && Object.hasOwn(fixedZips, r.location_facility) ? fixedZips[r.location_facility] : null;
    const p = find(r.location_facility, r.address);
    if (!p) return fixed ? { ...r, zip: fixed } : r;
    const out = { ...r };
    if (fixed) out.zip = fixed;
    else if (p.zip && Object.hasOwn(zipPoints, p.zip) && (!r.zip || far(r.zip, p))) out.zip = p.zip;
    const at = otherPoint(p, r.latitude ? Number(r.latitude) : null, r.longitude ? Number(r.longitude) : null);
    if (at) Object.assign(out, { latitude: String(at.lat), longitude: String(at.lon), area: areaSlugAt(at.lat, at.lon) ?? undefined });
    return out;
  });
}

/** The Park District's event records with the register's point where theirs is wrong; records of other sources, and those without a point, as they came. */
export function eventsAtRegister(records: PortalEventRecord[], register: RegisterPark[], source: string): PortalEventRecord[] {
  const find = finder(register);
  return records.map((r) => {
    const raw = r.raw_data;
    if (r.source !== source || typeof raw?.lat !== 'number' || typeof raw.lon !== 'number') return r;
    const p = find(r.venue, String(raw.address ?? '').split(',')[0]);
    const at = p && otherPoint(p, raw.lat, raw.lon);
    return at ? { ...r, raw_data: { ...raw, ...at } } : r;
  });
}
