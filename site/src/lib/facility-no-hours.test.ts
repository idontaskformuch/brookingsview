/** Facility page without hours (owner 13 Dec 2026, empty-state rule): no Hours row at all, never "not confirmed" text. Found in the
 *  Broomfield search-data Phase 0 report (section 1): a place with no place_hours rows and no hours_text, e.g. Brookings' HillCrest Park
 *  (the page's own comment names it), showed "Hours have not been confirmed for this location from a current source yet." */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const src = readFileSync(new URL('../pages/facilities/[slug].astro', import.meta.url), 'utf8');
const end = src.search(/\r?\n---\r?\n/); // the line that closes the frontmatter (comments live above it)
const markup = src.slice(end + 4);

describe('facility page: no hours, no Hours row', () => {
  it('REGRESSION: the template has no "not confirmed" hours text', () => {
    expect(end).toBeGreaterThan(0);
    expect(markup).not.toMatch(/have not been confirmed/i);
  });
  it('the hours chain ends in nothing when there is neither structured hours nor hours_text', () => {
    expect(markup).toMatch(/\) : facility\.hours_text \? \(\s*<div class="fact"><dt>Hours<\/dt>[\s\S]*?<\/div>\s*\) : null\}/);
  });
});
