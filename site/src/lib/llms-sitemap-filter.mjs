// llms.txt follows the sitemap (owner 19 Dec 2026, eighteenth message, item 2c): a link to one of the site's own pages stays only
// when that page is in the built sitemap (= indexable AND, while a launch allowlist exists, on it). pages/llms.txt.ts builds the
// file from the cluster graph + facilities before any page's own noindex is known; astro.config.mjs runs this over dist/llms.txt
// after the sitemap is written. Born from the 19 Dec Chicago test build: llms.txt listed 6 noindex pages (/this-week/,
// /city-hall/projects/, 4 CPL branch pages). Links to other hosts are left alone. A "## " section left without a link is dropped.

const LINK = /^- \[[^\]]*\]\(([^)]+)\)/;

/** { text, dropped: string[] }: llms.txt text with own-site links outside `sitemapPaths` removed. */
export function filterLlmsBySitemap(text, siteUrl, sitemapPaths) {
  const keep = new Set(sitemapPaths);
  const host = new URL(siteUrl).host;
  const dropped = [];
  const kept = [];
  for (const line of String(text).split('\n')) {
    const m = LINK.exec(line);
    if (m) {
      let url = null;
      try { url = new URL(m[1], siteUrl); } catch { /* not a URL: keep the line */ }
      if (url && url.host === host && !keep.has(url.pathname)) { dropped.push(url.pathname); continue; }
    }
    kept.push(line);
  }
  // Drop a "## " heading whose section no longer has a single link.
  const out = [];
  for (let i = 0; i < kept.length; i += 1) {
    if (kept[i].startsWith('## ')) {
      let j = i + 1;
      while (j < kept.length && !kept[j].startsWith('## ') && !LINK.test(kept[j])) j += 1;
      if (j >= kept.length || kept[j].startsWith('## ')) {
        i = j - 1; // skip the heading and its blank lines
        continue;
      }
    }
    out.push(kept[i]);
  }
  return { text: out.join('\n').replace(/\n{3,}/g, '\n\n').replace(/\n*$/, '\n'), dropped };
}
