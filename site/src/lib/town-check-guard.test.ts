/** Multi-authority A5d (owner 12 dec): what a town builds or says is config (SiteConfig.townPages, university, content, ...),
 *  never a `townId === '<town>'` check in the code. This fails on any new one in site/src (tests excepted) or astro.config.mjs.
 *  Data keyed by town id (Record<townId, ...>) is fine: it is a lookup, not a check. site-config.ts is where the towns are
 *  defined, so it is the one file allowed to name them in a comparison. */
import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const SITE = fileURLToPath(new URL('../..', import.meta.url));
const ID = String.raw`(?:townId|TOWN_ID|town_id|cityId)`;
const TOWN = String.raw`['"\`](?:brookings_sd|moreno_valley_ca|broomfield_co|glasgow)['"\`]`;
const CHECK = new RegExp(String.raw`(?:\b${ID}\s*[!=]==?\s*['"\`])|(?:${TOWN}\s*[!=]==?\s*(?:[\w.]+\.)?${ID}\b)`);
const EXEMPT_FILES = new Set(['src/lib/site-config.ts']);
// Dead variable, deleted in its own commit after A5 (owner 12 dec, item 4: "delete the unused isBrookings").
const ALLOWED = new Set(["src/pages/events.astro: const isBrookings = siteConfig.townId === 'brookings_sd';"]);

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) return name === 'node_modules' ? [] : files(p);
    return /\.(ts|mts|mjs|js|astro)$/.test(name) && !/\.test\.|\.d\.(m?)ts$/.test(name) ? [p] : [];
  });
}

const isComment = (line: string) => /^\s*(\/\/|\/?\*)/.test(line);

describe('no hardcoded town checks (A5d)', () => {
  it('finds the pattern it is meant to find', () => {
    for (const s of ["if (siteConfig.townId !== 'brookings_sd') {", 'TOWN_ID === "glasgow"', "'moreno_valley_ca' === c.townId", 'town_id == "x"']) {
      expect(CHECK.test(s), s).toBe(true);
    }
    for (const s of ["CHRISTMAS_EVENTS[townId] ?? []", "ALL_CONFIGS.find((c) => c.townId === townId)", "townId: 'brookings_sd',"]) {
      expect(CHECK.test(s), s).toBe(false);
    }
  });

  it('site/src and astro.config.mjs compare no town id with a literal', () => {
    const hits: string[] = [];
    for (const f of [...files(join(SITE, 'src')), join(SITE, 'astro.config.mjs')]) {
      const rel = relative(SITE, f).split(sep).join('/');
      if (EXEMPT_FILES.has(rel)) continue;
      readFileSync(f, 'utf8').split('\n').forEach((line, i) => {
        if (isComment(line) || !CHECK.test(line)) return;
        const key = `${rel}: ${line.trim()}`;
        if (!ALLOWED.has(key)) hits.push(`${rel}:${i + 1}: ${line.trim()}`);
      });
    }
    expect(hits, 'use SiteConfig (townPages/hasTownPage, university, content, a feature flag) instead').toEqual([]);
  });

  it('the allowlist has no stale entries', () => {
    for (const key of ALLOWED) {
      const [rel, line] = key.split(': ', 2);
      expect(readFileSync(join(SITE, rel), 'utf8').split('\n').some((l) => l.trim() === line), key).toBe(true);
    }
  });
});
