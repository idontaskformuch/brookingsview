/** The Park District's activity list (tn7v-6rnw) against its register of parks (ejsh-fztr, places verification_method 'cpd_portal'); owner 28 Dec 2026.
 *  The list has Amundsen Park, 6200 W. Bloomingdale Ave., 4 miles east of itself, and ZIP codes of other parts of the city. Pure.
 *
 *  - More than REGISTER_MILES apart: the register's point and the community area it lies in.
 *  - Another ZIP code, or none: the register's, as long as it is one of the city's (the register has Carver Park in 60627, which is not on the list).
 *  - A park is matched by its name, else by its street address, and only to one park. No match (Maggie Daley Park): the row as it came. */
import type { ParkActivity } from './park-sports';
import { distanceKm } from './help-geo';

export interface RegisterPark { park: string | null; street: string | null; zip: string | null; lat: number | null; lon: number | null }
export const REGISTER_MILES = 0.5;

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

export function withRegister(rows: ParkActivity[], register: RegisterPark[], areaSlugAt: (lat: number, lon: number) => string | null, isCityZip: (zip: string) => boolean): ParkActivity[] {
  const names = index(register, (p) => nameKey(p.park ?? '')), streets = index(register, (p) => streetKey(p.street ?? ''));
  return rows.map((r) => {
    const p = names.get(nameKey(r.location_facility ?? '')) ?? streets.get(streetKey(r.address ?? ''));
    if (!p) return r;
    const out = { ...r };
    if (p.zip && isCityZip(p.zip)) out.zip = p.zip;
    if (p.lat != null && p.lon != null) {
      const far = !r.latitude || !r.longitude || distanceKm({ lat: Number(r.latitude), lon: Number(r.longitude) }, { lat: p.lat, lon: p.lon }) / 1.609 > REGISTER_MILES;
      if (far) Object.assign(out, { latitude: String(p.lat), longitude: String(p.lon), area: areaSlugAt(p.lat, p.lon) ?? undefined });
    }
    return out;
  });
}
