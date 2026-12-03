import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pageIndexDecision, builtPageIndexable } from './index-decision.mjs';

// Real tags from the live Moreno Valley pages, read 2026-12-03 (PoliteFetcher evidence copies).
const DIGEST = '<meta name="robots" content="noindex,follow,max-image-preview:large"><link rel="canonical" href="https://morenovalleyview.com/s/home-sales-digest-2026-12/">';
const WORKPLACE = '<meta name="robots" content="max-image-preview:large"><link rel="canonical" href="https://morenovalleyview.com/workplace-watch/">';

describe('one index decision per build: the built page decides (owner 2026-12-03 (2), point 6)', () => {
  it('a noindex page is out of the sitemap, an indexable one is in', () => {
    expect(pageIndexDecision(DIGEST, '/s/home-sales-digest-2026-12/')).toEqual({ indexable: false, reason: 'noindex' });
    expect(pageIndexDecision(WORKPLACE, '/workplace-watch/')).toEqual({ indexable: true, reason: 'page' });
  });
  it('a canonical to another path or a redirect stub is not indexable (only the canonical href changed from the real /workplace-watch/ tag)', () => {
    const elsewhere = WORKPLACE.replace('/workplace-watch/', '/jobs/');
    expect(pageIndexDecision(elsewhere, '/workplace-watch/').reason).toBe('canonical-elsewhere');
    expect(pageIndexDecision('<meta http-equiv="refresh" content="2;url=/">', '/sports/').reason).toBe('redirect-stub');
  });
  it('reads the finished page from the build dir; no HTML file = null (the config falls back to its rules)', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'idx-'));
    fs.mkdirSync(path.join(root, 'workplace-watch'), { recursive: true });
    fs.writeFileSync(path.join(root, 'workplace-watch', 'index.html'), WORKPLACE);
    fs.mkdirSync(path.join(root, 's', 'home-sales-digest-2026-12'), { recursive: true });
    fs.writeFileSync(path.join(root, 's', 'home-sales-digest-2026-12', 'index.html'), DIGEST);
    expect(builtPageIndexable(root, '/workplace-watch/')).toBe(true);
    expect(builtPageIndexable(root, '/s/home-sales-digest-2026-12/')).toBe(false);
    expect(builtPageIndexable(root, '/not-built/')).toBeNull();
    expect(builtPageIndexable(null, '/workplace-watch/')).toBeNull();
  });
});
