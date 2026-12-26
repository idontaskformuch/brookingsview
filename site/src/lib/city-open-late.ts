/** /open-late/ in a big city (siteConfig.cityOpenLate, Chicago, owner 26 Dec 2026). Resident question: "It is late: which bars and kitchens near me
 *  may still be open, and until when?" Two lists by neighborhood: every place with the city's late-hour license ("4 AM bars"), and the others that
 *  stay open after midnight.
 *
 *  - Licenses: scrapers/chicago_late_hours.py (city Data Portal), matched by hand to OpenStreetMap. A license says how late a place MAY be open, so
 *    it never becomes a closing time here.
 *  - Closing times: OpenStreetMap only, exactly read and fresh (lib/osm-open-late.ts).
 *  - A licensed place whose own hours never pass the usual closing time (Fado) is no 4 AM bar: it goes in the second list, if it is open past midnight.
 *  - A licensed restaurant or cafe without hours is listed only when its own page says it is open past 3 AM (lib/late-hour-reviewed.ts).
 *  - A bar, pub or nightclub whose hours pass what the law allows it (2 AM, Sat 3 AM; with the license 4 AM, Sat 5 AM) is left out: the hours are
 *    wrong (Cheesie's). Restaurants are not covered: they may serve food after the bar closes. */
import { placeOf, SNAPSHOT_MAX_AGE_DAYS, type OpenLateKind, type OsmPlace, type OverpassElement } from './osm-open-late';
import { isFullDay, lateNights, type LateNight } from './open-tonight';
import { LATE_KIND, LATE_ON_OWN_PAGE } from './late-hour-reviewed';
import { normVenue } from './neighborhoods';
import { DAY_MS } from './units';

export interface LateLicense { number: string; name: string; address: string; start: string; end: string; osm?: { id: string; name: string }[]; leave_out?: string | null }
export interface LateLicenseSnapshot { fetchedAt: string; rows: LateLicense[] }
export interface CityLateRow { osmId: string; name: string; kind: OpenLateKind; address: string | null; area: string; website: string | null; nights: LateNight[] }
export interface CityLateGroup { area: string; rows: CityLateRow[] }
export interface CityLate { licensed: CityLateGroup[]; after: CityLateGroup[]; /** left out for impossible hours, for the build log */ hidden: CityLateRow[] }

const SATURDAY = 5, MIDNIGHT = 1440;
const TWO_AM = MIDNIGHT + 120;
/** The latest a bar may close on a night: 2 AM (Sat 3 AM), with the late-hour license 4 AM (Sat 5 AM). */
const legalEnd = (weekday: number, licensed: boolean) => TWO_AM + (weekday === SATURDAY ? 60 : 0) + (licensed ? 120 : 0);

const LONG: Record<string, string> = { N: 'North', S: 'South', E: 'East', W: 'West', ST: 'Street', AVE: 'Avenue', BLVD: 'Boulevard', RD: 'Road', DR: 'Drive', PKWY: 'Parkway', CT: 'Court' };
/** The license's address as OpenStreetMap writes one: "642-644 N CLARK ST 1ST, 2ND" -> "642 North Clark Street". null when it reads otherwise. */
export function licenseAddress(raw: string): string | null {
  const m = /^(\d+)(?:-\d+)? ([NSEW]) (?:(BROADWAY)\b|([A-Z0-9' ]+?) (ST|AVE|BLVD|RD|DR|PKWY|CT)\b)/.exec(raw.trim());
  if (!m) return null;
  const street = (m[3] ?? m[4]).toLowerCase().replace(/(^| )([a-z])/g, (_, s, c) => s + c.toUpperCase());
  return [m[1], LONG[m[2]], street, m[5] && LONG[m[5]]].filter(Boolean).join(' ');
}

const group = (rows: CityLateRow[], order: (a: CityLateRow, b: CityLateRow) => number): CityLateGroup[] => {
  const by = new Map<string, CityLateRow[]>();
  for (const r of rows) by.set(r.area, [...(by.get(r.area) ?? []), r]);
  return [...by].sort(([a], [b]) => a.localeCompare(b)).map(([area, list]) => ({ area, rows: list.sort(order) }));
};
const byName = (a: CityLateRow, b: CityLateRow) => a.name.replace(/^The /, '').localeCompare(b.name.replace(/^The /, ''));
const latest = (r: CityLateRow) => Math.max(...r.nights.map((n) => n.end));

/** `places`: the snapshot's places with fresh, exactly read hours (placesFromSnapshot). `elements`: the raw snapshot, for a licensed place without
 *  any. `today`: YYYY-MM-DD in the town. `areaOf`: a point's neighborhood, null outside the city. */
export function cityLate(elements: OverpassElement[], places: OsmPlace[], licenses: LateLicense[], today: string, areaOf: (lat: number, lon: number) => string | null): CityLate {
  const inForce = licenses.filter((l) => l.start <= today && today <= l.end);
  const out = new Set(licenses.filter((l) => l.leave_out).flatMap((l) => (l.osm ?? []).map((o) => o.id)));
  const licenseOf = new Map(inForce.filter((l) => !l.leave_out).flatMap((l) => (l.osm ?? []).map((o) => [o.id, { license: l, name: o.name }] as const)));
  const hoursOf = new Map(places.map((p) => [p.osmId, p]));
  const licensed: CityLateRow[] = [], after: CityLateRow[] = [], hidden: CityLateRow[] = [];

  for (const el of elements) {
    const id = `${el.type}/${el.id}`;
    const lic = licenseOf.get(id);
    const place = hoursOf.get(id) ?? (lic ? placeOf(el) : null);
    // A renamed place is not the one that was matched by hand (scrapers/chicago_late_hours.py alerts).
    if (!place || out.has(id) || (lic && normVenue(lic.name) !== normVenue(place.name))) continue;
    const area = place.lat != null && place.lon != null ? areaOf(place.lat, place.lon) : null;
    if (!area) continue;
    const kind = LATE_KIND[id] ?? place.kind;
    const drinks = ['Bar', 'Pub', 'Nightclub'].includes(kind);
    if (lic && !hoursOf.has(id) && !drinks && !LATE_ON_OWN_PAGE.has(id)) continue;
    const nights = hoursOf.has(id) ? lateNights(place) : [];
    const row: CityLateRow = { osmId: id, name: place.name, kind, address: place.address ?? (lic ? licenseAddress(lic.license.address) : null), area, website: place.website, nights };
    if (drinks
      && (nights.some((n) => n.end > legalEnd(n.weekday, !!lic)) || (nights.length > 0 && place.week.some((d) => d.some(isFullDay))))) { hidden.push(row); continue; }
    if (lic && (!hoursOf.has(id) || nights.some((n) => n.end > legalEnd(n.weekday, false)))) licensed.push(row);
    else if (kind !== 'Cafe' && nights.some((n) => n.end > MIDNIGHT)) after.push(row);
  }
  return { licensed: group(licensed, byName), after: group(after, (a, b) => latest(b) - latest(a) || byName(a, b)), hidden };
}

export const countRows = (groups: CityLateGroup[]) => groups.reduce((n, g) => n + g.rows.length, 0);
export const licensesFresh = (s: LateLicenseSnapshot | null, now: Date): boolean => !!s && now.getTime() - Date.parse(s.fetchedAt) <= SNAPSHOT_MAX_AGE_DAYS * DAY_MS;
