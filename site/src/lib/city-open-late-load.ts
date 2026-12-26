/** The lists of a big city's /open-late/ for this build, or null when the page is not built: another kind of town, a list not read yet, or one older
 *  than 14 days. One answer for the page, the menu, the footer and the links on /tonight/ and /new-year/. */
import { getCityOsmSnapshot, getLateLicenses } from './db';
import { siteConfig } from './site-config';
import { buildNow } from './build-clock.mjs';
import { areaOfPlace } from './areas';
import { townGeo } from './place-locality';
import { todayIn } from './city-answers';
import { placesFromSnapshot, type OverpassElement } from './osm-open-late';
import { cityLate, countRows, licensesFresh, type CityLate } from './city-open-late';

export interface CityOpenLateData extends CityLate { osmRead: string; licensesRead: string }
let cached: Promise<CityOpenLateData | null> | undefined;

async function load(): Promise<CityOpenLateData | null> {
  if (!siteConfig.cityOpenLate) return null;
  const [osm, licenses] = await Promise.all([getCityOsmSnapshot(), getLateLicenses()]);
  const now = buildNow();
  const places = placesFromSnapshot(osm, now);
  if (!osm || !places || !licenses || !licensesFresh(licenses, now)) return null;
  const geo = townGeo(siteConfig);
  const areaOf = (lat: number, lon: number) => areaOfPlace({ town: null, postal_code: null, lat, lon }, siteConfig.areas!, geo)?.name ?? null;
  const late = cityLate(osm.elements as OverpassElement[], places, licenses.rows, todayIn(siteConfig.timezone), areaOf);
  console.log(`[open-late] ${siteConfig.townId}: ${countRows(late.licensed)} with the late-hour license, ${countRows(late.after)} more open after midnight; left out for impossible hours: ${late.hidden.map((r) => r.name).join(', ') || 'none'}`);
  return countRows(late.licensed) + countRows(late.after) > 0 ? { ...late, osmRead: osm.fetchedAt, licensesRead: licenses.fetchedAt } : null;
}

export const loadCityOpenLate = (): Promise<CityOpenLateData | null> => (cached ??= load());
