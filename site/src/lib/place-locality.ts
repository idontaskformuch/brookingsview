/**
 * Which town a place lies in: the in-town rule (multi-authority A4, owner 2026-12-12; earlier rule owner 2026-11-26).
 *
 * Two signals, and a place is IN TOWN when EITHER says so:
 *   1. address: the town its own address names (or Ticketmaster's venue city) is the site's town or one of its postal towns
 *      (SiteConfig.inTown.postalTowns). This keeps the 26 Nov rule: March Field Park, Prairie Park and the landfill office have a
 *      Moreno Valley address and stay in town although their coordinates fall just outside the city limits; a Glasgow-postal-town
 *      place outside Glasgow City (Bearsden) is in town too.
 *   2. geography: UK -- its postcode's local authority (GSS code, data/postcodes/authorities.json, written by
 *      scripts/refresh_postcode_authorities.py from postcodes.io) is one of SiteConfig.inTown.authorities; US -- its coordinates lie
 *      inside the town's Census place polygon (lib/town-boundary.ts).
 * OUT OF TOWN only when both say out, or one says out and the other has nothing to go on (Farm House Collective, 1393 University Ave,
 * Riverside, CA 92507, on the Moreno Valley site). Such a place and its events show under "Nearby · <town>".
 * Neither signal (no town in the address, no postcode or coordinates): in town, as before.
 */
import { ALL_CONFIGS } from './site-config';
import { getTownBoundary, pointInBoundary } from './town-boundary';
import postcodeCache from '../data/postcodes/authorities.json';

// "City, ST", "City, ST 92507" and the event feeds' "City, CA, 92507"
const US_CITY = /(?:^|,)\s*([^,]+?),\s*[A-Z]{2}(?:,?\s+\d{5}(?:-\d{4})?)?\s*$/;
const GB_CITY = /(?:^|,)\s*([^,]+?)\s+[A-Z]{1,2}\d[A-Z\d]?\s*\d[A-Z]{2}\s*$/;
const COUNTRY_TAIL = /,\s*(United States( of America)?|USA|US|United Kingdom|UK)\s*$/i;
const UK_POSTCODE = /\b([A-Z]{1,2}\d[A-Z\d]?)\s*(\d[A-Z]{2})\b/;

/** The town an address names: "Riverside" from "1393 University Ave, Riverside, CA 92507", "Glasgow" from "Kings Drive, Glasgow G40 1HB".
 *  Null when the address does not end in a town (+ state/postcode). */
export function addressCity(address: string | null | undefined): string | null {
  const a = (address ?? '').trim().replace(COUNTRY_TAIL, '');
  if (!a) return null;
  const m = US_CITY.exec(a) ?? GB_CITY.exec(a);
  return m ? m[1].trim() : null;
}

/** 'G40 3AR' from 'g403ar', 'G40 3AR' or '..., Glasgow G40 3AR'; null when the text holds no UK postcode
 *  (same normalisation as scripts/refresh_postcode_authorities.py normalize()). */
export function normalizePostcode(text: string | null | undefined): string | null {
  const m = UK_POSTCODE.exec((text ?? '').toUpperCase());
  return m ? `${m[1]} ${m[2]}` : null;
}

/** One cached postcode. lat/lon: the postcode's centroid (postcodes.io), absent on entries cached before 12 Dec centroids were kept. */
export interface PostcodeAuthority { gss: string | null; name: string | null; lat?: number | null; lon?: number | null; checked: string }
const POSTCODES = (postcodeCache as { postcodes: Record<string, PostcodeAuthority> }).postcodes;

/** The cache entry for a postcode as it stands, unknown-to-postcodes.io entries included; undefined when it was never looked up.
 *  In CI the cache file is the committed seed merged with the postcode_lookups table (scripts/refresh_postcode_authorities.py). */
export function cachedPostcode(postcode: string | null, cache: Record<string, PostcodeAuthority> = POSTCODES): PostcodeAuthority | undefined {
  const key = normalizePostcode(postcode);  // owner 2026-12-12: normalise before every read ('g511qh' -> 'G51 1QH')
  return key ? cache[key] : undefined;
}

/** The cached local authority of a UK postcode; null when it is not cached or postcodes.io did not know it. */
export function postcodeAuthority(postcode: string | null, cache: Record<string, PostcodeAuthority> = POSTCODES): PostcodeAuthority | null {
  const hit = cachedPostcode(postcode, cache);
  return hit && hit.gss ? hit : null;
}

export interface TownGeo {
  townId: string;
  cityName: string;
  inTown: { postalTowns: string[]; authorities?: string[]; boundaryDecides?: boolean };
}

/** A place, facility or Ticketmaster venue. `town` = a town given as its own field (Ticketmaster's venue city); else the address's. */
export interface PlaceLike {
  address?: string | null;
  town?: string | null;
  postal_code?: string | null;
  lat?: number | null;
  lon?: number | null;
}

export type InTownSignal = 'in' | 'out' | 'none';
export type InTownReason = 'address' | 'postcode' | 'polygon' | 'none';

export interface InTownVerdict {
  inTown: boolean;
  /** The signal that decided: for an in-town place the one that said in (address first), for an out-of-town place the one that
   *  said out (address first); 'none' when neither had anything to go on. */
  reason: InTownReason;
  address: InTownSignal;
  geography: InTownSignal;
  /** The town to name under "Nearby": the address town, else the postcode's local authority. Null for an in-town place. */
  town: string | null;
}

const fold = (s: string) => s.trim().toLowerCase();

/** The site geography for a town: its config's inTown, or only its own name when the town has no config (a test's made-up town). */
export function townGeo(key: { townId?: string; cityName: string }): TownGeo {
  const c = ALL_CONFIGS.find((s) => (key.townId ? s.townId === key.townId : fold(s.cityName) === fold(key.cityName)));
  return c ? { townId: c.townId, cityName: c.cityName, inTown: c.inTown } : { townId: key.townId ?? '', cityName: key.cityName, inTown: { postalTowns: [key.cityName] } };
}

export function inTownVerdict(
  place: PlaceLike, geo: TownGeo,
  opts: { postcodes?: Record<string, PostcodeAuthority> } = {},
): InTownVerdict {
  const addrTown = (place.town ?? '').trim().replace(/\s+[A-Z]{2}$/, '') || addressCity(place.address);
  const postal = [geo.cityName, ...geo.inTown.postalTowns].map(fold);
  const address: InTownSignal = !addrTown ? 'none' : postal.includes(fold(addrTown)) ? 'in' : 'out';

  let geography: InTownSignal = 'none';
  let geoKind: InTownReason = 'none';
  let authorityName: string | null = null;
  if (geo.inTown.authorities?.length) {
    const auth = postcodeAuthority(normalizePostcode(place.postal_code) ?? normalizePostcode(place.address), opts.postcodes);
    if (auth) {
      geoKind = 'postcode';
      geography = geo.inTown.authorities.includes(auth.gss!) ? 'in' : 'out';
      authorityName = auth.name;
    }
  } else if (place.lat != null && place.lon != null) {
    const boundary = getTownBoundary(geo.townId);
    if (boundary) {
      geoKind = 'polygon';
      geography = pointInBoundary(place.lat, place.lon, boundary) ? 'in' : 'out';
    }
  }

  // SiteConfig.inTown.boundaryDecides (Chicago): the polygon's answer wins over the address; the address only speaks without one.
  if (geo.inTown.boundaryDecides && geoKind === 'polygon') {
    return geography === 'in'
      ? { inTown: true, reason: 'polygon', address, geography, town: null }
      : { inTown: false, reason: 'polygon', address, geography, town: address === 'out' ? addrTown : null };
  }
  if (address === 'in') return { inTown: true, reason: 'address', address, geography, town: null };
  if (geography === 'in') return { inTown: true, reason: geoKind, address, geography, town: null };
  if (address === 'none' && geography === 'none') return { inTown: true, reason: 'none', address, geography, town: null };
  return {
    inTown: false, reason: address === 'out' ? 'address' : geoKind, address, geography,
    town: address === 'out' ? addrTown : authorityName,
  };
}

/** The other town a place lies in, or null when it is in this site's town (lib/place-locality.ts rule above). An out-of-town place
 *  whose signals name no town (coordinates outside the polygon, no town in its address) is also null: nothing to put after "Nearby". */
export function otherTownOf(place: PlaceLike, cityName: string): string | null {
  const v = inTownVerdict(place, townGeo({ cityName }));
  return v.inTown ? null : v.town;
}
