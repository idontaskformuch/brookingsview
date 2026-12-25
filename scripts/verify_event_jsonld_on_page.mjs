#!/usr/bin/env node
/**
 * QA build.event-jsonld-on-page (owner 25 Dec 2026): a page's Event list in the JSON-LD holds only events the reader can see on that page.
 * Found on /this-weekend/: the shows outside the town were marked up and never printed.
 *
 * Every Event inside an ItemList, on every page, must be on the page: a link to the Event's own url, or, when the Event has no page or
 * ticket link of its own (its url is the page itself), its name in the text. A block the build hides (<section hidden>: a day that is over)
 * does not count as on the page; a closed <details> does.
 *
 * Usage: node scripts/verify_event_jsonld_on_page.mjs <dist-dir>
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';

const dist = process.argv[2];
if (!dist || !existsSync(dist)) { console.error('Usage: node scripts/verify_event_jsonld_on_page.mjs <dist-dir>'); process.exit(2); }

function* pages(dir) {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) yield* pages(p);
    else if (e.name.endsWith('.html')) yield p;
  }
}
const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
const plain = (s) => s.replace(/&(?:#(\d+)|#x([0-9a-f]+)|([a-z]+));/gi, (all, d, h, n) => (d ? String.fromCodePoint(Number(d)) : h ? String.fromCodePoint(parseInt(h, 16)) : ENTITIES[n.toLowerCase()] ?? all));
const words = (s) => s.normalize('NFKD').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
/** The same address with or without its host: the page links "/s/x/", the JSON-LD says "https://<town>/s/x/". */
const forms = (u, base) => { try { const x = new URL(u, base); return x.origin === new URL(base).origin ? x.pathname : x.href; } catch { return u; } };

/** The html without every <section hidden>, nested sections included. */
export function withoutHiddenSections(html) {
  let out = '', depth = 0, from = 0;
  for (const m of html.matchAll(/<section\b([^>]*)>|<\/section>/g)) {
    if (m[0] === '</section>') {
      if (depth > 0 && --depth === 0) from = m.index + m[0].length;
    } else if (depth > 0) depth++;
    else if (/\shidden(?:[\s=]|$)/.test(m[1])) { out += html.slice(from, m.index); depth = 1; }
  }
  return depth > 0 ? out : out + html.slice(from);
}

function* listedEvents(node, inList = false) {
  if (Array.isArray(node)) { for (const n of node) yield* listedEvents(n, inList); return; }
  if (!node || typeof node !== 'object') return;
  if (inList && node['@type'] === 'Event') { yield node; return; }
  for (const v of Object.values(node)) yield* listedEvents(v, inList || node['@type'] === 'ItemList');
}

const bad = [];
let checked = 0, withEvents = 0;
for (const p of pages(dist)) {
  const html = readFileSync(p, 'utf8');
  const events = [];
  for (const m of html.matchAll(/<script type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/g)) {
    try { events.push(...listedEvents(JSON.parse(m[1]))); } catch { /* another check's business */ }
  }
  if (events.length === 0) continue;
  withEvents++;
  const name = `/${relative(dist, p).split(sep).join('/').replace(/index\.html$/, '')}`;
  const canonical = /<link rel="canonical" href="([^"]+)"/.exec(html)?.[1] ?? `https://town.invalid${name}`;
  const body = withoutHiddenSections(html.replace(/^[\s\S]*?<body\b/, '<body').replace(/<(script|style|template)\b[\s\S]*?<\/\1>/g, ' '));
  const links = new Set([...body.matchAll(/<a\b[^>]*?\shref="([^"]+)"/g)].map((m) => forms(plain(m[1]), canonical)));
  const text = ` ${words(plain(body.replace(/<[^>]+>/g, ' ')))} `;
  for (const e of events) {
    checked++;
    const url = e.url ? forms(e.url, canonical) : null;
    const own = url && url.split('#')[0] !== forms(canonical, canonical);
    if (own ? !links.has(url) : !text.includes(` ${words(e.name ?? '')} `)) bad.push(`${name}: "${e.name}" (${e.startDate}) is in the JSON-LD and not on the page`);
  }
}
if (bad.length) { console.error(`verify_event_jsonld_on_page: ${bad.length} problem(s)\n  ${bad.slice(0, 40).join('\n  ')}`); process.exit(1); }
console.log(`verify_event_jsonld_on_page: ok (${checked} event(s) on ${withEvents} page(s))`);
