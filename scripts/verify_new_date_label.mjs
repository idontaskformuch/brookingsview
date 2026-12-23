#!/usr/bin/env node
/**
 * QA build.new-date-label (owner 23 Dec 2026): an event Ticketmaster has moved says so wherever it is listed.
 *  - every row or card that links its ticket page carries the words "New date";
 *  - its Event in the JSON-LD has eventStatus EventRescheduled, never EventScheduled.
 * The build writes the moved listings as {"rescheduled": [...]} to TM_HORIZON_FILE (site/src/lib/ticketmaster.ts reportStatuses).
 * No file, or no such line = nothing to check: ok.
 *
 * Usage: node scripts/verify_new_date_label.mjs <dist-dir> <horizon-file>
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';

const [dist, file] = process.argv.slice(2);
if (!dist) { console.error('Usage: node scripts/verify_new_date_label.mjs <dist-dir> <horizon-file>'); process.exit(2); }
const moved = new Map();
if (file && existsSync(file)) {
  for (const line of readFileSync(file, 'utf8').split(/\r?\n/)) {
    if (line.trim()) for (const l of JSON.parse(line).rescheduled ?? []) if (l.url) moved.set(l.url, l);
  }
}
function* pages(dir) {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) yield* pages(p);
    else if (e.name.endsWith('.html')) yield p;
  }
}
const plain = (u) => u.replace(/&#38;|&amp;/g, '&');

/** The row or card around position `at`: from the nearest <li or <article before it to the first closing tag of that kind after it. */
export function rowAround(html, at) {
  const li = html.lastIndexOf('<li', at), art = html.lastIndexOf('<article', at);
  const [start, close] = art > li ? [art, '</article>'] : [li, '</li>'];
  const end = html.indexOf(close, at);
  return html.slice(Math.max(0, start), end < 0 ? at + 600 : end);
}

function* events(node) {
  if (Array.isArray(node)) { for (const n of node) yield* events(n); return; }
  if (!node || typeof node !== 'object') return;
  if (node['@type'] === 'Event') yield node;
  for (const v of Object.values(node)) yield* events(v);
}

const bad = [];
let seen = 0;
if (moved.size > 0) {
  for (const p of pages(dist)) {
    const html = readFileSync(p, 'utf8');
    const name = `/${relative(dist, p).split(sep).join('/')}`;
    for (const m of html.matchAll(/<a\b[^>]*\shref="([^"]+)"/g)) {
      const l = moved.get(plain(m[1]));
      if (!l) continue;
      seen++;
      if (!/New date/.test(rowAround(html, m.index))) bad.push(`${name}: "${l.name}" (${l.date}) is listed without "New date"`);
    }
    for (const m of html.matchAll(/<script type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/g)) {
      let data; try { data = JSON.parse(m[1]); } catch { continue; }
      for (const e of events(data)) {
        const l = moved.get(e.url);
        if (l && e.eventStatus !== 'https://schema.org/EventRescheduled') bad.push(`${name}: JSON-LD of "${l.name}" says ${e.eventStatus}`);
      }
    }
  }
}
if (bad.length) { console.error(`verify_new_date_label: ${bad.length} problem(s)\n  ${[...new Set(bad)].slice(0, 30).join('\n  ')}`); process.exit(1); }
console.log(`verify_new_date_label: ok (${moved.size} moved listing(s), ${seen} link(s) checked)`);
