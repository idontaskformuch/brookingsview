// Owner 20 Dec 2026 (QA build.gsc-file-owner): after Chicago's launch its dist/ served /google1f70310a17e1b00a.html
// (Moreno Valley's Search Console file; the route's 200 "Not found" body) and verify_dist's portal-credit check failed.
// Fixture: that file byte for byte from Chicago's battery build of e3cb41be (fixtures/chicago-dist-google1f70310a17e1b00a-2026-12-20.html).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { foreignGscFiles, GSC_FILE_OWNERS, stripForeignGscFiles } from './gsc-file-owners.mjs';
import { ALL_CONFIGS } from './site-config';

const CHICAGO_FILE = fs.readFileSync(path.join(__dirname, 'fixtures/chicago-dist-google1f70310a17e1b00a-2026-12-20.html'));

function chicagoBuild(): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'gsc-'));
  fs.writeFileSync(path.join(root, 'google1f70310a17e1b00a.html'), CHICAGO_FILE);
  fs.writeFileSync(path.join(root, 'index.html'), '<html></html>');
  return root;
}

describe('Search Console verification file owners', () => {
  it('GSC_FILE_OWNERS mirrors siteConfig.gscVerificationFile', () => {
    const fromConfigs = Object.fromEntries(ALL_CONFIGS.filter((c) => c.gscVerificationFile).map((c) => [c.gscVerificationFile, c.townId]));
    expect(GSC_FILE_OWNERS).toEqual(fromConfigs);
  });

  it("Chicago's real build holds Moreno Valley's file: the check flags it", () => {
    expect(CHICAGO_FILE.toString()).toBe('Not found');
    expect(foreignGscFiles(chicagoBuild(), 'chicago_il')).toEqual(['google1f70310a17e1b00a.html']);
  });

  it('after the cleanup Chicago and the other towns have no file; Moreno Valley keeps its own', () => {
    const kept = (town: string) => {
      const root = chicagoBuild();
      stripForeignGscFiles(root, town);
      return fs.existsSync(path.join(root, 'google1f70310a17e1b00a.html'));
    };
    expect(kept('chicago_il')).toBe(false);
    expect(kept('brookings_sd')).toBe(false);
    expect(kept('broomfield_co')).toBe(false);
    expect(kept('glasgow')).toBe(false);
    expect(kept('moreno_valley_ca')).toBe(true);
  });

  it('astro.config.mjs strips it for every town, not only pre-launch ones', () => {
    const cfg = fs.readFileSync(path.join(__dirname, '../../astro.config.mjs'), 'utf8');
    const call = cfg.indexOf('stripForeignGscFiles(root, activeCity)');
    expect(call).toBeGreaterThan(-1);
    expect(call).toBeLessThan(cfg.indexOf('if (!NOINDEX_SITE_TOWNS.has(activeCity)) return;'));
  });
});
