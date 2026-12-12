/** astro.config.mjs counts this-week items for the sitemap filter without importing site-config.ts, so it mirrors
 *  SiteConfig.university's artsCalendar/seasonGames as town lists (multi-authority A5d). */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { ALL_CONFIGS } from './site-config';

const cfg = readFileSync(new URL('../../astro.config.mjs', import.meta.url), 'utf8');
const mirror = (name: string): string[] => {
  const m = cfg.match(new RegExp(String.raw`const ${name} = (\[[^\]]*\]);`));
  expect(m, name).not.toBeNull();
  return (Function(`return ${m![1]}`)() as string[]).slice().sort();
};

describe('astro.config university mirrors', () => {
  it('THIS_WEEK_UNIVERSITY_ARTS_TOWNS = the towns whose university has an arts calendar', () => {
    expect(mirror('THIS_WEEK_UNIVERSITY_ARTS_TOWNS')).toEqual(ALL_CONFIGS.filter((c) => c.university?.artsCalendar).map((c) => c.townId).sort());
  });
  it('THIS_WEEK_UNIVERSITY_GAMES_TOWNS = the towns whose this-week counts the university season games', () => {
    expect(mirror('THIS_WEEK_UNIVERSITY_GAMES_TOWNS')).toEqual(ALL_CONFIGS.filter((c) => c.university?.seasonGames).map((c) => c.townId).sort());
  });
});
