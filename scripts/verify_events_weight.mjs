#!/usr/bin/env node
/**
 * QA build.events-page-weight (owner 19 Dec 2026, fifth message (2)): /events/ in Chicago was 1,205 KB (about 900 rows, 30 days of
 * Park District + CPL listings under "Further out"). The page lists the next 7 days in full; with siteConfig.eventsWeekPages the later
 * days are on /events/week/<iso-week>/ pages, linked from /events/.
 *
 * Size (owner 19 Dec 2026, sixth message: the 300 KB raw target was the wrong measure): what a reader downloads is the gzipped page,
 * so the limit is MAX_GZIP_KB gzipped, with MAX_RAW_KB raw as a backstop (the browser still parses the raw HTML).
 *
 * Checks, per built town:
 *   1. dist/events/index.html is at most MAX_GZIP_KB (100 KB) gzipped and at most MAX_RAW_KB (650 KB) raw.
 *   2. Every /events/week/<w>/ page is noindex and linked from /events/ (a page nobody can reach, or one that reaches the index, fails).
 *   3. Every /events/week/<w>/ link on /events/ has a built page.
 *
 * Usage: node scripts/verify_events_weight.mjs <dist-dir>
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';

export const MAX_GZIP_KB = 100;
export const MAX_RAW_KB = 650;
// Test-only override (tests/test_verify_events_weight.py): real rows repeated compress far better than a real page, so the gzip
// branch is tested against a lower limit. The battery never sets it.
const gzipLimit = Number(process.env.EVENTS_WEIGHT_TEST_MAX_GZIP_KB) || MAX_GZIP_KB;

const dist = process.argv[2];
if (!dist) { console.error('Usage: node scripts/verify_events_weight.mjs <dist-dir>'); process.exit(2); }

const fails = [];
const eventsFile = join(dist, 'events', 'index.html');
if (!existsSync(eventsFile)) {
  console.log('events-weight: no /events/ page in this build, nothing to check');
  process.exit(0);
}
const buf = readFileSync(eventsFile);
const kb = buf.length / 1024;
const gzKb = gzipSync(buf, { level: 9 }).length / 1024;
const fix = '(later days belong on /events/week/<w>/: siteConfig.eventsWeekPages)';
if (gzKb > gzipLimit) fails.push(`/events/ is ${gzKb.toFixed(0)} KB gzipped, over ${gzipLimit} KB ${fix}`);
if (kb > MAX_RAW_KB) fails.push(`/events/ is ${kb.toFixed(0)} KB raw, over ${MAX_RAW_KB} KB ${fix}`);

const html = buf.toString('utf8');
const linked = new Set([...html.matchAll(/href="\/events\/week\/([^"/]+)\/"/g)].map((m) => m[1]));
const weekDir = join(dist, 'events', 'week');
const built = existsSync(weekDir) ? readdirSync(weekDir).filter((d) => existsSync(join(weekDir, d, 'index.html'))) : [];
for (const w of built) {
  const page = readFileSync(join(weekDir, w, 'index.html'), 'utf8');
  if (!/<meta name="robots" content="[^"]*noindex/.test(page)) fails.push(`/events/week/${w}/ is not noindex`);
  if (!linked.has(w)) fails.push(`/events/week/${w}/ is built but not linked from /events/`);
}
for (const w of linked) if (!built.includes(w)) fails.push(`/events/ links /events/week/${w}/, which is not built`);

if (fails.length) {
  for (const f of fails) console.error(`events-weight: FAIL ${f}`);
  process.exit(1);
}
console.log(`events-weight: OK /events/ ${kb.toFixed(0)} KB raw, ${gzKb.toFixed(0)} KB gzipped, ${built.length} week page(s), all noindex and linked`);
