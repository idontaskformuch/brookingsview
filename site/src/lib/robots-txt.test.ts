import { describe, expect, it } from 'vitest';
import { robotsSitemapLines } from './robots-txt';
import { ALL_CONFIGS } from './site-config';

const cfg = (id: string) => ALL_CONFIGS.find((c) => c.townId === id)!;

describe('robots.txt Sitemap lines', () => {
  it('a launched town advertises both sitemaps (Broomfield, as before)', () => {
    expect(robotsSitemapLines('https://broomfieldview.com/', cfg('broomfield_co'))).toEqual([
      'Sitemap: https://broomfieldview.com/sitemap-index.xml', 'Sitemap: https://broomfieldview.com/news-sitemap.xml',
    ]);
  });

  it('Chicago never advertises the always-empty news sitemap (owner 19 Dec 2026), and nothing while pre-launch', () => {
    const chicago = cfg('chicago_il');
    expect(chicago.advertiseNewsSitemap).toBe(false);
    expect(robotsSitemapLines(chicago.siteUrl, chicago)).toEqual(chicago.noindexSite ? [] : ['Sitemap: https://thechicagoview.com/sitemap-index.xml']);
    expect(robotsSitemapLines(chicago.siteUrl, { ...chicago, noindexSite: false })).toEqual(['Sitemap: https://thechicagoview.com/sitemap-index.xml']);
  });
});
