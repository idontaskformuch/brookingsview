// Owner 4 dec (p2): every town's signature section in scripts/check_deployed_content.py (SIGNATURE_SECTIONS) must be a
// page the build makes for that town and must not answer 410. Born from broomfield-deploy red since 3 dec: A3 made
// /vail-resorts/ gone while the post-deploy check still fetched it. QA: qa/checks.json "deploy.signature-section-built".
import { describe, it, expect, vi, afterEach } from 'vitest';
import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { isGone, GONE_PREFIXES_BY_TOWN } from './_shared';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const PAGES = join(ROOT, 'site', 'src', 'pages');

/** SIGNATURE_SECTIONS read from the Python file itself, so the test follows the list the deploy check uses. */
export function parseSignatureSections(py: string): Record<string, string> {
  const block = py.match(/SIGNATURE_SECTIONS\s*=\s*\{([\s\S]*?)\n\}/);
  if (!block) throw new Error('SIGNATURE_SECTIONS not found');
  const out: Record<string, string> = {};
  for (const m of block[1].matchAll(/"(\w+)":\s*\{\s*"path":\s*"([^"]+)"/g)) out[m[1]] = m[2];
  return out;
}

/** The page source that builds `path` ('/traffic/' -> [traffic].astro, '/university/' -> university.astro). */
function pageSourceFor(path: string): string | null {
  const name = path.replace(/^\/|\/$/g, '');
  for (const p of [join(PAGES, `${name}.astro`), join(PAGES, name, 'index.astro'), join(PAGES, `[${name}].astro`)]) {
    if (existsSync(p)) return readFileSync(p, 'utf8');
  }
  return null;
}

const SECTIONS = parseSignatureSections(readFileSync(join(ROOT, 'scripts', 'check_deployed_content.py'), 'utf8'));

describe('signature sections (check_deployed_content.py)', () => {
  afterEach(() => { vi.unstubAllEnvs(); vi.resetModules(); });

  it('lists every US town', () => {
    expect(Object.keys(SECTIONS).sort()).toEqual(['brookings_sd', 'broomfield_co', 'moreno_valley_ca']);
    for (const town of Object.keys(SECTIONS)) expect(GONE_PREFIXES_BY_TOWN[town]).toBeDefined();
  });

  for (const [town, path] of Object.entries(SECTIONS)) {
    it(`${town}: ${path} does not answer 410`, () => {
      expect(isGone(path, town)).toBe(false);
    });

    it(`${town}: ${path} is built in that town and renders the marker`, async () => {
      const src = pageSourceFor(path);
      expect(src, `no page source for ${path}`).not.toBeNull();
      expect(src).toContain('data-signature-content');
      vi.resetModules();
      vi.stubEnv('SITE_CITY', town);
      const { siteConfig } = await import('../src/lib/site-config');
      const { isSectionBuilt } = await import('../src/lib/sections');
      const id = path.replace(/^\/|\/$/g, '');
      // A gated section (sections.ts GATES) must pass its gate; an ungated page must not be switched off for the town.
      const gated = ['traffic', 'jackrabbits', 'sports', 'weather', 'facilities', 'advertising'].includes(id);
      if (gated) expect(isSectionBuilt(id as never, siteConfig)).toBe(true);
      expect((siteConfig.disabledSections ?? []) as string[]).not.toContain(id);
      // A page with its own townId gate (a redirect stub elsewhere) must not exclude this town.
      const townGate = src!.match(/siteConfig\.townId\s*!==\s*'(\w+)'/);
      if (townGate) expect(townGate[1]).toBe(town);
    });
  }
});
