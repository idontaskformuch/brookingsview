/** A9 C3 dry run for a town's Ticketmaster source (owner 18 Dec): what the site would list, without a DB write. Either runs the town's
 *  one Discovery query (same code as tm-fetch.ts, mode 'ingest', also while ticketmaster.enabled is false) into a file, or reads such a
 *  file, then reports: listings (non-failed windows, unique ids, the build's filters), in the city by the in-town rule (Chicago: the
 *  boundary decides), the C3 grouping (lib/ticketmaster.ts groupRepeatSlots), listings per area (areas.polygons) and samples.
 *  Never touches the database.
 *
 *  From site/:
 *    SITE_CITY=<town> npx vite-node --config vite-node.config.ts scripts/tm-dry-run.ts --town <town> --fetch-out <file>
 *    SITE_CITY=<town> npx vite-node --config vite-node.config.ts scripts/tm-dry-run.ts --town <town> --in <file> */
import { readFileSync, writeFileSync } from 'node:fs';
import { siteConfig } from '../src/lib/site-config';
import {
  fetchTicketmasterRaw, groupRepeatSlots, normalizeTicketmasterRaw, ticketmasterQueryKey, townFetchRadiusMiles,
  type RawTicketmasterEvent, type TicketmasterFeedItem,
} from '../src/lib/ticketmaster';
import { inTownVerdict, townGeo } from '../src/lib/place-locality';
import { areaOfPlace } from '../src/lib/areas';
import { rowFromTicketmaster, rowEnvFor } from '../src/lib/event-row';

function arg(name: string): string | null {
  const i = process.argv.indexOf(name);
  return i >= 0 && i + 1 < process.argv.length ? process.argv[i + 1] : null;
}

const town = arg('--town');
const inFile = arg('--in');
const fetchOut = arg('--fetch-out');
if (!town || (!inFile && !fetchOut) || town !== siteConfig.townId) {
  console.error('usage: SITE_CITY=<town> vite-node scripts/tm-dry-run.ts --town <town> (--fetch-out <file> | --in <file>)');
  process.exit(2);
}
const tm = siteConfig.ticketmaster;
if (!tm) { console.error(`${town}: no ticketmaster block in site-config.ts`); process.exit(1); }

interface FetchFile { query_key: string; outcome: string; stop_reason: string | null; calls: number; api_total: number | null;
  windows: number; capped_windows: number; started_at: string; window_results: Array<{ status: string; events: RawTicketmasterEvent[] }> }

let file: FetchFile;
if (fetchOut) {
  const apiKey = import.meta.env.TICKETMASTER_API_KEY;
  if (!apiKey) { console.error('TICKETMASTER_API_KEY not set'); process.exit(1); }
  const radius = townFetchRadiusMiles(siteConfig);
  const run = await fetchTicketmasterRaw(tm.latitude, tm.longitude, radius, { apiKey, mode: 'ingest', now: new Date() });
  file = {
    query_key: ticketmasterQueryKey(tm.latitude, tm.longitude, radius), outcome: run.outcome, stop_reason: run.stopReason,
    calls: run.calls, api_total: run.apiTotal, windows: run.windows, capped_windows: run.cappedWindows, started_at: run.startedAt,
    window_results: run.windowResults,
  };
  writeFileSync(fetchOut, JSON.stringify(file));
} else {
  file = JSON.parse(readFileSync(inFile!, 'utf8')) as FetchFile;
}

const byId = new Map<string, RawTicketmasterEvent>();
for (const w of file.window_results) if (w.status !== 'failed') for (const e of w.events) byId.set(e.id, e);
const raw = [...byId.values()];
const all = normalizeTicketmasterRaw(raw, { includeSports: true });
const geo = townGeo({ townId: siteConfig.townId, cityName: siteConfig.cityName });
const place = (i: TicketmasterFeedItem) => {
  const e = i.ticketmasterEvent;
  return { town: e.venueCity, postal_code: e.venuePostalCode, lat: e.venueLatitude, lon: e.venueLongitude };
};
const inCity = all.filter((i) => inTownVerdict(place(i), geo).inTown);
const addressOnly = all.filter((i) => {
  const v = inTownVerdict(place(i), { ...geo, inTown: { ...geo.inTown, boundaryDecides: false } });
  return v.inTown !== inTownVerdict(place(i), geo).inTown;
});
const nonSports = inCity.filter((i) => i.ticketmasterEvent.segment !== 'Sports');
const grouped = groupRepeatSlots(inCity);
const groupedNonSports = grouped.filter((i) => i.ticketmasterEvent.segment !== 'Sports');

const out: string[] = [];
const p = (s = '') => out.push(s);
p(`# ${town} Ticketmaster dry run (no DB write)`);
p(`query ${file.query_key}, started ${file.started_at}: outcome ${file.outcome}${file.stop_reason ? ` (${file.stop_reason})` : ''}, ${file.windows} window(s), ${file.capped_windows} capped, ${file.calls} call(s), API total ${file.api_total}`);
p(`unique raw ${raw.length}; after the build's filters (non-event listings out, sports kept) ${all.length}`);
p(`in the city (boundary decides): ${inCity.length}; outside: ${all.length - inCity.length}; sports in the city ${inCity.length - nonSports.length}`);
p(`listings whose verdict differs from the address-first rule: ${addressOnly.length}`);
const diffVenues = new Map<string, number>();
for (const i of addressOnly) { const e = i.ticketmasterEvent; const k = `${e.venueName} (${e.venueCity}, ${e.venuePostalCode}) ${e.venueLatitude},${e.venueLongitude} -> ${inTownVerdict(place(i), geo).inTown ? 'IN' : 'OUT'}`; diffVenues.set(k, (diffVenues.get(k) ?? 0) + 1); }
for (const [k, n] of [...diffVenues].sort((a, b) => b[1] - a[1])) p(`  ${n} x ${k}`);
p(`after C3 grouping: ${grouped.length} listings (${grouped.filter((i) => i.ticketmasterEvent.run).length} groups folding ${inCity.length - grouped.length + grouped.filter((i) => i.ticketmasterEvent.run).length} rows); without sports ${groupedNonSports.length}`);
p();
p('## Largest groups');
for (const g of grouped.filter((i) => i.ticketmasterEvent.run).sort((a, b) => b.ticketmasterEvent.run!.slots - a.ticketmasterEvent.run!.slots).slice(0, 15)) {
  const e = g.ticketmasterEvent;
  p(`  ${e.run!.slots} slots / ${e.run!.days} days ${e.localDate}..${e.run!.lastLocalDate}: "${e.title}" @ ${e.venueName} [${e.segment}]`);
}
const titlesAtVenue = new Map<string, Set<string>>();
for (const i of inCity) { const e = i.ticketmasterEvent; const k = e.venueName ?? ''; (titlesAtVenue.get(k) ?? titlesAtVenue.set(k, new Set()).get(k)!).add(e.title); }
p();
p('## Distinct titles at The Fields Studios');
for (const t of titlesAtVenue.get('The Fields Studios') ?? []) p(`  "${t}"`);

p();
p('## Listings per area (after grouping, sports included)');
const areas = siteConfig.areas!;
const perArea = new Map<string, number>();
let noArea = 0;
for (const i of grouped) {
  const a = areaOfPlace(place(i), areas, geo);
  if (a) perArea.set(a.name, (perArea.get(a.name) ?? 0) + 1); else noArea += 1;
}
for (const [name, n] of [...perArea].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))) p(`  ${n}\t${name}`);
p(`  areas with >= 1: ${perArea.size} of ${areas.list.length}; in the city but no area: ${noArea}`);

p();
p('## 10 samples (rows as /events/ would print them; grouped first)');
const env = rowEnvFor(siteConfig, new Date());
const sample = [
  ...grouped.filter((i) => i.ticketmasterEvent.run).sort((a, b) => b.ticketmasterEvent.run!.slots - a.ticketmasterEvent.run!.slots).slice(0, 4),
  ...grouped.filter((i) => !i.ticketmasterEvent.run).filter((_, k, arr) => k % Math.max(1, Math.floor(arr.length / 6)) === 0).slice(0, 6),
];
for (const i of sample) {
  const r = rowFromTicketmaster(i, env);
  const a = areaOfPlace(place(i), areas, geo);
  p(`  [${i.ticketmasterEvent.id}] ${r.day ?? ''} ${r.time || '-'} | ${r.title} | ${r.place.join(' · ')} | ${r.extra.join(' · ') || '-'} | area ${a?.name ?? 'none'}`);
}
console.log(out.join('\n'));
