import { afterEach, describe, expect, it, vi } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { buildNow, buildNowMs, pinnedNowIso, pinnedNowMs } from './build-clock.mjs';

// Multi-authority A5a (owner 2026-12-12): BUILD_NOW pins "now" for the whole build, so two builds of the same data are identical.
describe('build clock', () => {
  afterEach(() => { vi.unstubAllEnvs(); });

  it('unset: the real clock, and no pinned value (SQL falls back to now())', () => {
    vi.stubEnv('BUILD_NOW', '');
    const before = Date.now();
    const got = buildNowMs();
    expect(got).toBeGreaterThanOrEqual(before);
    expect(got).toBeLessThanOrEqual(Date.now());
    expect(pinnedNowMs()).toBeNull();
    expect(pinnedNowIso()).toBeNull();
  });

  it('set: every reader gets the pinned instant', () => {
    vi.stubEnv('BUILD_NOW', '2026-12-12T19:00:00Z');
    expect(buildNow().toISOString()).toBe('2026-12-12T19:00:00.000Z');
    expect(buildNowMs()).toBe(Date.parse('2026-12-12T19:00:00Z'));
    expect(pinnedNowIso()).toBe('2026-12-12T19:00:00.000Z');
  });

  it('buildNow() returns a fresh Date each call (callers may mutate it)', () => {
    vi.stubEnv('BUILD_NOW', '2026-12-12T19:00:00Z');
    const a = buildNow();
    a.setUTCHours(0);
    expect(buildNow().toISOString()).toBe('2026-12-12T19:00:00.000Z');
  });

  it('an unparseable BUILD_NOW fails loudly instead of building for the real clock', () => {
    vi.stubEnv('BUILD_NOW', 'tomorrow');
    expect(() => buildNow()).toThrow(/BUILD_NOW/);
  });
});

describe('the build reads the clock only through build-clock', () => {
  it('every SQL now()/CURRENT_DATE in lib/db.ts is pinned', () => {
    const lines = readFileSync(new URL('./db.ts', import.meta.url), 'utf8').split('\n')
      .filter((l) => !/^\s*(\/\/|\*|\/\*)/.test(l));
    const bare = lines.filter((l) => /\bnow\(\)|\bCURRENT_DATE\b/.test(l.replace(/COALESCE\(\$\{pinnedNowIso\(\)\}::timestamptz(::date)?, (now\(\)|CURRENT_DATE)\)/g, '')));
    expect(bare).toEqual([]);
  });

  it('FRONT_PAGE_NOW is gone: BUILD_NOW is the one way to pin the clock (owner 2026-12-12)', () => {
    const offenders: string[] = [];
    const walk = (dir: URL) => {
      for (const e of readdirSync(dir, { withFileTypes: true })) {
        if (e.isDirectory()) { walk(new URL(`${e.name}/`, dir)); continue; }
        if (!/\.(ts|mjs|astro)$/.test(e.name) || /\.test\./.test(e.name)) continue;
        if (/process\.env\.FRONT_PAGE_NOW/.test(readFileSync(new URL(e.name, dir), 'utf8'))) offenders.push(e.name);
      }
    };
    walk(new URL('../', import.meta.url));
    expect(offenders).toEqual([]);
  });

  it('astro.config.mjs and server-side lib files have no bare new Date() / Date.now()', () => {
    // Browser-only modules keep the real clock; Ticketmaster's rate limiter and retry wait measure elapsed time, not "now".
    const CLIENT_OR_TIMING = new Set([
      'build-clock.mjs', 'election-swap.ts', 'election-banner.ts', 'live-weather.ts', 'sport-phase-dom.ts', 'today-buckets.ts',
      'tonight-cards-client.ts', 'met-warnings-client.ts', // today-instants.ts runs at build time: no longer here (owner 2026-12-16)
    ]);
    const files = readdirSync(new URL('.', import.meta.url)).filter((f) => /\.(ts|mjs)$/.test(f) && !/\.test\.|\.d\.m?ts$/.test(f) && !CLIENT_OR_TIMING.has(f));
    const offenders: string[] = [];
    const scan = (label: string, text: string) => text.split('\n').forEach((l, i) => {
      if (/^\s*(\/\/|\*|\/\*)/.test(l)) return;
      if (/const now = Date\.now\(\);|retryDelayMs\(/.test(l) && label === 'ticketmaster.ts') return;
      if (/\bnew Date\(\)|\bDate\.now\(\)/.test(l)) offenders.push(`${label}:${i + 1}`);
    });
    for (const f of files) scan(f, readFileSync(new URL(`./${f}`, import.meta.url), 'utf8'));
    scan('astro.config.mjs', readFileSync(new URL('../../astro.config.mjs', import.meta.url), 'utf8'));
    expect(offenders).toEqual([]);
  });
});
