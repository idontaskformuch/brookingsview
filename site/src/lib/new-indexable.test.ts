import { describe, expect, it } from 'vitest';
import { MAX_NEW_INDEXABLE, checkNewIndexable, childSitemaps, fetchLiveSitemapPaths, newIndexable, sitemapPaths } from '../../scripts/new-indexable.mjs';

const xml = (paths: string[]) => `<urlset>${paths.map((p) => `<url><loc>https://x.test${p}</loc></url>`).join('')}</urlset>`;
const many = (n: number) => Array.from({ length: n }, (_, i) => `/p${i}/`);

describe('new-indexable guard', () => {
  it('reads pathnames out of a sitemap and children out of an index', () => {
    expect(sitemapPaths(xml(['/a/', '/b/']))).toEqual(['/a/', '/b/']);
    expect(childSitemaps('<sitemapindex><sitemap><loc>https://x.test/sitemap-0.xml</loc></sitemap></sitemapindex>')).toEqual(['https://x.test/sitemap-0.xml']);
  });
  it('counts only pages the live site does not advertise yet', () => {
    expect(newIndexable(['/a/', '/b/', '/c/'], ['/a/', '/old/'])).toEqual(['/b/', '/c/']);
  });
  it('passes up to the limit, fails one over, and says what was added', () => {
    expect(MAX_NEW_INDEXABLE).toBe(30);
    expect(checkNewIndexable(many(30), [], undefined).ok).toBe(true);
    const over = checkNewIndexable(many(31), [], undefined);
    expect(over.ok).toBe(false);
    expect(over.count).toBe(31);
    expect(over.message).toContain('31 new indexable pages');
    expect(over.message).toContain('ALLOW_NEW_INDEXABLE_PAGES=yes');
  });
  it('an explicit yes lets a big addition through, visibly; nothing else does', () => {
    const r = checkNewIndexable(many(45), [], 'yes');
    expect(r.ok).toBe(true);
    expect(r.message).toContain('allowed by ALLOW_NEW_INDEXABLE_PAGES=yes');
    expect(checkNewIndexable(many(45), [], 'true').ok).toBe(false);
  });
  it('an established site growing by a few pages never trips it', () => {
    expect(checkNewIndexable([...many(200), '/new/'], many(200), undefined).count).toBe(1);
  });
  it('an unreadable live sitemap is null (the guard only warns), a readable one is flattened', async () => {
    expect(await fetchLiveSitemapPaths('https://x.test', (async () => new Response('', { status: 503 })) as typeof fetch)).toBeNull();
    expect(await fetchLiveSitemapPaths('https://x.test', (async () => { throw new Error('offline'); }) as typeof fetch)).toBeNull();
    const fetcher = (async (u: any) => new Response(String(u).endsWith('sitemap-index.xml')
      ? '<sitemapindex><sitemap><loc>https://x.test/sitemap-0.xml</loc></sitemap></sitemapindex>' : xml(['/a/', '/b/']))) as typeof fetch;
    expect(await fetchLiveSitemapPaths('https://x.test', fetcher)).toEqual(['/a/', '/b/']);
  });
  // The Chicago case (owner 19 Dec 2026, eighteenth message): https://thechicagoview.com/sitemap-index.xml answered 404 on 19 Dec
  // (PoliteFetcher). Before, a 404 was "unreadable" -> warn only -> the first indexed deploy could advertise 95 pages unchecked.
  it('no live sitemap (404/410) = 0 live pages: a first indexed deploy over 30 fails', async () => {
    const none = (async () => new Response('Not found', { status: 404 })) as typeof fetch;
    const live = await fetchLiveSitemapPaths('https://thechicagoview.com', none);
    expect(live).toEqual([]);
    expect(await fetchLiveSitemapPaths('https://thechicagoview.com', (async () => new Response('', { status: 410 })) as typeof fetch)).toEqual([]);
    // the 19 Dec test build without the allowlist: 17 site pages + 78 CPL branch pages = 95
    const cpl = Array.from({ length: 78 }, (_, i) => `/facilities/cpl-branch-${i}/`);
    const site17 = ['/', '/today/', '/events/', '/city-hall/', '/city-hall/archive/', '/traffic/', '/facilities/', '/holidays/', '/new-year/',
      '/about/', '/contact/', '/privacy/', '/cookies/', '/terms/', '/corrections/', '/editorial-policy/', '/how-we-gather-this/'];
    const r = checkNewIndexable([...site17, ...cpl], live, undefined);
    expect(r.ok).toBe(false);
    expect(r.count).toBe(95);
  });
  it('batch 1 (30 pages) against no live sitemap passes', async () => {
    const { LAUNCH_ALLOWLIST } = await import('../config/launch-allowlist.mjs');
    const live = await fetchLiveSitemapPaths('https://thechicagoview.com', (async () => new Response('', { status: 404 })) as typeof fetch);
    const list: string[] = LAUNCH_ALLOWLIST.chicago_il;
    const r = checkNewIndexable(list.slice(0, 30), live!, undefined);
    expect(r).toMatchObject({ ok: true, count: 30 });
    // later additions (from /sports/, 23 Dec 2026) are counted against the live batch 1
    expect(checkNewIndexable(list, list.slice(0, 30), undefined)).toMatchObject({ ok: true, count: list.length - 30 });
  });
});
