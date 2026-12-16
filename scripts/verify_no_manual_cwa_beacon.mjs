#!/usr/bin/env node
/**
 * QA build.cf-web-analytics-beacon (reversed 2026-12-16, owner): NO hand-added Cloudflare Web Analytics beacon in any built page.
 * Cloudflare's automatic setup injects the beacon at the edge (it reaches the Worker-served pages: browsers posted to each zone's
 * /cdn-cgi/rum 10-14 Dec). The manual snippet added 14 Dec (9ab2cab9) took its place on every page and reported to
 * cloudflareinsights.com instead, and Web Analytics recorded ~0 page loads from 14 Dec 13:38Z. Only one beacon per page works, so
 * the local dist (which the edge has not touched yet) must hold none.
 *
 * Usage: node scripts/verify_no_manual_cwa_beacon.mjs <dist-dir>
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { pathToFileURL } from 'node:url';

/** The hand-added beacon markers found in one page's HTML (empty = none). */
export function manualBeaconMarkers(html) {
  const found = [];
  if (/static\.cloudflareinsights\.com\/beacon\.min\.js/i.test(html)) found.push('static.cloudflareinsights.com/beacon.min.js');
  if (/\bdata-cf-beacon\s*=/i.test(html)) found.push('data-cf-beacon');
  return found;
}

function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (name.endsWith('.html')) out.push(p);
  }
  return out;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const dist = process.argv[2];
  if (!dist || !existsSync(dist)) { console.error('Usage: node scripts/verify_no_manual_cwa_beacon.mjs <dist-dir>'); process.exit(2); }
  const bad = [];
  let pages = 0;
  for (const file of walk(dist)) {
    pages += 1;
    const m = manualBeaconMarkers(readFileSync(file, 'utf8'));
    if (m.length) bad.push(`${relative(dist, file).split(sep).join('/')}: ${m.join(', ')}`);
  }
  if (bad.length) {
    console.error(`verify_no_manual_cwa_beacon: ${bad.length} of ${pages} pages carry a hand-added Web Analytics beacon (Cloudflare injects it; one per page):`);
    for (const b of bad.slice(0, 20)) console.error(`  ${b}`);
    process.exit(1);
  }
  console.log(`verify_no_manual_cwa_beacon: ok (${pages} pages)`);
}
