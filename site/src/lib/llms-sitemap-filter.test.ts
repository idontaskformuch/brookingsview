import { describe, expect, it } from 'vitest';
import { filterLlmsBySitemap } from './llms-sitemap-filter.mjs';

// Regression (19 Dec 2026 Chicago test build, plan 'Seventeenth-message results' blocker 3): llms.txt listed 6 noindex pages:
// /this-week/, /city-hall/projects/, cpl-galewood-mont-clare, cpl-sherman-park, cpl-water-works, cpl-west-chicago-avenue.
// Before the fix nothing removed them (pages/llms.txt.ts has no sitemap knowledge), so this test fails without the filter.
const SITE = 'https://thechicagoview.com';
const llms = [
  '# The Chicago View', '', 'About text.', '',
  '## Events', '',
  `- [Events](${SITE}/events/): what is on`,
  `- [This week](${SITE}/this-week/): the week`,
  '',
  '## City hall', '',
  `- [Projects](${SITE}/city-hall/projects/): projects`,
  '',
  '## Public facilities', '',
  `- [Facilities](${SITE}/facilities/): index`,
  `- [Sherman Park](${SITE}/facilities/cpl-sherman-park/): Library.`,
  `- [Water Works](${SITE}/facilities/cpl-water-works/): Library.`,
  `- [Elsewhere](https://data.cityofchicago.org/): portal`,
  '',
  '## Optional', '',
  `- [Corrections](${SITE}/corrections/)`,
  '',
].join('\n');

describe('llms.txt follows the sitemap', () => {
  it('drops own-site links outside the sitemap and an emptied section, keeps other hosts', () => {
    const { text, dropped } = filterLlmsBySitemap(llms, SITE, ['/', '/events/', '/facilities/', '/corrections/']);
    expect(dropped).toEqual(['/this-week/', '/city-hall/projects/', '/facilities/cpl-sherman-park/', '/facilities/cpl-water-works/']);
    expect(text).not.toContain('/this-week/');
    expect(text).not.toContain('## City hall');
    expect(text).toContain('## Events');
    expect(text).toContain('https://data.cityofchicago.org/');
    expect(text).toContain('## Optional');
    expect(text).not.toMatch(/\n{3,}/);
    expect(text.endsWith('\n')).toBe(true);
  });
  it('every link already in the sitemap: unchanged', () => {
    const all = ['/events/', '/this-week/', '/city-hall/projects/', '/facilities/', '/facilities/cpl-sherman-park/', '/facilities/cpl-water-works/', '/corrections/'];
    const { text, dropped } = filterLlmsBySitemap(llms, SITE, all);
    expect(dropped).toEqual([]);
    expect(text).toBe(llms);
  });
});
