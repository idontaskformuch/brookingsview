#!/usr/bin/env node
/**
 * QA build.sitemap-not-redirected (owner 20 Dec 2026): no URL in a town's built sitemap may be in the Worker's redirect table for
 * that town (STATIC_GATE_REDIRECTS, resolveStaticGateRedirect) or its gone list (isGone), site/server/_shared.ts. Chicago launched
 * 20 Dec with /facilities/ in the sitemap (batch 1) while the C2-skeleton line '/facilities/' -> '/' 302 was still in the table, so
 * the live URL served the home page. Broomfield /trash-recycling/ was the same defect on 8 Dec. Exits 1 and lists the paths.
 *
 * Usage: node scripts/verify_sitemap_not_redirected.mjs <dist-dir> <town_id>   (town_id defaults to $SITE_CITY)
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { resolveStaticGateRedirect, isGone } from '../site/server/_shared.ts';

const dist = process.argv[2];
const town = process.argv[3] ?? process.env.SITE_CITY;
if (!dist || !town) { console.error('Usage: node scripts/verify_sitemap_not_redirected.mjs <dist-dir> <town_id>'); process.exit(2); }

const files = existsSync(dist) ? readdirSync(dist).filter((f) => /^sitemap-\d+\.xml$/.test(f)) : [];
const paths = [];
for (const f of files) {
  for (const m of readFileSync(join(dist, f), 'utf8').matchAll(/<loc>([^<]+)<\/loc>/g)) paths.push(new URL(m[1]).pathname);
}
const bad = paths.filter((p) => resolveStaticGateRedirect(p, town) || isGone(p, town));
if (bad.length) {
  console.error(`verify_sitemap_not_redirected: ${town} sitemap URLs the Worker redirects or answers gone: ${[...new Set(bad)].sort().join(', ')}`);
  process.exit(1);
}
console.log(`verify_sitemap_not_redirected: ok (${town}, ${paths.length} sitemap URLs)`);
