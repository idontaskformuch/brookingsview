#!/usr/bin/env node
/**
 * QA build.no-cancelled-tickets (owner 23 Dec 2026): no built page links, or names in its JSON-LD, the ticket page of a listing
 * Ticketmaster marks cancelled, or postponed without a new date. The build writes those listings as a {"cancelled": [...]} line to TM_HORIZON_FILE
 * (site/src/lib/ticketmaster.ts reportStatuses); each has its own ticket URL, so another date of the same show is not touched.
 * No file, or no such line = no Ticketmaster query in this build: ok.
 *
 * Usage: node scripts/verify_no_cancelled_tickets.mjs <dist-dir> <horizon-file>
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';

const [dist, file] = process.argv.slice(2);
if (!dist) { console.error('Usage: node scripts/verify_no_cancelled_tickets.mjs <dist-dir> <horizon-file>'); process.exit(2); }
const listings = [];
if (file && existsSync(file)) {
  for (const line of readFileSync(file, 'utf8').split(/\r?\n/)) {
    if (line.trim()) listings.push(...(JSON.parse(line).cancelled ?? []));
  }
}
const byUrl = new Map(listings.filter((l) => l.url).map((l) => [l.url, l]));

function* pages(dir) {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) yield* pages(p);
    else if (/\.(html|xml|txt|json|ics)$/.test(e.name)) yield p;
  }
}
/** Every http(s) address in a page, attribute- and JSON-escaped forms undone. */
const urlsIn = (text) => new Set((text.replace(/\\\//g, '/').match(/https?:\/\/[^"'<>\s\\]+/g) ?? []).map((u) => u.replace(/&#38;|&amp;/g, '&')));

const bad = [];
if (byUrl.size > 0) {
  for (const p of pages(dist)) {
    const name = relative(dist, p).split(sep).join('/');
    for (const u of urlsIn(readFileSync(p, 'utf8'))) {
      const l = byUrl.get(u);
      if (l) bad.push(`/${name} shows a cancelled or postponed event: ${l.name} (${l.date}) ${u}`);
    }
  }
}
if (bad.length) { console.error(`verify_no_cancelled_tickets: ${bad.length} problem(s)\n  ${bad.slice(0, 30).join('\n  ')}`); process.exit(1); }
console.log(`verify_no_cancelled_tickets: ok (${byUrl.size} cancelled listing(s) checked)`);
