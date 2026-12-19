import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { ALL_CONFIGS } from './site-config';

// Every section id a town can switch off (SiteConfig.disabledSections) -> its page. A new id without a page here fails the test.
const PAGE: Record<string, string> = {
  traffic: '/traffic/', jobs: '/jobs/', advertising: '/advertising/', reviews: '/reviews/', recipes: '/recipes/', editorials: '/editorials/', columns: '/columns/',
  weather: '/weather/', facilities: '/facilities/', areas: '/area/',
};

const mirror = (): Record<string, string[]> => {
  const cfg = readFileSync(new URL('../../astro.config.mjs', import.meta.url), 'utf8');
  const m = cfg.match(/const DISABLED_PAGES = (\{[^}]*\});/);
  expect(m).not.toBeNull();
  return Function(`return ${m![1]}`)() as Record<string, string[]>;
};

describe('sections a town has switched off stay out of its sitemap (found 2026-10-28: /advertising/ and /traffic/ were listed but noindex)', () => {
  // 19 Dec 2026 (QA build.disabled-pages-mirror): the test read Glasgow only, so chicago_il's entry kept /facilities/ and /traffic/
  // after both were switched on (they would have been indexable but missing from the sitemap at launch).
  it.each(ALL_CONFIGS.map((c) => [c.townId, c] as const))("%s: the mirror in astro.config.mjs lists exactly the pages of its disabledSections", (townId, c) => {
    const ids = c.disabledSections ?? [];
    for (const id of ids) expect(PAGE[id], `no page for section id '${id}'`).toBeDefined();
    expect((mirror()[townId] ?? []).slice().sort()).toEqual(ids.map((id) => PAGE[id]).sort());
  });

  it('the mirror names no town the configs do not have', () => {
    const towns = new Set(ALL_CONFIGS.map((c) => c.townId));
    expect(Object.keys(mirror()).filter((t) => !towns.has(t))).toEqual([]);
  });
});
