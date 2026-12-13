import { describe, expect, it } from 'vitest';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { councilLookupProblems, lookupProblemsInHtml } from './council-lookup-dist.mjs';

// QA build.council-lookup (A7b, owner 13 Dec 2026). The block is real build output (tests/fixtures/qa_council_lookup_2026-12-13,
// README there); each failing case changes ONE thing, named in the case.
const BLOCK = readFileSync(new URL('../../../tests/fixtures/qa_council_lookup_2026-12-13/area-glasgow-block.html', import.meta.url), 'utf8');
const page = (b: string) => `<html><body><main>${b}</main></body></html>`;

describe('lookupProblemsInHtml', () => {
  it('the real Glasgow hub block passes', () => {
    expect(lookupProblemsInHtml(page(BLOCK), '/area/glasgow/')).toEqual([]);
  });
  it('no council rows (data-cl-row removed)', () => {
    expect(lookupProblemsInHtml(page(BLOCK.replace(' data-cl-row', '')), '/x/')).toEqual(['/x/: council lookup without a council list']);
  });
  it('a row whose bin link is gone (the href changed)', () => {
    const b = BLOCK.replace(/(<a class="cl-bin"[^>]*?)href="[^"]+"/, '$1href="/elsewhere/"');
    expect(lookupProblemsInHtml(page(b), '/x/')).toEqual(['/x/: council row with data-bins but no link to https://www.glasgow.gov.uk/article/1524/Bin-Collection-Days']);
  });
  it('form not hidden (hidden removed)', () => {
    expect(lookupProblemsInHtml(page(BLOCK.replace('data-cl-form hidden', 'data-cl-form')), '/x/')).toEqual(['/x/: lookup form is not hidden in the HTML']);
  });
  it('form with an action / input with a name', () => {
    expect(lookupProblemsInHtml(page(BLOCK.replace('data-cl-form hidden', 'data-cl-form hidden action="/area/"')), '/x/')).toEqual(['/x/: lookup form has an action']);
    expect(lookupProblemsInHtml(page(BLOCK.replace('<input id="cl-pc"', '<input name="postcode" id="cl-pc"')), '/x/'))
      .toEqual(['/x/: lookup input has a name (the postcode could end up in a URL)']);
  });
});

describe('councilLookupProblems on a dist dir', () => {
  it('/area/ as a redirect stub is red (owner 13 Dec, change 6); a dist without /area/ passes', () => {
    const dist = mkdtempSync(join(tmpdir(), 'cl-dist-'));
    expect(councilLookupProblems(dist)).toEqual([]);
    mkdirSync(join(dist, 'area'));
    // a real Astro.redirect('/') stub (Glasgow /safety/, tests/fixtures/qa_stub_redirects_2026-11-16), the kind 41af1d1d wrote at /area/
    const stub = readFileSync(new URL('../../../tests/fixtures/qa_stub_redirects_2026-11-16/glasgow/safety/index.html', import.meta.url), 'utf8');
    writeFileSync(join(dist, 'area', 'index.html'), stub);
    expect(councilLookupProblems(dist)).toEqual(['/area/: a redirect stub (a site without areas must not build /area/)']);
    writeFileSync(join(dist, 'area', 'index.html'), page(BLOCK));
    expect(councilLookupProblems(dist)).toEqual([]);
  });
});
