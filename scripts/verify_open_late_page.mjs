#!/usr/bin/env node
/**
 * QA build.open-late-page (owner 22 Dec 2026): /open-late/ is either a real page or not there at all.
 *  - built: it lists at least one place and is no redirect stub;
 *  - not built (no OpenStreetMap snapshot, or one older than 14 days): no built page, sitemap or llms.txt mentions /open-late;
 *  - either way the Worker has no redirect row for it, which would hide a real page (Moreno Valley had one until 22 Dec 2026).
 *  - QA build.open-late-words (owner 26 Dec 2026): never "until 12 AM"/"until 00:00" (open 24 hours, or midnight in words), never "Licensed until";
 *    Chicago's page has both lists, the law in one line and the days the lists were read.
 * Before: an expired snapshot made it a redirect stub, build.stub-redirects went red, and no deploy ran until Overpass answered.
 *
 * Usage: node scripts/verify_open_late_page.mjs <dist-dir> <town_id>
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { resolveStaticGateRedirect } from '../site/server/_shared.ts';

const [dist, town] = process.argv.slice(2);
if (!dist || !town) { console.error('Usage: node scripts/verify_open_late_page.mjs <dist-dir> <town_id>'); process.exit(2); }

function* textFiles(dir) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, entry.name);
    if (entry.isDirectory()) yield* textFiles(p);
    else if (/\.(html|xml|txt)$/.test(entry.name)) yield p;
  }
}

const bad = [];
if (resolveStaticGateRedirect('/open-late/', town)) bad.push(`the Worker redirects /open-late/ for ${town} (site/server/_shared.ts): the page can never be seen`);
const page = join(dist, 'open-late', 'index.html');
const built = existsSync(page);
if (built) {
  const html = readFileSync(page, 'utf8');
  if (/<meta http-equiv="refresh"/.test(html)) bad.push('/open-late/ is a redirect stub: leave the page unbuilt instead (pages/[openlate].astro getStaticPaths)');
  else if (!/class="ol-name"/.test(html)) bad.push('/open-late/ is built without a single place');
  else {
    const text = html.replace(/<(script|style)\b[\s\S]*?<\/\1>/g, ' ').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
    const word = /until 12 AM|until 00:00|licensed until/i.exec(text);
    if (word) bad.push(`/open-late/ says "${word[0]}"`);
    if (town === 'chicago_il') {
      for (const id of ['four-am', 'after-midnight']) if (!html.includes(`id="${id}"`)) bad.push(`/open-late/ has no list "${id}"`);
      if (!text.includes('Most bars close at 2 AM, Sat 3 AM.')) bad.push('/open-late/ does not say when bars close');
      if ((text.match(/read [A-Z][a-z]+ \d{1,2}, \d{4}/g) ?? []).length < 2) bad.push('/open-late/ does not say when its lists were read');
    }
  }
} else {
  for (const file of textFiles(dist)) {
    if (/\/open-late\b/.test(readFileSync(file, 'utf8'))) bad.push(`/${relative(dist, file).split(sep).join('/')} mentions /open-late/, which is not built`);
  }
}
if (bad.length) { console.error(`verify_open_late_page: ${bad.length} problem(s) (${town})\n  ${bad.slice(0, 30).join('\n  ')}`); process.exit(1); }
console.log(`verify_open_late_page: ok (${town}, ${built ? 'built' : 'not built, nothing mentions it'})`);
