/** QA for the built sports hub (spec .claude/specs/sports-deep-phase3-draft-2026-11-15.md section 4; S6, owner 2026-12-04). Reads
 *  dist/sports/index.html and dist/sports/<team>/index.html when they carry hub rows (a town that builds no hub passes trivially):
 *   - every row (data-hub-row) has a source link (data-hub-source with an http(s) href);
 *   - no home game at a venue missing from sports.venues (data-venue-unknown): its town is unknown, so the page cannot show it;
 *   - a page that shows a distance (data-distance) carries the OpenStreetMap credit (data-osm-credit);
 *   - no link on a hub page is a deep link into a domain the spec allows only as a home page (sports-hub-gate.mjs);
 *   - no export or feed in dist (.xml .ics .json .txt .rss .atom .csv) holds "sportmonks" or the title of a row the hub shows from
 *     Sportmonks (data-sportmonks): its terms forbid passing the data on.
 *  The sitemap/noindex-disjoint check for /sports/* is scripts/verify_sitemap_noindex_disjoint.mjs (every page). */
import fs from 'node:fs';
import path from 'node:path';
import { isForbiddenDeepLink } from './sports-hub-gate.mjs';

const EXPORT_EXT = new Set(['.xml', '.ics', '.json', '.txt', '.rss', '.atom', '.csv']);

function* walk(dir) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) yield* walk(p);
    else yield p;
  }
}

function hubPages(root) {
  const dir = path.join(root, 'sports');
  if (!fs.existsSync(dir)) return [];
  const files = [path.join(dir, 'index.html'), ...fs.readdirSync(dir, { withFileTypes: true })
    .filter((e) => e.isDirectory()).map((e) => path.join(dir, e.name, 'index.html'))];
  return files.filter((f) => fs.existsSync(f)).map((f) => ({ rel: path.relative(root, f).replace(/\\/g, '/'), html: fs.readFileSync(f, 'utf8') }))
    .filter((p) => p.html.includes('data-hub-row'));
}

const attr = (tag, name) => new RegExp(`\\s${name}(?:="([^"]*)")?[\\s>]`).exec(tag);
const unescape = (s) => s.replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');

export function sportsHubProblems(root) {
  const problems = [];
  const sportmonksTitles = new Set();
  for (const { rel, html } of hubPages(root)) {
    for (const m of html.matchAll(/<(li|article)\b([^>]*\sdata-hub-row[^>]*)>([\s\S]*?)<\/\1>/g)) {
      const open = `<${m[1]}${m[2]}>`;
      const body = m[3];
      if (!/<a\b[^>]*\sdata-hub-source[^>]*\shref="https?:\/\/[^"]+"|<a\b[^>]*\shref="https?:\/\/[^"]+"[^>]*\sdata-hub-source/.test(body)) {
        problems.push(`${rel}: a row without a source link: ${body.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80)}`);
      }
      const unknown = attr(open, 'data-venue-unknown');
      if (unknown) problems.push(`${rel}: home venue "${unescape(unknown[1] ?? '')}" is not in sports.venues (no town): add it to the town's config`);
      const sm = attr(open, 'data-sportmonks');
      if (sm && sm[1]) sportmonksTitles.add(unescape(sm[1]));
    }
    if (/\sdata-distance[\s>="]/.test(html) && !/\sdata-osm-credit[\s>="]/.test(html)) problems.push(`${rel}: shows a distance without the OpenStreetMap credit`);
    for (const h of html.matchAll(/<a\b[^>]*\shref="([^"]+)"/g)) {
      const href = unescape(h[1]);
      if (isForbiddenDeepLink(href)) problems.push(`${rel}: deep link into a home-page-only domain: ${href}`);
    }
  }
  if (sportmonksTitles.size || hubPages(root).length) {
    for (const file of walk(root)) {
      if (!EXPORT_EXT.has(path.extname(file).toLowerCase())) continue;
      const text = fs.readFileSync(file, 'utf8');
      const rel = path.relative(root, file).replace(/\\/g, '/');
      if (/sportmonks/i.test(text)) problems.push(`${rel}: an export holds "sportmonks"`);
      for (const t of sportmonksTitles) if (text.includes(t)) problems.push(`${rel}: an export holds a Sportmonks row ("${t}")`);
    }
  }
  return problems;
}
