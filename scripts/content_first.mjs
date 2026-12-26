/**
 * Owner rule 2026-11-11 (all towns, all page types): content comes straight after the H1. No explanation of sources, method or "how this page
 * works" between the H1 and the first content block; that text lives in <AboutThisPage slot="about"> at the bottom of the page.
 *
 * `findIntroText(html, path)` returns the paragraphs (text >= MIN_CHARS) found between the first </h1> inside <main> and the first content
 * block (heading, list, table, form, card/grid/row container, image, ...), minus the allow-list below. An empty list = the page passes.
 *
 * Allow-list (owner 2026-11-11):
 *  - data rows that sit with the content: freshness stamps ("Last checked", "Updated"), the /vote status line, the /sports season line,
 *    "Unofficial results" on /election-results (a status label, not an explanation);
 *  - page types where the first paragraph IS the content (`intro` = the weekly story's own summary on /this-week/<week>): policy pages, error/offline pages, meeting notices on story pages, facility and
 *    project descriptions, event-detail meta lines, the holiday insight lines, /winter-guide's "short version".
 */
export const MIN_CHARS = 30;

/** Paragraph classes that are data rows or content, wherever they appear. */
export const ALLOWED_CLASSES = new Set([
  'cw-checked', 'wx-meta', 'vote-lead', 'season-status', 'er-unofficial', 'story__passed-notice', 'byline', 'ui-insight', 'hp-state',
  'lede__meta', 'desc', 'location', 'description', 'kicker', 'empty', 'ui-hero__meta', 'today-block__forecast', 'intro',
  // holiday pages' "Last checked <date>" stamp: passed only while the date was one digit (29 chars < MIN_CHARS), 2026-11-11
  'hp-checked',
  // the photo credit line under the holiday page's band photo, whose scrim carries the H1 (Fas 1b 2026-11-18): a required licence
  // credit (components/ImageAttribution.astro), not an explanation of the page
  'image-attribution',
  // the front page's active fire/air warning line (components/SafetyNotices.astro compact, hidden unless a notice is active), which sits
  // above the lead since Fas 1a 2026-11-18: an active warning is the one thing allowed above the content (standards.md "Svaret först")
  'safety-compact',
  // the holiday page's status line under the photo band ("Thursday, Nov 26 · 6 days away", Tillägg A 2026-11-20): a data row like
  // hp-checked/hp-state, the date and how far away it is, not an explanation of the page (owner yes 2026-11-20)
  'hp-status',
  // the weather hero's own conditions line under the temperature ("Chance Light Snow then Partly Sunny", Broomfield /weather/ built 2026-11-21 once
  // the build showed the day's conditions instead of the hour's): data in the hero, like ui-hero__meta, not an explanation (owner yes 2026-11-21)
  'ui-hero__sub',
  // the sports hub team page's lede line under the H1 ("Football · Scottish Premiership · Home: Ibrox Stadium"): sport, competition
  // and home ground from config, a data row like lede__meta, not an explanation (owner yes 2026-12-05, S7). Only those fields, no free
  // text: lib/sports-hub.ts teamLedeLine, sports-hub.test.ts fails on anything else.
  'hub-lede__meta',
  // /new-year/'s line under the H1 ("31 Dec – 2 Jan 2027 · Christmas in Glasgow · Public holidays") and /christmas/'s one link to
  // /new-year/ (hol__see festive template, hp-see US template): the event dates and navigation, not an explanation (search-fixes
  // Phase 2; battery red 2026-12-11, owner yes 2026-12-11, alternative A).
  'ny-dates', 'hol__see', 'hp-see',
]);

/** Classes allowed on one page only. /open-late/ (owner yes 2026-12-26, every town's page, no other page): `co-lead` = when bars close and which
 *  trains run all night, the answer itself; `rh` = "Regular hours. They can differ today." on the holiday days. */
export const PAGE_CLASSES = { '/open-late/': ['co-lead', 'rh'] };

/** Pages whose opening text is the content itself (exact paths). */
export const ALLOWED_PAGES = [
  '/about/', '/advertising/', '/terms/', '/privacy/', '/cookies/', '/corrections/', '/editorial-policy/', '/how-we-gather-this/',
  '/how-city-council-works/', '/contact/', '/offline/', '/winter-guide/', '/404.html',
];
/** Detail pages (story, event, project, facility): the text under the H1 is the item's own description or notice. The index pages are still checked. */
export const ALLOWED_DETAIL_PREFIXES = ['/s/', '/city-hall/projects/', '/projects/', '/facilities/'];

/** The seasonal link under the H1 of an answer page (pages/[answer].astro, class answer-next): "Now: <a>Christmas tree recycling: drop-off
 *  sites</a>, Dec 18 – Jan 14, 2027". Allowed only as label + one own-site link + dates; any other word in the paragraph makes it an
 *  explanation again (battery red 2026-12-23, owner yes 2026-12-23, "smalt"). */
const MONTH_DAY = String.raw`(?:[A-Z][a-z]{2} \d{1,2}|\d{1,2} [A-Z][a-z]{2})(?:,? \d{4})?`;
const SEASONAL_LINK = new RegExp(`^(?:Now|Next up): <a [^>]*href="/[^"]*"[^>]*>[^<]+</a>, ${MONTH_DAY}(?: ?– ?${MONTH_DAY})?$`);
export const isSeasonalLink = (classes, inner) => classes.includes('answer-next') && SEASONAL_LINK.test(inner.replace(/\s+/g, ' ').trim());

const BLOCK_TAGS = new Set(['h2', 'h3', 'table', 'ul', 'ol', 'dl', 'form', 'details', 'nav', 'article', 'section', 'figure', 'svg', 'button', 'img', 'iframe', 'canvas', 'aside']);
const BLOCK_CLASS = /(grid|card|list|row|tile|strip|banner|widget)/;

function isAllowedPath(path) {
  return ALLOWED_PAGES.includes(path) || ALLOWED_DETAIL_PREFIXES.some((p) => path.startsWith(p) && path !== p);
}

const text = (html) => html.replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();

export function findIntroText(html, path) {
  if (isAllowedPath(path)) return [];
  const mainStart = html.indexOf('<main');
  if (mainStart < 0) return [];
  const main = html.slice(mainStart);
  const h1 = main.search(/<h1[\s>]/);
  if (h1 < 0) return [];
  const afterH1 = main.indexOf('</h1>', h1);
  if (afterH1 < 0) return [];
  const rest = main.slice(afterH1 + 5);
  const found = [];
  const tag = /<(\/?)([a-z][a-z0-9-]*)([^>]*)>/gi;
  let m;
  while ((m = tag.exec(rest))) {
    const [, close, name, attrs] = m;
    if (close) continue;
    const lower = name.toLowerCase();
    const cls = /class="([^"]*)"/.exec(attrs)?.[1] ?? '';
    if (lower === 'p') {
      const end = rest.indexOf('</p>', tag.lastIndex);
      if (end < 0) break;
      const inner = rest.slice(tag.lastIndex, end);
      const body = text(inner);
      const classes = cls.split(/\s+/).filter(Boolean);
      if (body.length >= MIN_CHARS && !classes.some((c) => ALLOWED_CLASSES.has(c) || PAGE_CLASSES[path]?.includes(c)) && !isSeasonalLink(classes, inner)) found.push(body);
      tag.lastIndex = end + 4;
      continue;
    }
    if (lower === 'script' || lower === 'style') { const e = rest.indexOf(`</${lower}>`, tag.lastIndex); if (e > 0) tag.lastIndex = e; continue; }
    if (lower === 'img' && /section-hero/.test(cls)) continue; // compact hero on /today, /tonight, /this-weekend sits before the H1's content by owner decision
    if (BLOCK_TAGS.has(lower) && !(lower === 'section' && /data-about-this-page/.test(attrs))) break;
    if ((lower === 'div' || lower === 'aside') && BLOCK_CLASS.test(cls)) break;
  }
  return found;
}
