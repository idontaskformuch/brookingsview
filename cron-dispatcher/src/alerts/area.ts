/** Which NWS alerts are the town's own (owner 23 Dec 2026). The same rule as scrapers/alert_area.py, where it is explained; both run
 *  tests/fixtures/nws_county_alerts_2026-08.json. In short: names one of our zones = ours; names only other zones = not ours; names our
 *  county (or no code) = its mapped area against the town's boundary, and no readable mapped area = ours (fail open). */
import brookings from '../../../site/src/data/town-boundaries/brookings_sd.json';
import moreno from '../../../site/src/data/town-boundaries/moreno_valley_ca.json';
import broomfield from '../../../site/src/data/town-boundaries/broomfield_co.json';
import chicagoAreas from '../../../site/src/data/area-boundaries/chicago_il.json';

type Point = [number, number];
type Ring = Point[];

/** The outer rings of a Polygon / MultiPolygon, or null when it is not one that can be read. */
export function outerRings(geometry: unknown): Ring[] | null {
  const g = geometry as { type?: unknown; coordinates?: unknown } | null | undefined;
  try {
    const polygons = g?.type === 'Polygon' ? [g.coordinates] : g?.type === 'MultiPolygon' ? g.coordinates : null;
    if (!Array.isArray(polygons) || polygons.length === 0) return null;
    const rings = polygons.map((poly: any) => poly[0].map((p: any): Point => [Number(p[0]), Number(p[1])]));
    return rings.every((r) => r.length >= 4 && r.every(([x, y]: Point) => Number.isFinite(x) && Number.isFinite(y))) ? rings : null;
  } catch {
    return null;
  }
}

const ringsOf = (geometries: unknown[]): Ring[] => geometries.flatMap((g) => outerRings(g) ?? []);
/** The town's boundary: its Census polygon, or (Chicago) the 77 community areas together. */
export const TOWN_RINGS: Record<string, Ring[]> = {
  brookings_sd: ringsOf([brookings]),
  moreno_valley_ca: ringsOf([moreno]),
  broomfield_co: ringsOf([broomfield]),
  chicago_il: ringsOf((chicagoAreas as { features: { geometry: unknown }[] }).features.map((f) => f.geometry)),
};

function inside([x, y]: Point, ring: Ring): boolean {
  let hit = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i], [xj, yj] = ring[j];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) hit = !hit;
  }
  return hit;
}
const side = (a: Point, b: Point, c: Point) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
function edgesMeet(a: Point, b: Point, c: Point, d: Point): boolean {
  if (Math.max(a[0], b[0]) < Math.min(c[0], d[0]) || Math.max(c[0], d[0]) < Math.min(a[0], b[0])
    || Math.max(a[1], b[1]) < Math.min(c[1], d[1]) || Math.max(c[1], d[1]) < Math.min(a[1], b[1])) return false;
  return side(a, b, c) * side(a, b, d) <= 0 && side(c, d, a) * side(c, d, b) <= 0;
}
function touch(r: Ring, s: Ring): boolean {
  if (inside(r[0], s) || inside(s[0], r)) return true;
  for (let i = 0; i < r.length - 1; i++) for (let k = 0; k < s.length - 1; k++) if (edgesMeet(r[i], r[i + 1], s[k], s[k + 1])) return true;
  return false;
}

export interface NwsFeature { properties?: Record<string, any>; geometry?: unknown }

export function concernsTown(feature: NwsFeature, townId: string, zones: string[], counties: string[]): boolean {
  const codes: string[] = feature.properties?.geocode?.UGC ?? [];
  if (codes.some((c) => zones.includes(c))) return true;
  if (codes.length > 0 && !codes.some((c) => counties.includes(c))) return false;
  const rings = outerRings(feature.geometry);
  if (rings === null) return true;
  const town = TOWN_RINGS[townId];
  if (!town?.length) return true; // no boundary to compare with: fail open
  return rings.some((r) => town.some((t) => touch(r, t)));
}
