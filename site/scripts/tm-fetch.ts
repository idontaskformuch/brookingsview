/** tm_events T2 (design .claude/specs/tm-events-design.md): the scrape-time Ticketmaster fetch. Runs the town's one Discovery query
 *  (same code as the build: lib/ticketmaster.ts fetchTicketmasterRaw, mode 'ingest') and writes ONE JSON file: the run (outcome,
 *  covered_until, counts) and every leaf window with its status and raw events. It never touches the database; the next step,
 *  `python -m scrapers.tm_ingest <file>`, writes the file in one transaction through db/db.py.
 *
 *  Usage (from site/):
 *    SITE_CITY=<town> npx vite-node --config vite-node.config.ts scripts/tm-fetch.ts --town <town> --out <file> [--skip-if-disabled]
 *  --skip-if-disabled: a town with ticketmaster.enabled false exits 0 without a call or a file (the job is in place, the source is off).
 *  Exit 0 when the file was written (whatever the outcome: the ingest records it and decides its own exit code); 1 when there is
 *  nothing to fetch (Ticketmaster disabled, no API key) or the file could not be written; 2 on wrong arguments. */
import { writeFileSync } from 'node:fs';
import { siteConfig } from '../src/lib/site-config';
import { fetchTicketmasterRaw, reportHorizon, ticketmasterQueryKey, townFetchRadiusMiles } from '../src/lib/ticketmaster';

export const TM_FETCH_FILE_VERSION = 1;

function arg(name: string): string | null {
  const i = process.argv.indexOf(name);
  return i >= 0 && i + 1 < process.argv.length ? process.argv[i + 1] : null;
}

const town = arg('--town');
const out = arg('--out');
if (!town || !out) {
  console.error('usage: SITE_CITY=<town> vite-node scripts/tm-fetch.ts --town <town> --out <file>');
  process.exit(2);
}
if (town !== siteConfig.townId) {
  console.error(`::error::[tm-fetch] --town ${town} but SITE_CITY resolves to ${siteConfig.townId}: set SITE_CITY=${town}.`);
  process.exit(2);
}
const tm = siteConfig.ticketmaster;
if (!tm?.enabled && process.argv.includes('--skip-if-disabled')) {
  // A town whose job is in place before the owner's yes to enable (Chicago, A9 C3): no call, no file, so the ingest step writes nothing.
  console.log(`::notice::[tm-fetch] ${town}: ticketmaster.enabled is false in site-config.ts -- skipped (no call, no file, no DB write).`);
  process.exit(0);
}
if (!tm?.enabled) {
  console.error(`::error::[tm-fetch] ${town}: ticketmaster is not enabled in site-config.ts -- nothing to fetch.`);
  process.exit(1);
}
const apiKey = import.meta.env.TICKETMASTER_API_KEY;
if (!apiKey) {
  console.error(`::error::[tm-fetch] ${town}: TICKETMASTER_API_KEY not set -- no run recorded.`);
  process.exit(1);
}

const radius = townFetchRadiusMiles(siteConfig);
const queryKey = ticketmasterQueryKey(tm.latitude, tm.longitude, radius);
const run = await fetchTicketmasterRaw(tm.latitude, tm.longitude, radius, { apiKey, mode: 'ingest', now: new Date() });
reportHorizon(run.horizon);

const file = {
  version: TM_FETCH_FILE_VERSION,
  town_id: siteConfig.townId,
  query_key: queryKey,
  started_at: run.startedAt,
  finished_at: run.finishedAt,
  horizon_end: run.horizonEnd,
  covered_until: run.coveredUntil,
  outcome: run.outcome,
  stop_reason: run.stopReason,
  windows: run.windows,
  capped_windows: run.cappedWindows,
  calls: run.calls,
  api_total: run.apiTotal,
  window_results: run.windowResults,
};
try {
  writeFileSync(out, JSON.stringify(file));
} catch (err) {
  console.error(`::error::[tm-fetch] could not write ${out}: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
}
const written = run.windowResults.filter((w) => w.status !== 'failed').reduce((n, w) => n + w.events.length, 0);
console.log(`[tm-fetch] ${town} ${queryKey}: outcome ${run.outcome}${run.stopReason ? ` (${run.stopReason})` : ''}, covered until ${run.coveredUntil ?? 'nothing'}, ${run.windows} window(s), ${run.cappedWindows} capped, ${run.calls} call(s), ${written} event(s) in complete/capped windows -> ${out}`);
