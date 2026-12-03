import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { ALL_CONFIGS } from './site-config';
import { adCodeProblems } from './ad-code-check.mjs';
import { gaCookieNames } from './ga-cookies';

// Owner 3 dec (10), C. Before: Moreno Valley loaded adsbygoogle.js (client ca-pub-9173970727436631, hard-coded in
// BaseLayout) after Accept and served /ads.txt; the US pages said "may show advertising served by Google AdSense" in all
// three US towns although only Moreno had ad code. Now SiteConfig.ads.enabled is the one switch, off in all four towns.
const OLD_MORENO_LOADER = '<script data-adsense-client="ca-pub-9173970727436631">var s=document.createElement("script");'
  + 's.src="https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client="+c;</script>';
const OLD_MORENO_ADS_TXT = 'google.com, pub-9173970727436631, DIRECT, f08c47fec0942fa0\n';

const dirs: string[] = [];
function dist(files: Record<string, string>): string {
  const root = mkdtempSync(join(tmpdir(), 'ads-check-'));
  dirs.push(root);
  for (const [rel, body] of Object.entries(files)) {
    const p = join(root, rel);
    mkdirSync(join(p, '..'), { recursive: true });
    writeFileSync(p, body);
  }
  return root;
}
afterEach(() => { while (dirs.length) rmSync(dirs.pop()!, { recursive: true, force: true }); });

describe('ads.enabled (owner 3 dec (10), C)', () => {
  it('is off in every town', () => {
    for (const c of ALL_CONFIGS) expect(c.ads.enabled, c.townId).toBe(false);
  });
  it('astro.config.mjs ADS_ENABLED_TOWNS mirrors the configs', () => {
    const cfg = readFileSync(new URL('../../astro.config.mjs', import.meta.url), 'utf8');
    const m = cfg.match(/const ADS_ENABLED_TOWNS = new Set\((\[[^\]]*\])\);/);
    expect(m).not.toBeNull();
    const mirror = (Function(`return ${m![1]}`)() as string[]).sort();
    expect(mirror).toEqual(ALL_CONFIGS.filter((c) => c.ads.enabled).map((c) => c.townId).sort());
  });
  it('the build check fails on the old Moreno loader and on a seller record in ads.txt while ads are off', () => {
    const root = dist({ 'index.html': `<html><head>${OLD_MORENO_LOADER}</head></html>`, 'ads.txt': OLD_MORENO_ADS_TXT });
    expect(adCodeProblems(root, false)).toEqual(['/ads.txt holds a seller record', '/index.html']);
  });
  it('the build check passes a clean build and the 404 placeholder', () => {
    const root = dist({ 'index.html': '<html><body>Google AdSense is not used.</body></html>', 'ads.txt': 'Not found' });
    expect(adCodeProblems(root, false)).toEqual([]);
  });
  it('no page source carries a hard-coded client id any more', () => {
    for (const rel of ['../layouts/BaseLayout.astro', '../components/AdSlot.astro', '../pages/ads.txt.ts']) {
      expect(readFileSync(new URL(rel, import.meta.url), 'utf8')).not.toMatch(/pub-\d{6,}/);
    }
  });
  it('names the two GA4 cookies from the measurement id', () => {
    expect(gaCookieNames('G-ABC123')).toBe('_ga and _ga_ABC123');
  });
});
