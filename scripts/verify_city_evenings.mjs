#!/usr/bin/env node
/**
 * A big city's /tonight/, /this-weekend/ and /whats-on/ in the built dist (owner 23 Dec 2026, Chicago; QA build.city-evenings). For a town with
 * SiteConfig.cityEvenings; another town is skipped. Fails when one of the pages:
 *  - is missing or a redirect stub;
 *  - weighs 100 KB gzipped or more (the owner's limit);
 *  - carries Event JSON-LD (no listing has a page of its own on the site);
 *  - lists a venue's closed night as a show ("Closed for Christmas Holiday");
 *  - prints the library and park programs before the shows of the same day;
 *  - lists a kind of ticket as a show ("... 2 Day Pass", "MVP Court Pass") or writes a venue's former name ("Guaranteed Rate Field").
 * /whats-on/ (owner 25 Dec 2026): its "This weekend" is the front page's own block (same shows, same order) and gives no "~N miles away".
 * /new-year/ in the same town (owner 24 Dec 2026): the same rules, and from Dec 20 to 31 it lists New Year's Eve's shows from 5 PM (section
 * ny-eve) and says where the fireworks are (data-new-year-facts).
 * CITY_TOWNS mirrors site-config.ts; src/lib/city-days.test.ts holds them together.
 *
 * Usage: node scripts/verify_city_evenings.mjs <dist-dir> <town_id> [--today YYYY-MM-DD]
 */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { pathToFileURL } from 'node:url';

export const CITY_TOWNS = ['chicago_il'];
export const PAGES = ['tonight', 'this-weekend', 'whats-on'];
/** Checked by the same rules when it is built (owner 26 Dec 2026): under its threshold there is no page and no link. */
export const OPTIONAL_PAGES = ['live-music'];
export const MAX_GZIP = 100_000;

export function pageProblems(html) {
  const out = [];
  if (/<meta http-equiv="refresh"/.test(html)) return ['is a redirect stub'];
  const gz = gzipSync(html).length;
  const ticket = html.match(/>\s*([^<]*\b(?:\d+|two|three)[- ]day\b[^<]*\bpass\b[^<]*|[^<]*\b(?:court|fan) pass\b[^<]*)</i);
  if (ticket) out.push(`lists a kind of ticket as a show: "${ticket[1].trim()}"`);
  if (/Guaranteed Rate Field/.test(html)) out.push('writes "Guaranteed Rate Field" (now Rate Field)');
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

const weekendTitles = (html) => [...(/<section[^>]*aria-labelledby="sb-this-weekend"[\s\S]*?<\/section>/.exec(html)?.[0] ?? '')
  .matchAll(/class="sb__rt"[^>]*>([^<]*)</g)].map((m) => m[1].trim());

/** /whats-on/ against the front page of the same build. */
export function weekendProblems(whatsOn, front) {
  const out = [];
  if (/~\d+ miles? away/.test(whatsOn)) out.push('gives a distance in miles for a show ("~N miles away")');
  const a = weekendTitles(whatsOn), b = weekendTitles(front);
  if (a.join('|') !== b.join('|')) out.push(`"This weekend" is not the front page's: ${JSON.stringify(a)} against ${JSON.stringify(b)}`);
  return out;
}

/** /new-year/ : pageProblems, plus what the page must hold in its season. `md` = the build day as MM-DD. */
export function newYearProblems(html, md) {
  const out = pageProblems(html);
  if (md < '12-20' || md > '12-31') return out;
  const eve = /<section class="cd"[^>]*aria-labelledby="ny-eve-h"[\s\S]*?<\/section>/.exec(html)?.[0] ?? '';
  if (!eve.includes('Shows and games')) out.push("has no list of New Year's Eve's shows from 5 PM");
  if (!html.includes('data-new-year-facts')) out.push('says nothing about the fireworks (config/new-year/facts.ts has no entry for this season)');
  return out;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [dist, town] = process.argv.slice(2);
  if (!dist || !town) { console.error('Usage: node scripts/verify_city_evenings.mjs <dist-dir> <town_id>'); process.exit(2); }
  if (!CITY_TOWNS.includes(town)) { console.log(`[city-evenings] ${town}: not a cityEvenings town, skipped`); process.exit(0); }
  let bad = 0;
  for (const p of [...PAGES, ...OPTIONAL_PAGES.filter((x) => existsSync(join(dist, x, 'index.html')))]) {
    const file = join(dist, p, 'index.html');
    const problems = existsSync(file) ? pageProblems(readFileSync(file, 'utf8')) : ['is missing'];
    for (const m of problems) { bad++; console.error(`::error::[city-evenings] ${town} /${p}/ ${m}`); }
    if (!problems.length) console.log(`[city-evenings] ok: /${p}/ ${Math.round(gzipSync(readFileSync(file)).length / 1000)} KB gzipped`);
  }
  const [whatsOn, front] = [join(dist, 'whats-on', 'index.html'), join(dist, 'index.html')];
  if (existsSync(whatsOn) && existsSync(front)) {
    for (const m of weekendProblems(readFileSync(whatsOn, 'utf8'), readFileSync(front, 'utf8'))) { bad++; console.error(`::error::[city-evenings] ${town} /whats-on/ ${m}`); }
  }
  const ny = join(dist, 'new-year', 'index.html');
  const at = process.argv.indexOf('--today');
  const today = at > -1 ? process.argv[at + 1] : new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Chicago', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
  const md = today.slice(5);
  const nyProblems = existsSync(ny) ? newYearProblems(readFileSync(ny, 'utf8'), md) : ['is missing'];
  for (const m of nyProblems) { bad++; console.error(`::error::[city-evenings] ${town} /new-year/ ${m}`); }
  if (!nyProblems.length) console.log(`[city-evenings] ok: /new-year/ ${Math.round(gzipSync(readFileSync(ny)).length / 1000)} KB gzipped`);
  process.exit(bad ? 1 : 0);
}
