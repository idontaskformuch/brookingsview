/** /winter-parking-ban/ and the block on each area page (Chicago, owner 26 Dec 2026). Resident question: "Can I leave the car on this street
 *  tonight?" Streets and areas: data/winter-parking/<town>.json, made by scripts/build_chicago_winter_parking.py from the city's own two
 *  street lists. The rules themselves (hours, dates, miles, two inches) stand on the page in the city's words and are the same every winter. */
import chicago from '../data/winter-parking/chicago_il.json';

export interface Stretch { street: string; from?: string; to?: string }
interface WinterParkingData { updated: string; overnight: Stretch[]; snow: Stretch[]; areas: Record<string, { overnight?: number[]; snow?: number[] }> }

const DATA: Record<string, WinterParkingData> = { chicago_il: chicago as WinterParkingData };

export const winterParkingData = (townId: string): WinterParkingData | null => DATA[townId] ?? null;

export interface StreetLine { street: string; limits: string | null }

/** One line per street, its stretches after each other: "Kedzie Avenue", "Moffat Street to Milwaukee Avenue; North Avenue to 87th Street". */
export function streetLines(stretches: readonly Stretch[]): StreetLine[] {
  const by = new Map<string, string[]>();
  for (const s of stretches) {
    const limits = by.get(s.street) ?? [];
    if (s.from && s.to) limits.push(`${s.from} to ${s.to}`);
    by.set(s.street, limits);
  }
  return [...by].map(([street, limits]) => ({ street, limits: limits.join('; ') || null }));
}

export interface AreaStreets { overnight: StreetLine[]; snow: StreetLine[] }

/** The streets that run in one area, or null when the city lists none there. */
export function areaStreets(townId: string, slug: string): AreaStreets | null {
  const data = DATA[townId];
  const area = data?.areas[slug];
  if (!area) return null;
  const pick = (kind: 'overnight' | 'snow') => streetLines((area[kind] ?? []).map((i) => data[kind][i]));
  return { overnight: pick('overnight'), snow: pick('snow') };
}

/** The area pages carry the block from November 1 (a month before the ban starts) through April 1, its last day. The page itself is permanent. */
export function winterParkingSeason(today: string): boolean {
  const md = today.slice(5);
  return md >= '11-01' || md <= '04-01';
}
