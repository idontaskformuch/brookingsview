/** ONE index decision per build (owner 2026-12-03 (2), point 6; SPEC Fas 5 "falskt rött").
 *
 *  Before: the sitemap filter in astro.config.mjs mirrored each page's noindex rule with its OWN database queries, made when the
 *  config loads, while the pages queried the live database later in the same build. A scraper writing in between could make the two
 *  disagree (Brookings 2026-11-16: a new job category; verify_sitemap_noindex_disjoint.mjs red with nothing really wrong).
 *  Now: a built HTML page decides for both. The sitemap filter reads the page's own finished HTML in dist after the build and lists
 *  it only when the page itself is indexable. The database mirror stays only as the fallback for an URL with no built HTML file.
 *
 *  Indexable = no robots noindex, not a redirect stub (meta refresh), and no canonical pointing at another path. */
import fs from 'node:fs';
import { distFileFor } from './nav-prune.mjs';

const NOINDEX_RE = /<meta\s+name="robots"\s+content="[^"]*\bnoindex\b/i;
const REFRESH_RE = /<meta\s+http-equiv=["']refresh["']/i;
const CANONICAL_RE = /<link\s+rel="canonical"\s+href="([^"]+)"/i;

const withSlash = (p) => (p.endsWith('/') || /\.[a-z0-9]+$/i.test(p) ? p : `${p}/`);

/** { indexable, reason } for one page's HTML served at `pathname`. Pure. */
export function pageIndexDecision(html, pathname) {
  if (NOINDEX_RE.test(html)) return { indexable: false, reason: 'noindex' };
  if (REFRESH_RE.test(html)) return { indexable: false, reason: 'redirect-stub' };
  const canonical = html.match(CANONICAL_RE)?.[1];
  if (canonical) {
    let target;
    try { target = new URL(canonical, 'https://site.internal').pathname; } catch { target = null; }
    if (target && withSlash(decodeURIComponent(target)) !== withSlash(decodeURIComponent(pathname))) {
      return { indexable: false, reason: 'canonical-elsewhere' };
    }
  }
  return { indexable: true, reason: 'page' };
}

/** The built page's own decision for `pathname` in `root` (the build's output dir), or null when no HTML page is built there
 *  (the caller then uses its fallback). */
export function builtPageIndexable(root, pathname) {
  if (!root) return null;
  const file = distFileFor(root, pathname);
  if (!file || !file.endsWith('.html')) return null;
  return pageIndexDecision(fs.readFileSync(file, 'utf8'), pathname).indexable;
}
