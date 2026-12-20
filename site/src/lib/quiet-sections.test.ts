import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { ALL_CONFIGS } from './site-config';
import { enabledSections } from './nav-sections';

const PAGE: Record<string, string> = { traffic: '/traffic/', events: '/events/', workplace: '/workplace-watch/', jobs: '/jobs/', vail: '/vail-resorts/' };

describe('quiet sections (reachable, noindex, out of the nav and the sitemap)', () => {
  it('the sitemap mirror in astro.config.mjs lists exactly the towns quiet sections', () => {
    const cfg = readFileSync(new URL('../../astro.config.mjs', import.meta.url), 'utf8');
    const m = cfg.match(/const QUIET_PAGES = (\{[^}]*\});/);
    expect(m).not.toBeNull();
    const mirror = Function(`return ${m![1]}`)() as Record<string, string[]>;
    for (const c of ALL_CONFIGS) {
      const expected = (c.quietSections ?? []).map((id) => PAGE[id]).sort();
      expect((mirror[c.townId] ?? []).slice().sort()).toEqual(expected);
    }
  });
  it('a quiet section is not in the nav or the footer', () => {
    for (const c of ALL_CONFIGS) {
      const ids = enabledSections(c).map((s) => s.id);
      for (const q of c.quietSections ?? []) expect(ids).not.toContain(q);
    }
  });
  it('the pages the owner named are quiet today; /events/ is quiet nowhere (owner 20 Dec 2026: lib/events-index-verdict.ts decides)', () => {
    const by = Object.fromEntries(ALL_CONFIGS.map((c) => [c.townId, c.quietSections ?? []]));
    expect(by.brookings_sd).toContain('traffic');
    for (const c of ALL_CONFIGS) expect(c.quietSections ?? [], c.townId).not.toContain('events');
  });
  it('Broomfield: Jobs (quiet since owner B3, 2026-11-11) is gone with Adzuna (owner 4 dec (1)); Vail Resorts and Worker Pulse are gone (A3)', () => {
    const broomfield = ALL_CONFIGS.find((c) => c.townId === 'broomfield_co')!;
    expect(broomfield.quietSections ?? []).not.toContain('jobs');
    expect(broomfield.hasWorkplaceWatch).toBeFalsy();
    const hrefs = enabledSections(broomfield).map((s) => s.href);
    expect(hrefs).not.toContain('/jobs/');
    expect(hrefs).not.toContain('/vail-resorts/');
    expect(hrefs).not.toContain('/workplace-watch/');
  });
});
