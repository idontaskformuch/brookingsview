/** Neighbourhood per evening row ("Merchant City"). Source: OpenStreetMap place=suburb|neighbourhood|quarter nodes, cut down to a static
 *  file per town by scripts/fetch_city_areas.py (site/src/config/areas/<town>.json, ODbL, credited on the page). A venue gets the
 *  nearest area node within MAX_NEIGHBORHOOD_KM of its coordinates (Ticketmaster venues carry them), or, for venues without coordinates
 *  (the curated register, own events), the area the script resolved for the venue's name. No area is shown when neither is known.
 *
 *  Named "neighborhood" in code since multi-authority A3 (owner decision D5, 2026-12-11; was lib/areas.ts): "area" now means the
 *  borough / council / community-area unit of the /area/<slug>/ pages and the `areas` table (migration 081). Only code and types
 *  were renamed: the static files (config/areas/<town>.json, their `areas` key), the row field `area` (also reused for other place
 *  labels such as "Nearby · <town>" and Big shows' "city · miles") and DB columns such as places.area_name are unchanged. */
import type { EveningEntry } from './evening-items';
import { otherTownOf } from './place-locality';
import { siteThresholds } from './thresholds.mjs';

export interface NeighborhoodNode { name: string; lat: number; lon: number }
export interface NeighborhoodData {
  /** Required credit line, shown with the OSM note on the page. */
  attribution: string;
  areas: NeighborhoodNode[];
  /** Normalised venue name -> area name, resolved by the script for venues without coordinates in our data. */
  venues: Record<string, string>;
  /** Normalised open-late place name (pub, bar, nightclub, restaurant in OSM) -> area, for grouping "Open late" by neighbourhood. */
  places?: Record<string, string>;
  /** Normalised register venue name -> straight-line miles from the town centre (scripts/fetch_city_areas.py), for the near / further-afield split. */
  venueMiles?: Record<string, number>;
}

export const MAX_NEIGHBORHOOD_KM = siteThresholds().radius.neighborhoodKm;

export const normVenue = (name: string) => name.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

function km(aLat: number, aLon: number, bLat: number, bLon: number): number {
  const r = Math.PI / 180;
  const dLat = (bLat - aLat) * r, dLon = (bLon - aLon) * r;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(aLat * r) * Math.cos(bLat * r) * Math.sin(dLon / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(h));
}

export function nearestNeighborhood(lat: number, lon: number, areas: NeighborhoodNode[], maxKm = MAX_NEIGHBORHOOD_KM): string | null {
  let best: { name: string; d: number } | null = null;
  for (const a of areas) {
    const d = km(lat, lon, a.lat, a.lon);
    if (d <= maxKm && (!best || d < best.d)) best = { name: a.name, d };
  }
  return best?.name ?? null;
}

export function withNeighborhoods(entries: EveningEntry[], data: NeighborhoodData | null | undefined, homeCity?: string): EveningEntry[] {
  // A venue whose address names another town gets "Nearby · <town>", never one of this town's areas (owner 2026-11-26: Farm House
  // Collective, Riverside, on the Moreno Valley site; lib/place-locality.ts). Applies with or without an area file.
  const marked = homeCity ? entries.map((e) => {
    const other = e.venue ? otherTownOf({ address: e.venue }, homeCity) : null;
    return other ? { ...e, area: `Nearby · ${other}` } : e;
  }) : entries;
  if (!data) return marked;
  return marked.map((e) => {
    if (e.area) return e;
    const byCoords = e.lat != null && e.lon != null ? nearestNeighborhood(e.lat, e.lon, data.areas) : null;
    const area = byCoords ?? (e.venue ? data.venues[normVenue(e.venue)] ?? null : null);
    return area ? { ...e, area } : e;
  });
}

const FILES = import.meta.glob<NeighborhoodData>('../config/areas/*.json', { eager: true, import: 'default' });

/** The town's static area file (site/src/config/areas/<town>.json), or null when none has been generated. */
export function neighborhoodsFor(townId: string): NeighborhoodData | null {
  return FILES[`../config/areas/${townId}.json`] ?? null;
}
