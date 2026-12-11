#!/usr/bin/env node
/**
 * QA build.ticketmaster-capped (multi-authority A1, 2026-12-11): a Ticketmaster Discovery query that returns DEEP_PAGING_CAP (1000) raw
 * events was cut off by the API's deep-paging limit, and with sort=date,asc the events it dropped are the furthest ahead. Found in the A0
 * audit: the deploy runs of 11 Dec 18:45 UTC logged "1000 raw" for Broomfield 20 mi and 25 mi (run 48850626465) and Glasgow 15 mi
 * (run 48850626723).
 *
 * Reads the JSON lines site/src/lib/ticketmaster.ts writes to TM_HORIZON_FILE during the build (one per distinct query). No file or an
 * empty file = no Ticketmaster query in this build (disabled or no key): ok. Exit 1 when any query is capped.
 * A1 ran this as a warning; since A2 (adaptive date windows) scripts/verify_dist.sh runs it as a blocking check, and `capped` means a window
 * that could not be split under the cap (owner 2026-12-11).
 *
 * Usage: node scripts/verify_ticketmaster_horizon.mjs <horizon-file>
 */
import { existsSync, readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

/** The capped queries' messages, one per capped line. Lines that are not JSON are reported too: a horizon file is never hand-written. */
export function horizonProblems(text) {
  const problems = [];
  for (const line of text.split(/\r?\n/)) {
    if (!line.trim()) continue;
    let h;
    try { h = JSON.parse(line); } catch { problems.push(`unreadable horizon line: ${line.slice(0, 120)}`); continue; }
    if (h.capped) {
      problems.push(`${h.query}: ${h.raw} raw of ${h.total ?? 'unknown'} at the API, last start ${h.lastStart ?? 'none'}: the query hit the `
        + 'deep-paging cap, so events after that date are missing');
    }
  }
  return problems;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const file = process.argv[2];
  if (!file || !existsSync(file)) {
    console.log('[ticketmaster-horizon] no horizon file: no Ticketmaster query in this build');
    process.exit(0);
  }
  const problems = horizonProblems(readFileSync(file, 'utf8'));
  if (problems.length === 0) {
    console.log('[ticketmaster-horizon] ok: no query at the cap');
    process.exit(0);
  }
  for (const p of problems) {
    console.error(`[ticketmaster-horizon] ${p}`);
    console.log(`::error title=Ticketmaster query capped::${p}`);
  }
  process.exit(1);
}
