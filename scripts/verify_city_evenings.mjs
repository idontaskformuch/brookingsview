#!/usr/bin/env node
/**
 * A big city's /tonight/, /this-weekend/ and /whats-on/ in the built dist (owner 23 Dec 2026, Chicago; QA build.city-evenings). For a town with
 * SiteConfig.cityEvenings; another town is skipped. Fails when one of the pages:
 *  - is missing or a redirect stub;
 *  - weighs 100 KB gzipped or more (the owner's limit);
 *  - carries Event JSON-LD (no listing has a page of its own on the site);
 *  - lists a venue's closed night as a show ("Closed for Christmas Holiday");
 *  - prints the library and park programs before the shows of the same day.
 * CITY_TOWNS mirrors site-config.ts; src/lib/city-days.test.ts holds them together.
 *
 * Usage: node scripts/verify_city_evenings.mjs <dist-dir> <town_id>
 */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { pathToFileURL } from 'node:url';

export const CITY_TOWNS = ['chicago_il'];
export const PAGES = ['tonight', 'this-weekend', 'whats-on'];
export const MAX_GZIP = 100_000;

export function pageProblems(html) {
  const out = [];
  if (/<meta http-equiv="refresh"/.test(html)) return ['is a redirect stub'];
  const gz = gzipSync(html).length;
  if (gz >= MAX_GZIP) out.push(`weighs ${gz} bytes gzipped (limit ${MAX_GZIP})`);
  if (/"@type":\s*"Event"/.test(html)) out.push('carries Event JSON-LD for listings without a page of their own');
  const closed = html.match(/>\s*(Closed for [^<]*)</i);
  if (closed) out.push(`lists a closed night as a show: "${closed[1].trim()}"`);
  for (const day of html.split(/<section class="cd"/).slice(1)) {
    const shows = day.indexOf('Shows and games'), programs = day.indexOf('At libraries and parks');
    if (shows >= 0 && programs >= 0 && programs < shows) out.push('prints the library and park programs before the shows');
  }
  return out;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [dist, town] = process.argv.slice(2);
  if (!dist || !town) { console.error('Usage: node scripts/verify_city_evenings.mjs <dist-dir> <town_id>'); process.exit(2); }
  if (!CITY_TOWNS.includes(town)) { console.log(`[city-evenings] ${town}: not a cityEvenings town, skipped`); process.exit(0); }
  let bad = 0;
  for (const p of PAGES) {
    const file = join(dist, p, 'index.html');
    const problems = existsSync(file) ? pageProblems(readFileSync(file, 'utf8')) : ['is missing'];
    for (const m of problems) { bad++; console.error(`::error::[city-evenings] ${town} /${p}/ ${m}`); }
    if (!problems.length) console.log(`[city-evenings] ok: /${p}/ ${Math.round(gzipSync(readFileSync(file)).length / 1000)} KB gzipped`);
  }
  process.exit(bad ? 1 : 0);
}
