/** The Sitemap lines of robots.txt (pages/robots.txt.ts). A pre-launch town (noindexSite) advertises none: crawlable, so the
 *  noindex tag is seen. advertiseNewsSitemap false (Chicago, owner 19 Dec 2026): the always-empty news sitemap is left out. */
export function robotsSitemapLines(siteUrl: string, c: { noindexSite?: boolean; advertiseNewsSitemap?: boolean }): string[] {
  if (c.noindexSite) return [];
  const url = siteUrl.replace(/\/$/, '');
  return [`Sitemap: ${url}/sitemap-index.xml`, ...(c.advertiseNewsSitemap === false ? [] : [`Sitemap: ${url}/news-sitemap.xml`])];
}
