import { describe, expect, it } from 'vitest';
import { ALL_CONFIGS } from './site-config';
import { llmsAreaLines } from './llms-areas';
import { filterLlmsBySitemap } from './llms-sitemap-filter.mjs';
import { LAUNCH_ALLOWLIST } from '../config/launch-allowlist.mjs';

// Real config: Chicago's 77 community areas (site-config chicago_il.areas), batch-1 paths from config/launch-allowlist.mjs.
const chicago = ALL_CONFIGS.find((c) => c.townId === 'chicago_il')!;
const abs = (p: string) => new URL(p, chicago.siteUrl).href;
const hubs = chicago.areas!.list.map((a) => ({ slug: a.slug, name: a.name, indexable: true }));

describe('llms.txt Neighborhoods section (owner 19 Dec 2026, Chicago launch)', () => {
  it('after the sitemap filter, Chicago keeps exactly /area/ + the 12 batch-1 hubs', () => {
    const text = ['# x', ...llmsAreaLines(chicago.areas, hubs, chicago.cityName, abs), ''].join('\n');
    const { text: out } = filterLlmsBySitemap(text, chicago.siteUrl, LAUNCH_ALLOWLIST.chicago_il);
    const kept = [...out.matchAll(/\]\(([^)]+)\)/g)].map((m) => new URL(m[1]).pathname).sort();
    const batchAreas = LAUNCH_ALLOWLIST.chicago_il.filter((p: string) => p.startsWith('/area/')).sort();
    expect(kept).toEqual(batchAreas);
    expect(kept).toHaveLength(13);
    expect(out).toContain('## Neighborhoods');
    expect(out).toContain(`- [Rogers Park](${abs('/area/rogers-park/')}): Upcoming events and places in Rogers Park.`);
  });
  it('a hub its own rule makes noindex is never listed', () => {
    const lines = llmsAreaLines(chicago.areas, hubs.map((h) => ({ ...h, indexable: h.slug !== 'loop' })), chicago.cityName, abs);
    expect(lines.join('\n')).not.toContain('/area/loop/');
  });
  it('the other towns get no section (unchanged until the owner asks)', () => {
    for (const c of ALL_CONFIGS.filter((x) => x.townId !== 'chicago_il')) {
      const h = (c.areas?.list ?? []).map((a) => ({ slug: a.slug, name: a.name, indexable: true }));
      expect(llmsAreaLines(c.areas, h, c.cityName, (p) => p), c.townId).toEqual([]);
    }
  });
});
