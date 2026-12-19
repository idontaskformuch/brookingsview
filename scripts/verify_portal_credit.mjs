#!/usr/bin/env node
/**
 * City of Chicago Data Portal terms on the built pages (owner 18 Dec 2026, .claude/specs/chicago-a9-plan.md "Data Portal decision";
 * QA build.portal-disclaimer-and-credit). Reads a town's real dist/ and fails when:
 *  - one of the town's portal event sources runs (configs/<town>.json: events enabled, not paused, the sub-source not paused) and a page
 *    lacks the City's disclaimer, verbatim (site/src/lib/data-portal.ts prints it in the footer of every page);
 *  - a page links an event page of a portal publisher (www.chicagoparkdistrict.com/events/..., chipublib.bibliocommons.com/events/...)
 *    without the disclaimer, or without a data-portal-credit element linking that same page (the per-event attribution).
 * PORTAL_KINDS / PORTAL_EVENT_LINK mirror lib/data-portal.ts PORTAL_SOURCES; tests/test_verify_portal_credit.py holds them together.
 *
 * Usage: node scripts/verify_portal_credit.mjs <dist-dir> <town_id>
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

export const PORTAL_PLACE_DATASETS = [['https://data.cityofchicago.org/d/x8fc-8rcq', 'Chicago Public Library']];
export const PORTAL_KINDS = ['cpd_portal_events', 'cpl_portal_events'];
export const PORTAL_EVENT_LINK =
  /href="(https?:\/\/(?:(?:[a-z0-9-]+\.)*chicagoparkdistrict\.com|chipublib\.bibliocommons\.com)\/events\/[^"]+)"/gi;
export const DISCLAIMER = 'This site provides applications using data that has been modified for use from its original source, '
  + 'www.cityofchicago.org, the official website of the City of Chicago. The City of Chicago makes no claims as to the content, '
  + 'accuracy, timeliness, or completeness of any of the data provided at this site.';

export function portalRuns(config) {
  const block = config?.data_sources?.events;
  if (!block || block.enabled !== true || block.paused) return false;
  return (block.sources ?? []).some((s) => s && !s.paused && PORTAL_KINDS.includes(s.kind));
}

// Astro's redirect stub for a section the town does not build (Astro.redirect('/'); the Worker redirects it, verify_stub_redirects.mjs):
// no layout, no data, so no footer. Same pattern as verify_stub_redirects.mjs.
const STUB = /<meta http-equiv="refresh" content="\d+;url=\/">/;

/** Problems on one page's HTML. */
export function pageProblems(html, mustHaveDisclaimer) {
  const out = [];
  if (STUB.test(html) && !PORTAL_EVENT_LINK.test(html)) return out;
  PORTAL_EVENT_LINK.lastIndex = 0;
  const hasDisclaimer = html.includes(DISCLAIMER);
  if (mustHaveDisclaimer && !hasDisclaimer) out.push('no City Data Portal disclaimer');
  const links = new Set([...html.matchAll(PORTAL_EVENT_LINK)].map((m) => m[1]));
  if (links.size > 0 && !hasDisclaimer) out.push('links a portal event page but has no City Data Portal disclaimer');
  const credited = new Set();
  for (const m of html.matchAll(/data-portal-credit[^>]*>[^<]*<a href="([^"]+)"/g)) credited.add(m[1]);
  for (const url of links) if (!credited.has(url)) out.push(`links ${url} without the "${creditName(url)}" credit`);
  // A portal place dataset (CPL branches x8fc-8rcq, owner 19 Dec; lib/data-portal.ts PORTAL_PLACE_DATASETS) is shown only inside the
  // linked publisher credit: "Chicago Public Library, via the City of Chicago Data Portal".
  for (const [ds, name] of PORTAL_PLACE_DATASETS) {
    if (!html.includes(`href="${ds}"`)) continue;
    const ok = new RegExp(`data-portal-credit[^>]*><a href="[^"]+"[^>]*>${name}</a>, via the <a href="${ds.replace(/[.]/g, '\\.')}"`).test(html);
    if (!ok) out.push(`links ${ds} without the linked "${name}" credit`);
  }
  return out;
}

function creditName(url) {
  return /chipublib\.bibliocommons\.com/i.test(url) ? 'Chicago Public Library' : 'Chicago Park District';
}

function htmlFiles(dir) {
  const out = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...htmlFiles(p));
    else if (name.endsWith('.html')) out.push(p);
  }
  return out;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const [dist, town] = process.argv.slice(2);
  if (!dist || !town) { console.error('Usage: node scripts/verify_portal_credit.mjs <dist-dir> <town_id>'); process.exit(2); }
  const root = join(dirname(fileURLToPath(import.meta.url)), '..');
  const config = JSON.parse(readFileSync(join(root, 'configs', `${town}.json`), 'utf8'));
  const must = portalRuns(config);
  const bad = [];
  for (const f of htmlFiles(dist)) {
    for (const p of pageProblems(readFileSync(f, 'utf8'), must)) bad.push(`/${relative(dist, f).replace(/\\/g, '/')}: ${p}`);
  }
  if (bad.length > 0) {
    console.error(`verify_portal_credit (${town}): ${bad.length} problem(s)\n  ${bad.slice(0, 40).join('\n  ')}`);
    process.exit(1);
  }
  console.log(`verify_portal_credit (${town}): ok${must ? ' (portal source runs: disclaimer on every page)' : ''}`);
}
