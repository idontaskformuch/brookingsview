import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// Owner 3 dec (10), point 7. Before: the US /about/ linked /corrections/ only in Brookings ({isBrookings && ...}), although
// /corrections/ is built and in the sitemap in all four towns. Glasgow's About already linked it.
describe('About links the corrections page in every town', () => {
  const us = readFileSync(new URL('../pages/about.astro', import.meta.url), 'utf8');
  const gb = readFileSync(new URL('../components/legal/gb/AboutBody.astro', import.meta.url), 'utf8');
  it('the link is in both About pages and is not behind a town condition', () => {
    for (const page of [us, gb]) expect(page).toContain('<a href="/corrections/">corrections page</a>');
    const line = us.split('\n').findIndex((l) => l.includes('href="/corrections/"'));
    expect(us.split('\n').slice(Math.max(0, line - 2), line + 1).join('\n')).not.toMatch(/isBrookings|townId/);
  });
  it('the corrections page is built for every town (no town gate in the page)', () => {
    const url = new URL('../pages/corrections.astro', import.meta.url);
    expect(existsSync(url)).toBe(true);
    expect(readFileSync(url, 'utf8')).not.toMatch(/Astro\.redirect\(/);
  });
});
