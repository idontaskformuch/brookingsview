#!/usr/bin/env node
/**
 * QA build.nav-links (Broomfield AdSense plan F3, 2026-11-12): every link in the main menu ("Sections") and the footer ("All sections",
 * "About this site") goes to a page that is built, is not a redirect stub and does not carry noindex. Runs for the towns in
 * NAV_ONLY_INDEXABLE_TOWNS (site/src/lib/nav-prune.mjs); NAV_ALWAYS (/today/) may be noindex but must be linked from the menu and
 * the footer, in every town (owner 25 Dec 2026). In the other towns a link may lead to a noindex page.
 * Every town (owner 1 Jan 2027): no such link is one the Worker redirects or answers gone (site/server/_shared.ts). Manchester's
 * menu linked /sports/, which was built, while the Worker still sent it to the front page.
 *
 * Usage: node scripts/verify_nav_links.mjs <dist-dir> <town_id>
 */
import fs from 'node:fs';
import path from 'node:path';
import { NAV_ALWAYS, NAV_ONLY_INDEXABLE_TOWNS, distReader, navPaths } from '../site/src/lib/nav-prune.mjs';
import { isGone, resolveStaticGateRedirect, resolveWhatsOnDetailRedirect } from '../site/server/_shared.ts';

const [distDir, townId] = process.argv.slice(2);
if (!distDir || !townId) {
  console.error('Usage: node scripts/verify_nav_links.mjs <dist-dir> <town_id>');
  process.exit(2);
}
// Every town: the front page's menu and footer both link the pages of NAV_ALWAYS.
const home = fs.readFileSync(path.join(distDir, 'index.html'), 'utf8');
let unlinked = 0;
for (const label of ['Sections', 'All sections']) {
  const open = home.indexOf(`aria-label="${label}"`);
  const region = open === -1 ? '' : home.slice(open, home.indexOf('</nav>', open));
  for (const href of NAV_ALWAYS) {
    if (region.includes(`href="${href}"`)) continue;
    unlinked++;
    console.error(`[nav-links] ${townId}: ${href} (not linked) in "${label}" on /`);
  }
}
const onlyIndexable = NAV_ONLY_INDEXABLE_TOWNS.has(townId);
const readPage = distReader(distDir);
const REFRESH_RE = /<meta\s+http-equiv=["']refresh["']/i;
const NOINDEX_RE = /<meta\s+name="robots"\s+content="noindex/i;

/** Why a site path is not a valid nav target, or null. Unlike nav-prune, a redirect stub is itself a failure here. */
function problem(pathname) {
  const html = readPage(pathname);
  if (html === null) return 'missing';
  if (REFRESH_RE.test(html)) return 'redirect stub';
  if (onlyIndexable && NOINDEX_RE.test(html) && !NAV_ALWAYS.has(pathname)) return 'noindex';
  if (isGone(pathname, townId)) return 'answered 410 by the Worker';
  const to = resolveWhatsOnDetailRedirect(pathname) ?? resolveStaticGateRedirect(pathname, townId)?.to;
  if (to) return `sent to ${to} by the Worker`;
  return null;
}

const files = fs.readdirSync(distDir, { withFileTypes: true, recursive: true })
  .filter((e) => e.isFile() && e.name.endsWith('.html'))
  .map((e) => path.join(e.parentPath ?? e.path, e.name));

const failures = new Map(); // href -> { reason, nav, example page }
const checked = new Set();
for (const file of files) {
  const html = fs.readFileSync(file, 'utf8');
  for (const [pathname, label] of navPaths(html)) {
    checked.add(pathname);
    if (failures.has(pathname)) continue;
    const why = problem(pathname);
    if (why) failures.set(pathname, { why, label, page: '/' + path.relative(distDir, file).split(path.sep).join('/') });
  }
}

if (checked.size === 0) {
  console.error(`[nav-links] ${townId}: no menu or footer links found in ${distDir} -- markup changed?`);
  process.exit(1);
}
for (const [href, f] of failures) console.error(`[nav-links] ${townId}: ${href} (${f.why}) in "${f.label}", e.g. on ${f.page}`);
console.log(`[nav-links] ${townId}: ${checked.size} menu/footer target(s), ${failures.size} failing`);
process.exit(failures.size + unlinked ? 1 : 0);
