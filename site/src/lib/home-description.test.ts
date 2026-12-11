import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { ALL_CONFIGS } from './site-config';

// Owner 11 dec: the front page's meta and og:description were the day's lead item (Glasgow build 11 dec: "Dylan John Thomas
// at OVO Hydro, Friday at 18:30."; Brookings 12 nov: "Jackrabbits play North Dakota at home at 7:00 PM."). Now one fixed
// sentence per town from SiteConfig.description. Fails before the fix: index.astro passed frontPage.meta_description.
const index = readFileSync(fileURLToPath(new URL('../pages/index.astro', import.meta.url)), 'utf-8');

describe('front page description (owner 11 dec)', () => {
  it('passes the town config description, never the lead item', () => {
    expect(index).toMatch(/<BaseLayout[^>]*\sdescription=\{siteConfig\.description\}/);
    expect(index).not.toContain('frontPage.meta_description');
  });

  it.each(ALL_CONFIGS.map((c) => [c.townId, c.description]))('%s: one plain sentence naming the town', (_town, text) => {
    const town = ALL_CONFIGS.find((c) => c.townId === _town)!;
    expect(text).toMatch(/^[A-Z][^.!?]*\.$/);
    expect(text).toContain(town.cityName);
    expect(text).not.toMatch(/ -- |\bbest\b|\bfavorite\b|\bfavourite\b|\byour\b|!/i);
  });
});
