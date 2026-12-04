import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { adzunaProblems } from './adzuna-check.mjs';

// Owner 4 dec (1), point 3: Adzuna off in every town. The fixtures are real text from before the change:
//  - the /about/ credit row lib/about-sources.ts rendered (Brookings: name 'Adzuna job listings', url https://www.adzuna.com),
//  - the footer link from broomfieldview.com build 5beb348 (lib/nav-prune.test.ts FOOTER),
//  - a sitemap <loc> for a category page (/jobs/category/warehouse-logistics/, a jobs_v1.py category).
const dirs: string[] = [];
function site(files: Record<string, string>): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'adzuna-check-'));
  dirs.push(root);
  for (const [rel, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
    fs.writeFileSync(path.join(root, rel), text);
  }
  return root;
}
afterEach(() => { for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true }); });

describe('adzunaProblems (build check, owner 4 dec (1))', () => {
  it('a clean dist passes', () => {
    expect(adzunaProblems(site({ 'index.html': '<a href="/workplace-watch/">Worker Pulse</a> <a href="/jobsite/">x</a>' }))).toEqual([]);
  });
  it('fails on the old /about/ credit row', () => {
    const root = site({ 'about/index.html': '<li><a href="https://www.adzuna.com" rel="noopener">Adzuna job listings</a></li>' });
    expect(adzunaProblems(root)).toEqual(['/about/index.html: names Adzuna']);
  });
  it('fails on the old footer link and on a sitemap entry', () => {
    const root = site({
      'index.html': '<li data-astro-cid-37fxchfa><a href="/jobs/" data-nav-id="jobs" data-astro-cid-37fxchfa>Jobs</a></li>',
      'sitemap-0.xml': '<url><loc>https://brookingsview.com/jobs/category/warehouse-logistics/</loc></url>',
    });
    expect(adzunaProblems(root).sort()).toEqual(['/index.html: links /jobs/', '/sitemap-0.xml: links /jobs/']);
  });
  it('fails when a /jobs/ page is built', () => {
    expect(adzunaProblems(site({ 'jobs/index.html': '<h1>Jobs</h1>' }))).toContain('/jobs/ is built');
  });
});
