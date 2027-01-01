#!/usr/bin/env node
/**
 * QA web.nav-routes (owner 1 Jan 2027): asks a live site for every link in its menu and footer, one at a time, and never follows a
 * redirect: each must answer 200 at its own address. Part of run.mjs (qa-daily); by hand after a deploy:
 *
 *   node qa/web/nav-routes.mjs <town_id> [<town_id> ...]     (no town: every town in configs/). Exit 1 when a link does not.
 */
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { navPaths } from '../../site/src/lib/nav-prune.mjs';
import { navRouteFindings } from './checks.mjs';

/** One address, no redirect followed; one more try after a network error. */
async function ask(url, headers) {
  for (let attempt = 1; ; attempt++) {
    try {
      return await fetch(url, { headers, redirect: 'manual', signal: AbortSignal.timeout(20000) });
    } catch (e) {
      if (attempt === 2) return { status: `no answer (${e.name})`, headers: new Headers(), text: async () => '', body: null };
      await new Promise((r) => setTimeout(r, 3000));
    }
  }
}

export async function readNavRoutes(base, headers) {
  const front = await ask(`${base}/`, headers);
  const answers = [];
  if (front.status !== 200) return { home: front.status, answers };
  for (const [path, label] of navPaths(await front.text())) {
    const r = await ask(`${base}${path}`, headers);
    await r.body?.cancel();
    answers.push({ path, label, status: r.status, location: r.headers.get('location') });
  }
  return { home: 200, answers };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const configs = resolve(dirname(fileURLToPath(import.meta.url)), '../../configs');
  const towns = process.argv.length > 2 ? process.argv.slice(2) : readdirSync(configs).filter((f) => f.endsWith('.json')).map((f) => f.slice(0, -5));
  let bad = 0;
  for (const town of towns) {
    const base = `https://${JSON.parse(readFileSync(resolve(configs, `${town}.json`), 'utf8')).domain}`;
    const bypass = process.env.QA_BYPASS_TOKEN;
    const read = await readNavRoutes(base, { 'user-agent': `ViewMediaQA/1.0 (+${base}/contact)`, ...(bypass ? { 'x-qa-bypass': bypass } : {}) });
    const found = navRouteFindings(town, base, read);
    bad += found.length;
    console.log(`[nav-routes] ${town}: ${read.answers.length} menu and footer links, ${found.length} failing`);
    for (const f of found) console.error(`[nav-routes] ${town}: ${f.path} ${f.message}`);
  }
  process.exit(bad ? 1 : 0);
}
