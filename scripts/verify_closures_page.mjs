#!/usr/bin/env node
/**
 * QA build.closures-page (owner 25 Dec 2026): in a town with Closure Watch, /closures/ is built and says something. The weekday-morning runs
 * (closure-watch-morning.yml, moval-closure-watch-morning.yml) deploy even when another check is red, so the one page they exist for has a
 * check of its own: scripts/closures_fault.mjs stops that deploy unless this one is green.
 *
 * The page exists and is no redirect stub, has its H1, a status line (data-closure-status) with words in it, and its CSS.
 * A town whose Worker redirects /closures/ has no such page: skipped.
 *
 * Usage: node scripts/verify_closures_page.mjs <dist-dir> <town_id>
 */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { isGone, resolveStaticGateRedirect } from '../site/server/_shared.ts';

const [dist, town] = process.argv.slice(2);
if (!dist || !town) { console.error('Usage: node scripts/verify_closures_page.mjs <dist-dir> <town_id>'); process.exit(2); }
if (resolveStaticGateRedirect('/closures/', town) || isGone('/closures/', town)) { console.log(`verify_closures_page: ok (${town} has no closures page)`); process.exit(0); }

const file = join(dist, 'closures', 'index.html');
const bad = [];
if (!existsSync(file)) bad.push('/closures/ is not built');
else {
  const html = readFileSync(file, 'utf8');
  const text = (s) => s.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
  if (/<meta http-equiv="refresh"/.test(html)) bad.push('/closures/ is a redirect stub');
  else {
    if (!text(/<h1\b[^>]*>([\s\S]*?)<\/h1>/.exec(html)?.[1] ?? '')) bad.push('/closures/ has no H1');
    if (!text(/<(h\d|p)\b[^>]*\sdata-closure-status\b[^>]*>([\s\S]*?)<\/\1>/.exec(html)?.[2] ?? '')) bad.push('/closures/ has no status line');
    if (!/<style\b|\/_astro\/[^"']+\.css/.test(html)) bad.push('/closures/ has no CSS');
  }
}
if (bad.length) { console.error(bad.join('\n')); console.error(`verify_closures_page: ${bad.length} problem(s) (${town})`); process.exit(1); }
console.log(`verify_closures_page: ok (${town})`);
