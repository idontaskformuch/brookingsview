import { defineConfig } from 'astro/config';
import sitemap from '@astrojs/sitemap';
import { neon } from '@neondatabase/serverless';
import { loadEnv } from 'vite';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { statusTokensCss } from './src/lib/status-tokens.mjs';
import { holidayLastmodEntries } from './src/config/holiday-pages/lastmod.mjs';
import { countWeekItems, isThinWeek } from './src/lib/week-count.mjs';
import { MONTH_IN_REVIEW_START, monthsFromStart, monthGate, monthQueryWindow } from './src/lib/month-gate.mjs';
import { isCountedOccurrence } from './src/lib/event-occurrence.mjs';
import { FROZEN_EVENT_SOURCES, FROZEN_HIDDEN_EVENTS_ASSET, hiddenFrozenSlugs } from './src/lib/frozen-sources.mjs';
import { stripForeignGames } from './src/lib/game-owners.mjs';
import { NAV_ONLY_INDEXABLE_TOWNS, pruneNavInDist } from './src/lib/nav-prune.mjs';
import { checkNewIndexable, fetchLiveSitemapPaths, sitemapPaths } from './scripts/new-indexable.mjs';
import { builtPageIndexable } from './src/lib/index-decision.mjs';
/** The build's output dir, set in astro:build:done before the sitemap filter runs (integration 'index-decision-dir'). */
let BUILT_DIR = null;
import imageVariants from './integrations/image-variants.mjs';
import { driveLetterProblem } from './scripts/require-upper-drive.mjs';

// QA build.lowercase-drive (owner 2026-11-25): from "c:\..." the build is green with no component CSS on any page. Refuse first.
{
  const problem = driveLetterProblem(process.cwd());
  if (problem) throw new Error(problem);
}

// Statiskt bygge: all data hämtas från Neon vid build-time, sedan serveras rena
// HTML-filer från Cloudflares edge. GitHub Actions pingar deploy-hooken efter
// varje scrape+publish-körning, så innehållet är som mest en timme gammalt.
//
// site: väljs per SITE_CITY, samma variabel som site/src/lib/site-config.ts
// läser. Saknad eller okänd -> bygget stoppas (audit Fas 2, P4-3).
const SITE_URLS = {
  brookings_sd: 'https://brookingsview.com',
  moreno_valley_ca: 'https://morenovalleyview.com',
  broomfield_co: 'https://broomfieldview.com',
  glasgow: 'https://glasgowloop.co.uk',
};

// astro.config.mjs itself loads BEFORE Vite's own env pipeline populates
// import.meta.env (that's how lib/db.ts normally reads DATABASE_URL) --
// confirmed live: a plain `process.env.DATABASE_URL` read here is empty
// even in a local build that has a real `.env`, and CI sets DATABASE_URL
// as a real process env var on the build step regardless (see scrape.yml),
// so this only matters for local verification -- but the fallback matters
// there too. loadEnv() is Vite's own documented way to read `.env` from
// inside a config file specifically because of this timing gap.
const env = { ...loadEnv('', process.cwd(), ''), ...process.env };
const activeCity = env.SITE_CITY;
if (!activeCity || !Object.hasOwn(SITE_URLS, activeCity)) {
  throw new Error(`astro.config: unknown SITE_CITY ${JSON.stringify(activeCity ?? null)} (known: ${Object.keys(SITE_URLS).join(', ')})`);
}

// Evening layer verdict written by the pages during the build (lib/evening-verdict.ts). A stale file from an earlier build is removed here;
// a missing or foreign file means "noindex".
const EVENING_VERDICT_PATH = path.join(path.dirname(fileURLToPath(import.meta.url)), '.evening-verdict.json');
try { fs.rmSync(EVENING_VERDICT_PATH, { force: true }); } catch { /* nothing to remove */ }
const OPEN_LATE_VERDICT_PATH = path.join(path.dirname(fileURLToPath(import.meta.url)), '.open-late-verdict.json');
try { fs.rmSync(OPEN_LATE_VERDICT_PATH, { force: true }); } catch { /* nothing to remove */ }
// /open-late/ is indexable only with >= 5 late places (the page decides while building and writes the verdict; see lib/open-late-verdict.ts)
function openLateIndexable(townId) {
  try {
    const v = JSON.parse(fs.readFileSync(OPEN_LATE_VERDICT_PATH, 'utf8'));
    return v.townId === townId && v.indexable === true;
  } catch { return false; }
}
// /traffic/ decides its own indexing while building (standing content or 72 h / 3-read inertia; see lib/traffic-verdict.ts)
const TRAFFIC_VERDICT_PATH = path.join(path.dirname(fileURLToPath(import.meta.url)), '.traffic-verdict.json');
try { fs.rmSync(TRAFFIC_VERDICT_PATH, { force: true }); } catch { /* nothing to remove */ }
function trafficIndexable(townId) {
  try {
    const v = JSON.parse(fs.readFileSync(TRAFFIC_VERDICT_PATH, 'utf8'));
    return v.townId === townId && v.indexable === true;
  } catch { return false; }
}
// /today/ of a town with SiteConfig.todayPage decides its own indexing while building (lib/today-page.ts); null = no verdict written.
const TODAY_VERDICT_PATH = path.join(path.dirname(fileURLToPath(import.meta.url)), '.today-verdict.json');
try { fs.rmSync(TODAY_VERDICT_PATH, { force: true }); } catch { /* nothing to remove */ }
function todayVerdict(townId) {
  try {
    const v = JSON.parse(fs.readFileSync(TODAY_VERDICT_PATH, 'utf8'));
    return v.townId === townId ? v.indexable === true : null;
  } catch { return null; }
}
function eveningIndexable(townId) {
  try {
    const v = JSON.parse(fs.readFileSync(EVENING_VERDICT_PATH, 'utf8'));
    return v.townId === townId && v.indexable === true;
  } catch { return false; }
}

// Local Accent Identity. Mirrors site-config.ts's per-town `brand` field
// exactly -- same duplication tradeoff as slugifyAddress/extractZip/
// slugifyCategory below: site-config.ts reads import.meta.env.SITE_CITY at
// module scope, which isn't available yet when this file evaluates, so it
// can't be imported directly here. Keep both in sync by hand.
// Mirrors SiteConfig.noindexSite (site-config.ts): the whole site is noindex and the sitemap is empty.
const NOINDEX_SITE_TOWNS = new Set([]);

const BRAND_TOKENS = {
  brookings_sd: { accent: '#746311', accentInk: '#473d0a', accentDark: '#a08918', accentInkDark: '#c4a91c' },
  moreno_valley_ca: { accent: '#4f6b2e', accentInk: '#38491f', accentDark: '#6f9640', accentInkDark: '#8db551' },
  broomfield_co: { accent: '#2d7980', accentInk: '#124549', accentDark: '#3897a0', accentInkDark: '#30b9c4' },
  glasgow: { accent: '#5a4a9a', accentInk: '#352b63', accentDark: '#8a79d1', accentInkDark: '#b0a2ee' },
};

// Emits the per-town accent tokens as ONE plain static asset in publicDir
// (copied verbatim to dist/, no bundling/hashing, same stable URL
// "/accent-tokens.css" on every build of every town) rather than inlining
// them into BaseLayout.astro's own <style> block. This site has no single
// shared CSS file today -- Astro bundles/inlines each page's styles into
// its own per-page chunk (confirmed live: dist/_astro/*.css hashes differ
// per page, and small bundles get inlined into the page's own <head>
// entirely) -- so a change inside BaseLayout's <style> block changes either
// the raw HTML (if inlined) or the linked chunk's hash (if external) on
// EVERY page, in EVERY town, on every build from then on. A real prior
// incident (two same-day shared-code deploys that touched already-
// published pages triggered a simultaneous Google re-crawl queue across two
// towns, producing an indexing backlog that took weeks to clear) is exactly
// what this avoids for ongoing tuning: once the one <link> tag referencing
// this stable URL ships, only this file's CONTENT changes when a color is
// picked or tuned later -- no town's HTML changes again for that.
// A town with no brand override still gets a real file, explicitly pinned
// to the existing shared navy (#0b2e55) -- not an absent file relying
// solely on BaseLayout's own inline var() fallback -- so "no brand block"
// is a visible, checked-in fallback rather than an implicit one.
const brand = BRAND_TOKENS[activeCity];
// Dark mode (Fas 6): the generated stylesheet carries BOTH modes, selected the
// same way as status-tokens.css (OS preference unless the visitor forced light,
// or data-theme="dark" forced by the header toggle). A town with no brand block
// falls back to a light navy in dark mode (the shared --navy dark value).
const accentVars = (a, ink) => `  --brand-accent: ${a};\n  --brand-accent-ink: ${ink};\n`;
const accentLight = brand ? accentVars(brand.accent, brand.accentInk) : accentVars('#0b2e55', '#0b2e55');
const accentDark = brand ? accentVars(brand.accentDark, brand.accentInkDark) : accentVars('#9bbbe3', '#9bbbe3');
// --brand-accent-on-dark: text over the photo scrim (lib/city-face.ts, Fas 1a), which is dark in both themes, so it is the dark-mode ink in both.
const accentOnDark = `  --brand-accent-on-dark: ${brand ? brand.accentInkDark : '#9bbbe3'};\n`;
const accentTokensCss =
  `:root {\n${accentLight}${accentOnDark}}\n` +
  `@media (prefers-color-scheme: dark) {\n  :root:not([data-theme="light"]) {\n${accentDark.replace(/^/gm, '  ')}  }\n}\n` +
  `:root[data-theme="dark"] {\n${accentDark}}\n`;
fs.writeFileSync(path.join(process.cwd(), 'public', 'accent-tokens.css'), accentTokensCss);

// Shared status colors (ok/warn/alert) -- same stable-URL reasoning as
// accent-tokens.css above. The values live in src/lib/status-tokens.mjs, the
// same table lib/status-contrast.ts checks at build time (BaseLayout calls
// assertStatusContrast), so shipped CSS and checked contrast cannot drift.
fs.writeFileSync(path.join(process.cwd(), 'public', 'status-tokens.css'), statusTokensCss());

// Mirrors lib/home-sales.ts's slugifyAddress() exactly -- deliberately
// duplicated rather than imported, since this file runs before Vite's
// module graph (and import.meta.env) exist, the same "duplicate across
// layers" tradeoff this codebase already makes for OUTLIER_PRICE_FLOOR /
// normalize_venue() / QUORUM_NOTICE_RE.
function slugifyAddress(address) {
  return address
    .toLowerCase()
    .replace(/,.*$/, '')
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

// Mirrors lib/home-sales.ts's extractZip() exactly -- same duplication
// tradeoff as slugifyAddress above.
function extractZip(address) {
  const match = address?.match(/\b(\d{5})\b\s*$/);
  return match ? match[1] : '';
}

// Mirrors lib/jobs.ts's slugifyCategory() exactly -- same duplication
// tradeoff as slugifyAddress above.
function slugifyCategory(category) {
  return category
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

// Mirrors lib/content-slugs.ts's OLD_PREFIX_TO_PUBLIC/publicSlug() exactly --
// same duplication tradeoff as slugifyAddress above. Found missing here
// 2026-10-07 (AdSense remediation Phase 0, via a real
// verify_sitemap_noindex_disjoint.mjs run): every `/s/${s.slug}/` below used
// the raw DB slug (e.g. "vetenskap_kronika-2026-07-24"), but
// getStaticPaths() in s/[slug].astro actually builds the page at the PUBLIC
// slug (publicSlug(story.slug), e.g. "science-column-2026-07-24" -- see that
// file's own 2026-10-01 item 4 comment). The two paths never collided
// before because none of the four old-prefixed types were ever noindexed
// (only word-count-gated, and they're usually long enough not to trip it),
// so this mirror's wrong path simply never got checked against anything.
// Phase 0 made all six content-track types noindex unconditionally, which
// is what surfaced it: this mirror's noindexStoryUrls entry for e.g.
// "vetenskap_kronika-2026-07-24" could never match the real built page's
// pathname ("science-column-2026-07-24"), so the sitemap filter's
// `!noindexStoryUrls.has(pathname)` check always passed -- the real,
// noindexed page stayed listed in the sitemap anyway.
const OLD_PREFIX_TO_PUBLIC = {
  vardagsmiddag: 'recipe',
  vetenskap_kronika: 'science-column',
  kvick_essa: 'quick-essay',
  media_recension: 'review',
};
const OLD_PREFIX_RE_MIRROR = new RegExp(`^(${Object.keys(OLD_PREFIX_TO_PUBLIC).join('|')})-`);
function publicSlugMirror(dbSlug) {
  const match = dbSlug.match(OLD_PREFIX_RE_MIRROR);
  if (!match) return dbSlug;
  return OLD_PREFIX_TO_PUBLIC[match[1]] + dbSlug.slice(match[0].length - 1);
}

// AdSense "low value content" remediation, Phase A4: thin tag/category
// pages (fewer than 3 items) are noindexed in their own page frontmatter
// (jobs/category/[category].astro, home-sales/zip/[zip].astro) -- mirrored
// here so the sitemap agrees.
//
// events/[facet].astro UPDATE (2026-10-07, Broomfield sitemap fix): this was
// deliberately left unmirrored for exactly the reason above this edit --
// the real per-facet matching logic (lib/events.ts's isKidsEvent/
// isLibraryEvent/isToday/isThisWeekend, cross-source dedup in
// buildEventFeed) is genuinely non-trivial, and a wrong guess seemed worse
// than the known gap. Revisited because that "known gap" turned out to be
// a REAL, confirmed contradiction for Broomfield specifically (its events
// table has never had a working scraper -- see configs/broomfield_co.json
// -- so its 'today'/'this-weekend'/'kids'/'library' facets are
// permanently empty, permanently noindexed by the page, yet were still
// listed in its sitemap). The 'today'/'this-weekend'/'kids'/'library'
// facets are now mirrored below (search "events-facet mirror"); 'free'
// (unconditionally indexable) and 'campus' (SDSU-only, not part of this
// fix) are not. The mirror is deliberately simplified in ways that only
// ever OVERcount relative to the real page (see its own comment for which
// two) -- run scripts/verify_sitemap_noindex_disjoint.mjs against a real
// build of all three towns before trusting it, same as any other mirror
// in this file.
const MIN_TAG_PAGE_ITEMS = 3;

// Mirrors lib/noindex.ts's THIN_SCRAPED_SOURCE_TYPES / THIN_CONTENT_WORD_THRESHOLD
// / shouldNoindexStory() exactly -- same duplication tradeoff as
// slugifyAddress above. Keep both in sync: this decides which /s/<slug>/
// URLs are excluded from the sitemap, and it must agree with what the page
// itself puts in its own <meta name="robots"> (site/src/pages/s/[slug].astro),
// or a page could end up noindexed but still listed in the sitemap.
// Recipe SEO handoff: ingredients/instructions are folded into the word
// count the same way shouldNoindexStory() now does -- a vardagsmiddag row's
// real content lives in those structured fields, not just its short
// post-extraction intro `body` -- see that function's own comment for the
// live bug this fixes (every recipe permalink was silently noindexed).
// 2026-10-07, AdSense remediation Phase 0: the six generic AI content-track
// types joined this list on the lib/noindex.ts side -- see that file's own
// comment for why. Keep in sync by hand, same as every other mirror here.
const THIN_SCRAPED_SOURCE_TYPES = [
  'meeting', 'meeting_followup', 'event', 'alert',
  'culture_essay', 'editorial', 'vetenskap_kronika', 'kvick_essa', 'media_recension', 'vardagsmiddag',
];
const THIN_CONTENT_WORD_THRESHOLD = 250;
function isThinStory(sourceType, body, ingredients, instructions) {
  const isThinType = THIN_SCRAPED_SOURCE_TYPES.includes(sourceType);
  const structuredText = [...(ingredients ?? []), ...(instructions ?? [])].join(' ');
  const wordCount = `${body} ${structuredText}`.split(/\s+/).filter(Boolean).length;
  // university_digest: short body by design, the page lists the week's events itself (mirrors lib/noindex.ts)
  return isThinType || (sourceType !== 'university_digest' && wordCount < THIN_CONTENT_WORD_THRESHOLD);
}

// Broomfield handoff (2026-09-30), Issue 3: /this-week/<slug>/ pages with
// fewer than MIN_TAG_PAGE_ITEMS real items are noindexed in the page itself
// (this-week/[week].astro, via lib/week-count.mjs's isThinWeek())
// -- mirrored here so the sitemap agrees, same MIN_TAG_PAGE_ITEMS threshold
// already used for jobs/category and home-sales/zip above. Same
// duplication tradeoff as slugifyAddress/BRAND_TOKENS: site-config.ts's
// per-town timezone can't be imported here, and lib/this-week.ts's week-
// boundary math (mondayContaining/isoWeekInfo) is pure date logic with no
// DB/site-config dependency, so it's safe to copy verbatim rather than
// reimport.
//
// The per-week item count is NOT a simplified mirror any more: lib/week-count.mjs (no imports) counts superseded rows out and runs the
// events through the same cross-source dedup (lib/event-dedup.mjs) as the page, and both this file and this-week/[week].astro call it.
const THIS_WEEK_TIMEZONES = {
  brookings_sd: 'America/Chicago',
  moreno_valley_ca: 'America/Los_Angeles',
  broomfield_co: 'America/Denver',
  glasgow: 'Europe/London',
};
function townTimezone(townId) {
  if (!Object.hasOwn(THIS_WEEK_TIMEZONES, townId)) throw new Error(`astro.config: no timezone for town ${JSON.stringify(townId)}`);
  return THIS_WEEK_TIMEZONES[townId];
}
// Mirrors siteConfig.meetingsHaveTime (lib/meeting-day.mjs): meeting dates are real instants read in the town's zone, except
// Brookings' bare Legistar dates. week-count.test.ts fails if this disagrees with site-config.ts.
const THIS_WEEK_MEETINGS_HAVE_TIME = {
  brookings_sd: false,
  moreno_valley_ca: true,
  broomfield_co: true,
  glasgow: true,
};

function localDatePartsMirror(instant, timeZone) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone, year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(instant);
  const get = (t) => Number(parts.find((p) => p.type === t).value);
  return { y: get('year'), m: get('month'), d: get('day') };
}

// Mirrors lib/this-week.ts's utcMidnight() -- UTC midnight of the given
// calendar date, used (via localDatePartsMirror) as the events-facet
// mirror's own "today," exactly like lib/events.ts's todayUtcMidnight().
function utcMidnightMirror({ y, m, d }) {
  return new Date(Date.UTC(y, m - 1, d));
}

function isoWeekSlugMirror({ y, m, d }) {
  const date = new Date(Date.UTC(y, m - 1, d));
  const dayNum = (date.getUTCDay() + 6) % 7; // 0=Mon
  date.setUTCDate(date.getUTCDate() - dayNum); // back up to that week's Monday
  const thursday = new Date(date.getTime());
  thursday.setUTCDate(thursday.getUTCDate() + 3);
  const isoYear = thursday.getUTCFullYear();
  const jan4 = new Date(Date.UTC(isoYear, 0, 4));
  const jan4DayNum = (jan4.getUTCDay() + 6) % 7;
  const week1Monday = new Date(jan4.getTime() - jan4DayNum * 86_400_000);
  const isoWeek = Math.round((date.getTime() - week1Monday.getTime()) / (7 * 86_400_000)) + 1;
  return `${isoYear}-w${String(isoWeek).padStart(2, '0')}`;
}

// Render-window handoff: mirrors site/src/lib/site-config.ts's
// CITIES.moreno_valley_ca.renderWindow.homeSales exactly -- same
// duplication tradeoff as slugifyAddress above (site-config.ts can't be
// imported here, same import.meta.env timing issue that file's own
// comment already documents). 24 months, signed off 2026-09-12 (12 was
// tried first the same day and reverted -- see site-config.ts's own
// comment on this value for why: Riverside County's data carries ~11-13
// months of built-in reporting lag, so a window measured from TODAY needs
// real headroom, not just the raw lag amount). Keep this in sync BY HAND
// with site-config.ts's own value, or this thin-page count silently
// drifts from what home-sales/zip/[zip].astro's own getStaticPaths
// actually builds.
const RENDER_WINDOW_HOME_SALES_MONTHS = 12; // keep equal to site-config.ts moreno_valley_ca renderWindow.homeSales (render-window.test.ts checks)
function isWithinRenderWindowMirror(saleDate, months) {
  if (months === null || !saleDate) return true;
  const cutoff = new Date();
  cutoff.setMonth(cutoff.getMonth() - months);
  return new Date(saleDate) >= cutoff;
}

// Mirrors lib/cross-site-canonical.ts's CROSS_SITE_CANONICAL_ORIGINS
// exactly -- same duplication tradeoff as slugifyAddress above. A
// non-origin town's page for one of these types carries a cross-domain
// <link rel="canonical"> (Phase C: cross-site duplication remediation),
// so it has no business also being advertised as this town's own
// indexable URL in ITS sitemap -- same "don't contradict the page's own
// signal" principle as noindexStoryUrls above, just via canonical instead
// of noindex (Google's own guidance: don't combine the two, one signal is
// enough).
const CROSS_SITE_CANONICAL_ORIGINS = {
  vardagsmiddag: 'brookings_sd',
  media_recension: 'moreno_valley_ca',
  vetenskap_kronika: 'broomfield_co',
};

// AdSense "low value content" remediation, Phase A4: every one of these
// top-level pages unconditionally or conditionally redirects via
// `Astro.redirect(...)` in its own frontmatter (grep `Astro\.redirect\(`
// under site/src/pages to re-verify this list is complete -- most redirect
// to `/` when a town/feature is inactive, but this-week/index.astro
// always bounces to the current week's own page). Astro's static output
// still builds a real stub HTML file for every such redirect -- confirmed
// live TWICE: Brookings' own sitemap carried `/home-sales/` and
// `/home-sales/archive/` despite Brookings having zero property_sales data,
// and this exact list's first version still missed `/reviews/` and
// `/this-week/` because they redirect to a URL other than `/` -- caught by
// scripts/verify_sitemap_noindex_disjoint.mjs actually reading a real
// build's dist/ output, not by re-reading this list by eye. Mirrors each
// page's own gate condition and site-config.ts's CITIES table exactly
// (duplicated, not imported -- same tradeoff as slugifyAddress above).
// Keep both in sync: a page's gate condition changing without a matching
// update here silently lets a stub back into the sitemap. (The three
// dynamic-route redirects -- city-hall/projects/[slug].astro,
// facilities/[slug].astro, home-sales/[slug].astro's "0 sales" branch --
// are excluded from this list on purpose: getStaticPaths() only ever
// generates pages for rows that exist, so those branches are unreachable
// dead code in a static build and never produce a stub file.)
// Towns with siteConfig.capitalProjects (Fas 5 source 2): same list as TOWN_GATED_PAGES' /projects/ entry below.
const CAPITAL_PROJECT_TOWNS = ['broomfield_co'];
const TOWN_GATED_PAGES = [
  { path: '/burro-bonanza/', activeFor: ['moreno_valley_ca'] },
  { path: '/home-sales/', activeFor: ['moreno_valley_ca'] },
  { path: '/home-sales/archive/', activeFor: ['moreno_valley_ca'] },
  // Phase 8 ("Month in <Town>") -- moreno_valley_ca only today. Only the
  // static hub (/month/) needs an entry here; /month/<yyyy-mm>/ detail
  // pages are dynamic (getStaticPaths-driven) and naturally produce zero
  // stub files for any other town, same exclusion-by-construction as
  // city-hall/projects/[slug].astro etc. (see this array's own header
  // comment).
  { path: '/month/', activeFor: ['moreno_valley_ca'] },
  { path: '/sports/', activeFor: ['moreno_valley_ca'] },
  { path: '/farm-report/', activeFor: ['brookings_sd'] },
  { path: '/jackrabbits/', activeFor: ['brookings_sd'] },
  { path: '/game-day/', activeFor: ['brookings_sd'] },
  // A "How do I..." page since Fas 3 (config/city-answers): Brookings' guide (K1) and Broomfield's (B2).
  { path: '/trash-recycling/', activeFor: ['brookings_sd', 'broomfield_co'] },
  // Fas 3 "How do I..." hub: towns with answer pages in config/city-answers/index.ts (the answer pages themselves are a dynamic route).
  { path: '/how-do-i/', activeFor: ['moreno_valley_ca', 'brookings_sd', 'broomfield_co'] },
  { path: '/winter-guide/', activeFor: ['brookings_sd'] },
  { path: '/how-city-council-works/', activeFor: ['brookings_sd'] },
  { path: '/sdsu-campus-open-to-public/', activeFor: ['brookings_sd'] },
  { path: '/play/', activeFor: ['brookings_sd'] },
  { path: '/university/', activeFor: ['brookings_sd'] },
  { path: '/vail-resorts/', activeFor: ['broomfield_co'] },
  // Fas 5 source 2 (owner 2026-11-20): towns with siteConfig.capitalProjects (src/lib/capital-projects.test.ts checks the mirror).
  { path: '/projects/', activeFor: ['broomfield_co'] },
  // Election 2026 /vote/: every town has an enabled `election` block today (config/election.ts); a town
  // without one redirects, so it must be listed here before it can be dropped from the sitemap.
  { path: '/vote/', activeFor: ['brookings_sd', 'moreno_valley_ca', 'broomfield_co'] },
  // /election-results/ (election 2026 phase 2): same three towns as /vote/ (each has an `election.results` block).
  { path: '/election-results/', activeFor: ['brookings_sd', 'moreno_valley_ca', 'broomfield_co'] },
  // reviews.astro is gone (SPEC Fas 13c, 2026-11-16; the Worker answers 410 via GONE_SECTIONS). The entry stays as a
  // guard so a returning stub never reaches the sitemap.
  { path: '/reviews/', activeFor: ['brookings_sd', 'broomfield_co'] },
  // The current week's page again, canonical on /this-week/<slug>/ (indexed separately), in every town since F18
  // (2026-11-13; it was a redirect before): out of the sitemap because its canonical is another URL.
  { path: '/this-week/', activeFor: [] },
  // Feature-flag-gated (not town-gated) -- mirrors CITIES' hasClosureWatch/
  // hasWorkplaceWatch/hasNewInTown booleans in site-config.ts exactly.
  { path: '/closures/', activeFor: ['brookings_sd', 'moreno_valley_ca'] },
  { path: '/workplace-watch/', activeFor: ['moreno_valley_ca', 'broomfield_co'] },
  // hasNewInTown is false for all three towns today (the Brave-search
  // pipeline behind it isn't built yet -- see configs/*.json's new_in_town
  // "_notes") -- a pure stub everywhere until that ships.
  { path: '/new-in-town/', activeFor: [] },
  // /help/ (spec help-resources Phase 3): mirrors siteConfig.help.enabled (owner 2026-11-28: on in Moreno Valley and Glasgow).
  // Turning a town on = its help.enabled AND this list; the page is a stub under HELP_MIN_ENTRIES (Brookings 3, Broomfield 3).
  { path: '/help/', activeFor: ['moreno_valley_ca', 'glasgow'] },
  // What's On: hasWhatsOn is true for all three towns as of the Phase 7
  // venue-curation follow-up (Moreno Valley/Broomfield needed their own
  // venue curation before enabling -- see site-config.ts's own ticketmaster
  // comments for each). There are no detail pages (SPEC Fas 13a).
  { path: '/whats-on/', activeFor: ['brookings_sd', 'moreno_valley_ca', 'broomfield_co', 'glasgow'] },
];

/**
 * Real per-page lastmod dates for the sitemap (SEO Fas 1.1). A bare
 * sitemap() with no serialize() either omits lastmod or -- worse --
 * @astrojs/sitemap can stamp every URL with the CURRENT BUILD time, which
 * actively lies to Google: a project page untouched for two months looks
 * freshly edited on every hourly rebuild. Queried directly here rather
 * than via lib/db.ts (which assumes import.meta.env, not available in this
 * plain-Node config context) -- one broad query per table, same
 * "fetch once, look up per URL" shape as the rest of this codebase's
 * "fetch broad once" pattern (see lib/events.ts).
 */
async function buildLastmodMap(townId, databaseUrl) {
  const map = new Map();
  // Individual home-sale parcel pages are always excluded from the
  // sitemap (AdSense "low value content" remediation, Phase A2 -- thin,
  // derivative content against Riverside County's own public assessor
  // report, noindexed unconditionally in home-sales/[slug].astro
  // regardless of sale recency) -- built alongside lastmod since it
  // reuses the exact same parcels query below. The aggregate /home-sales
  // table, its ZIP facets, and the monthly digest are untouched -- only
  // per-parcel URLs ever land here.
  const noindexHomeSaleUrls = new Set();
  // Thin tag/category pages (jobs/category/*, home-sales/zip/*) -- see
  // MIN_TAG_PAGE_ITEMS' own comment above.
  //
  // AdSense "low value content" remediation, Phase 0 (2026-10-07): the four
  // content-track archive index pages carried an unconditional `noindex` prop
  // (the page files were removed in SPEC Fas 13c, 2026-11-16; the entries stay as a guard) --
  // a path-shape check, not a DB query, same reasoning as the
  // isWhatsOnDetailPage check in the sitemap filter below: these are
  // top-level static pages with no per-row data to query, always noindexed,
  // never conditionally. /reviews/ redirects away for Moreno Valley (see
  // TOWN_GATED_PAGES/excludedGatedPages above) -- adding it here too is
  // harmless for that town (the Set just never matches a pathname that was
  // never built).
  // /vail-resorts/ (Broomfield) joined 2026-10-21: a headline+link mirror of Vail Resorts' newsroom, noindex in the page itself.
  // 2026-10-22 (owner, Brookings AdSense review): /jobs/ (+ every category, below), every /events/<facet>/,
  // /events/past/ and /offline/ are noindex in the page itself -- mirrored here.
  // /tonight/ and /this-weekend/ (evening layer, step 7): NOT in this set. The pages decide (threshold verdict AND the owner's yes, lib/evening-verdict.ts),
  // write the answer to .evening-verdict.json and the sitemap filter below reads it, so tag and sitemap cannot disagree.
  // /play/ (Brookings) and /burro-bonanza/ (Moreno) are games, noindex in the page (SPEC Fas 13b, owner 2026-11-16).
  const noindexThinPageUrls = new Set(['/reviews/', '/recipes/', '/editorials/', '/columns/', '/vail-resorts/',
    '/jobs/', '/events/past/', '/offline/', '/university/weeks/', '/_design/', '/play/', '/burro-bonanza/',
    ...['today', 'this-weekend', 'free', 'kids', 'library', 'outdoor', 'campus'].map((f) => `/events/${f}/`)]);
  // Quiet sections (SiteConfig.quietSections, owner 2026-10-23): reachable, noindex in the page, out of the sitemap here. Mirrors
  // site-config.ts by hand; src/lib/quiet-sections.test.ts fails if the two disagree.
  const QUIET_PAGES = { brookings_sd: ['/traffic/'], broomfield_co: ['/events/', '/workplace-watch/', '/jobs/', '/vail-resorts/'] };
  for (const p of QUIET_PAGES[townId] ?? []) noindexThinPageUrls.add(p);
  // Sections a town has switched off (SiteConfig.disabledSections) still build a stub page that redirects home and carries noindex;
  // keep those out of the sitemap. Mirrors site-config.ts by hand; src/lib/disabled-sections-sitemap.test.ts fails if the two disagree.
  const DISABLED_PAGES = { glasgow: ['/traffic/', '/jobs/', '/advertising/', '/reviews/', '/recipes/', '/editorials/', '/columns/'] };
  for (const p of DISABLED_PAGES[townId] ?? []) noindexThinPageUrls.add(p);
  // /safety/ exists only where siteConfig.safetyNotices is set (mirror, checked by src/lib/safety-view.test.ts); elsewhere it is a redirect stub and stays out of the sitemap.
  const SAFETY_TOWNS_MIRROR = ['moreno_valley_ca', 'broomfield_co'];
  if (!SAFETY_TOWNS_MIRROR.includes(townId)) noindexThinPageUrls.add('/safety/');
  // Election 2026, owner B4 (2026-11-11), mirrors lib/election.ts so the sitemap and the noindex tag never disagree:
  // /vote/ is noindex from the day after Election Day (isVoteOver), /election-results/ from 1 December
  // (isPastResultsIndexWindow, Election Day + 28), both by the town's own calendar date.
  {
    const { y, m, d } = localDatePartsMirror(new Date(), THIS_WEEK_TIMEZONES[townId] ?? 'UTC');
    const localToday = `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    if (localToday > '2026-11-03') noindexThinPageUrls.add('/vote/');
    if (localToday >= '2026-12-01') noindexThinPageUrls.add('/election-results/');
    // Towns whose results block is link-only (config/election.ts results.live false): the page copies no numbers and is always noindex
    // (SPEC Fas 13b punkt 6). src/lib/thin-pages-13b.test.ts fails if this list and the config disagree.
    const ELECTION_RESULTS_LINK_ONLY = ['moreno_valley_ca'];
    if (ELECTION_RESULTS_LINK_ONLY.includes(townId)) noindexThinPageUrls.add('/election-results/');
  }
  // Holiday pages (/thanksgiving/, /veterans-day/, /christmas/, /holidays/) are never noindex (owner 2026-11-04, evergreen pages), so there is
  // nothing to mirror here; a town without one gets no file at all (pages/[holiday].astro), hence no sitemap entry.
  // Town/feature-gated stub pages excluded for THIS build's town -- see
  // TOWN_GATED_PAGES' own comment above.
  const excludedGatedPages = new Set(
    TOWN_GATED_PAGES.filter((p) => !p.activeFor.includes(townId)).map((p) => p.path),
  );
  // e.g. `astro check`'s CI job deliberately runs with no DATABASE_URL
  // (see tests.yml) -- an empty map just means no lastmod hints, never a
  // build failure.
  if (!databaseUrl) {
    return {
      map, noindexHomeSaleUrls, excludedGatedPages, noindexStoryUrls: new Set(),
      noindexThinPageUrls, crossCanonicalStoryUrls: new Set(),
    };
  }
  const sql = neon(databaseUrl);

  const noindexStoryUrls = new Set();
  const crossCanonicalStoryUrls = new Set();
  // Frozen sources (lib/frozen-sources.mjs, the same lookup as lib/db.ts frozenHidden()): those stories are not built, so never listed or counted.
  const frozen = FROZEN_EVENT_SOURCES[townId];
  const frozenHiddenSlugs = frozen ? hiddenFrozenSlugs(await sql`
    SELECT DISTINCT s.slug, s.occurs_at, ev.source
      FROM stories s
      JOIN events ev ON ev.town_id = s.town_id
       AND (s.slug = 'event-' || ev.id::text OR (s.slug LIKE 'event-series-%' AND ev.url = s.source_url))
     WHERE s.town_id = ${townId} AND s.source_type = 'event' AND ev.source = ANY(${Object.keys(frozen)}::text[])
  `, frozen, THIS_WEEK_TIMEZONES[townId]) : [];
  const stories = await sql`
    SELECT slug, published_at, source_type, body, generated_by, ingredients, instructions, occurs_at, title, venue_raw, source_url, superseded_by_slug, is_recurring_series FROM stories
     WHERE town_id = ${townId} AND slug != ALL(${frozenHiddenSlugs}::text[])
  `;
  for (const s of stories) {
    const storyPathname = `/s/${publicSlugMirror(s.slug)}/`;
    map.set(storyPathname, s.published_at);
    // generated_by === 'data_pending': mirrors s/[slug].astro's own
    // pre-existing noindex rule for "not yet released" placeholders (see
    // that page's own comment) -- folded in here alongside the new
    // thin-content rule so both reasons a story can be noindexed are
    // reflected in the sitemap, not just the new one.
    //
    // s.published_at === null: mirrors lib/noindex.ts's shouldNoindexStory()
    // published_at check exactly -- an "unpublished" row (see
    // NEEDS-HUMAN-REVIEW.md's quarantine rows) must not be advertised in the
    // sitemap as indexable just because it isn't thin. Confirmed live
    // 2026-09-03 this mirror had drifted from the page's own noindex logic
    // the same way the module comment above already warns about.
    // String(...).startsWith('ai:') mirrors lib/ai-text.ts isAiText(): model text is withheld, so the permalink is an empty shell
    // the word count is of the text the page prints (nothing for a model-written row), like lib/noindex.ts
    const isAiRow = String(s.generated_by ?? '').startsWith('ai:');
    if (s.generated_by === 'data_pending' || isAiRow || s.published_at === null || isThinStory(s.source_type, isAiRow ? '' : s.body, s.ingredients, s.instructions)) {
      noindexStoryUrls.add(storyPathname);
    }
    const canonicalOrigin = CROSS_SITE_CANONICAL_ORIGINS[s.source_type];
    if (canonicalOrigin && canonicalOrigin !== townId) {
      crossCanonicalStoryUrls.add(storyPathname);
    }
  }

  // CIP rows (source_type 'cip_page', Fas 5 source 2) are /projects/<slug>/, not /city-hall/projects/ (getProjects() has the same filter).
  const projects = await sql`SELECT slug, updated_at FROM projects p WHERE town_id = ${townId} AND (to_jsonb(p) ->> 'source_type') IS DISTINCT FROM 'cip_page'`;
  for (const p of projects) map.set(`/city-hall/projects/${p.slug}/`, p.updated_at);
  // Mirrors lib/project-noindex.ts MIN_INDEXABLE_PROJECTS_HUB (getProjects() has the same WHERE): the hub is noindex under 3 projects.
  const MIN_INDEXABLE_PROJECTS_HUB = 3;
  if (projects.length < MIN_INDEXABLE_PROJECTS_HUB) noindexThinPageUrls.add('/city-hall/projects/');

  // Phase 6: mirrors site/src/lib/project-noindex.ts's shouldNoindexProject()
  // exactly -- noindex until >=2 updates or a real confirmed (non-'pending')
  // outcome exists. Duplicated here rather than imported for the same
  // reason as this file's own isThinStory()/BRAND_TOKENS duplication
  // comments above: astro.config.mjs never imports a site/src/lib module.
  // Keep the two copies in sync by hand -- scripts/verify_sitemap_noindex_
  // disjoint.mjs catches drift against the page's own <meta robots> tag.
  const projectUpdateStats = await sql`
    SELECT p.slug, count(u.id) AS n_updates,
           count(u.id) FILTER (WHERE u.outcome <> 'pending') AS n_confirmed
      FROM projects p LEFT JOIN project_updates u ON u.project_id = p.id
     WHERE p.town_id = ${townId} AND (to_jsonb(p) ->> 'source_type') IS DISTINCT FROM 'cip_page'
     GROUP BY p.slug
  `;
  for (const row of projectUpdateStats) {
    const nUpdates = Number(row.n_updates);
    const nConfirmed = Number(row.n_confirmed);
    if (nUpdates < 2 && nConfirmed === 0) {
      noindexThinPageUrls.add(`/city-hall/projects/${row.slug}/`);
    }
  }

  // /projects/ + /projects/<slug>/ (Fas 5 source 2): mirrors pages/projects/index.astro (noindex while no listed project) and
  // [slug].astro (lib/project-noindex.ts shouldNoindexProject(): fewer than 2 updates; a CIP change is never a confirmed outcome).
  // Before migration 074 the columns do not exist: no CIP pages are built then, and the hub is the empty, noindexed state.
  if (CAPITAL_PROJECT_TOWNS.includes(townId)) {
    let cip = [];
    try {
      cip = await sql`
        SELECT p.slug, p.updated_at, p.delisted_at, count(u.id) AS n_updates
          FROM projects p LEFT JOIN project_updates u ON u.project_id = p.id AND u.source_type = 'cip_page'
         WHERE p.town_id = ${townId} AND p.source_type = 'cip_page'
         GROUP BY p.slug, p.updated_at, p.delisted_at
      `;
    } catch (err) {
      if (!/column .* does not exist/i.test(String(err?.message ?? ''))) throw err;
    }
    if (!cip.some((row) => row.delisted_at === null)) noindexThinPageUrls.add('/projects/');
    for (const row of cip) {
      map.set(`/projects/${row.slug}/`, row.updated_at);
      if (Number(row.n_updates) < 2) noindexThinPageUrls.add(`/projects/${row.slug}/`);
    }
  }

  // Mirrors HELP_CATEGORIES (lib/db.ts, db/help_places.py; tests/test_help_places.py): no /facilities/ page, so never in the sitemap.
  const HELP_CATEGORIES = ['food_pantry', 'meal_program', 'warm_space', 'assistance_program', 'free_clinic'];
  const facilities = await sql`
    SELECT slug, verified_date FROM places
     WHERE town_id = ${townId} AND verified_date IS NOT NULL
       AND NOT (category = ANY(${HELP_CATEGORIES}::text[]))
  `;
  for (const f of facilities) map.set(`/facilities/${f.slug}/`, f.verified_date);

  // /facilities/<slug>/ thin-page mirror (Phase 2, item 2f part 1,
  // 2026-10-08): mirrors facilities/[slug].astro's own `isThinFacility =
  // !address && !phone && !hours_text && hours.length === 0`. Not a
  // simplified approximation like the events-facet mirror above -- the
  // EXISTS subquery gives exact parity with the real page's structured-
  // hours check (place_hours rows), no overcounting needed here.
  // Mirrors lib/noindex.ts THIN_FACILITY_MIN_OWN_WORDS (every town, owner B9 2026-11-16); src/lib/thin-facility-mirror.test.ts fails if they disagree.
  const THIN_FACILITY_MIN_OWN_WORDS = 25;
  // Mirrors VENUE_CATEGORIES (lib/db.ts; src/lib/venue-category.test.ts fails if they disagree): always noindex, never in the sitemap.
  const VENUE_CATEGORIES = ['bar_brewery', 'music_venue', 'shopping'];
  const thinFacilities = await sql`
    SELECT p.slug, p.category,
           (p.address IS NULL OR p.address = '') AS no_address,
           (p.phone IS NULL OR p.phone = '') AS no_phone,
           (p.hours_text IS NULL OR p.hours_text = '') AS no_hours_text,
           NOT EXISTS(SELECT 1 FROM place_hours ph WHERE ph.place_id = p.id AND NOT ph.time_unknown) AS no_structured_hours,
           (p.street_address IS NULL OR p.street_address = '') AS no_street,
           (p.services IS NULL OR cardinality(p.services) = 0) AS no_services,
           p.description AS description, p.services AS services
      FROM places p
     WHERE p.town_id = ${townId}
       AND NOT (p.category = ANY(${HELP_CATEGORIES}::text[]))
  `;
  for (const f of thinFacilities) {
    if (VENUE_CATEGORIES.includes(f.category)) noindexThinPageUrls.add(`/facilities/${f.slug}/`);
    // Second condition mirrors facilities/[slug].astro's added stub rule (2026-10-23): no street address,
    // phone, hours or services.
    if ((f.no_address && f.no_phone && f.no_hours_text && f.no_structured_hours)
      || (f.no_street && f.no_phone && f.no_hours_text && f.no_structured_hours && f.no_services)) {
      noindexThinPageUrls.add(`/facilities/${f.slug}/`);
    }
    // Text-thin rule (owner 2026-10-28, every town since B9 2026-11-16): the facility's own text (description + services) under the minimum.
    const words = (t) => String(t ?? '').split(/\s+/).filter(Boolean).length;
    if (words(f.description) + words((f.services ?? []).join(' ')) < THIN_FACILITY_MIN_OWN_WORDS) noindexThinPageUrls.add(`/facilities/${f.slug}/`);
  }

  // property_sales only exists for Moreno Valley (Riverside County's
  // assessor report doesn't cover South Dakota) -- same naturally-empty-
  // elsewhere pattern as getPropertySaleParcels() in lib/db.ts.
  if (townId === 'moreno_valley_ca') {
    const parcels = await sql`
      SELECT DISTINCT ON (pin) pin, address, sale_date
        FROM property_sales
       WHERE town_id = ${townId} AND pin IS NOT NULL
       ORDER BY pin, sale_date DESC
    `;
    // Mirrors lib/home-sales.ts homeSalesStale() (HOME_SALES_STALE_DAYS 120, owner B6): the hub and the digest archive are noindex
    // while the newest recorded sale is older than that. src/lib/thin-pages-13b.test.ts fails if the two numbers disagree.
    const HOME_SALES_STALE_DAYS = 120;
    // Same row as getRecentPropertySales()[0] (newest sale_date over all rows, pin or not).
    const [{ newest }] = await sql`SELECT max(sale_date) AS newest FROM property_sales WHERE town_id = ${townId}`;
    if (newest && Date.now() - new Date(newest).getTime() > HOME_SALES_STALE_DAYS * 86_400_000) {
      noindexThinPageUrls.add('/home-sales/');
      noindexThinPageUrls.add('/home-sales/archive/');
    }
    for (const p of parcels) {
      if (!p.address) continue;
      const pathname = `/home-sales/${slugifyAddress(p.address)}/`;
      if (p.sale_date) map.set(pathname, p.sale_date);
      noindexHomeSaleUrls.add(pathname);
    }
  }

  // jobs isn't town-restricted (see jobs.astro's own "no town redirect"
  // reasoning) -- built for all three towns. Mirrors getJobsInWindow()
  // (JOBS_MAX_AGE_DAYS=45, no LIMIT): category pages are built from the
  // whole deduped window since audit Fas 6b, and every category in the
  // window is a superset of the ones dedupe leaves.
  const jobs = await sql`
    SELECT category FROM jobs
     WHERE town_id = ${townId}
       AND (posted_at IS NULL OR posted_at >= now() - interval '45 days')
  `;
  // Mirrors lib/jobs.ts JOB_CATEGORY_ALIASES / canonicalJobCategory() (P6-10): an Adzuna label for one of our own categories is that
  // category's page. src/lib/jobs.test.ts fails if this copy, lib/jobs.ts and the parser disagree.
  const JOB_CATEGORY_ALIASES = { 'Healthcare & Nursing Jobs': 'Healthcare & Nursing', 'Logistics & Warehouse Jobs': 'Warehouse & Logistics', 'Retail Jobs': 'Retail', 'Customer Services Jobs': 'Customer Service', 'Trade & Construction Jobs': 'Construction & Trades', 'Admin Jobs': 'Administrative & Office' };
  const jobCategoryCounts = new Map();
  for (const j of jobs) {
    if (!j.category) continue;
    const category = JOB_CATEGORY_ALIASES[j.category] ?? j.category;
    jobCategoryCounts.set(category, (jobCategoryCounts.get(category) ?? 0) + 1);
  }
  for (const category of jobCategoryCounts.keys()) {
    noindexThinPageUrls.add(`/jobs/category/${slugifyCategory(category)}/`); // all job categories noindex (2026-10-22)
  }

  // property_sales only exists for Moreno Valley -- home-sales/zip/[zip].astro
  // is naturally never built elsewhere (getStaticPaths returns [] there).
  // Mirrors getRecentPropertySales(5000)'s call shape from that page exactly.
  if (townId === 'moreno_valley_ca') {
    const zipSales = await sql`
      SELECT address, sale_date FROM property_sales
       WHERE town_id = ${townId}
       ORDER BY sale_date DESC
       LIMIT 5000
    `;
    const zipCounts = new Map();
    for (const s of zipSales) {
      if (!isWithinRenderWindowMirror(s.sale_date, RENDER_WINDOW_HOME_SALES_MONTHS)) continue;
      const zip = extractZip(s.address);
      if (!zip) continue;
      zipCounts.set(zip, (zipCounts.get(zip) ?? 0) + 1);
    }
    for (const [zip, count] of zipCounts) {
      if (count < MIN_TAG_PAGE_ITEMS) noindexThinPageUrls.add(`/home-sales/zip/${zip}/`);
    }
  }

  // /month/<yyyy-mm>/ noindex (owner condition 7, rows per module since audit Fas 7a): the SAME gate function as the page
  // (lib/month-gate.mjs monthGate()), fed the same rows -- the WHEREs below match lib/db.ts getMeetingDecisionsInMonth,
  // getProjectUpdatesInMonth, getPropertySalesInMonth, getEventStoriesOccurringBetween, getTrafficIncidentsFirstSeenInMonth,
  // getJobsFirstScrapedInMonth and their first-ever floors, fetched once from the first page month's window onwards.
  // Only the SQL is a hand-kept copy; scripts/verify_sitemap_noindex_disjoint.mjs catches drift against the page's robots tag.
  if (townId in MONTH_IN_REVIEW_START) {
    const monthTz = townTimezone(townId);
    const months = monthsFromStart(townId, monthTz);
    if (months.length > 0) {
      const from = monthQueryWindow(months[0].year, months[0].month).start.toISOString();
      const [decisionRows, projectRows, salesRows, eventRows, trafficRows, jobRows,
        [decisionsFloor], [projectsFloor], [eventsFloor], [trafficFloor], [jobsFloor]] = await Promise.all([
        sql`SELECT m.meeting_date FROM meeting_decisions md JOIN meetings m ON m.id = md.meeting_id WHERE m.town_id = ${townId} AND m.meeting_date >= ${from}`,
        sql`SELECT u.entry_date, p.slug AS project_slug FROM project_updates u JOIN projects p ON p.id = u.project_id WHERE p.town_id = ${townId} AND u.entry_date >= ${from}`,
        sql`SELECT sale_date FROM property_sales WHERE town_id = ${townId} AND sale_date >= ${from.slice(0, 10)}`,
        sql`SELECT slug, superseded_by_slug, occurs_at FROM stories WHERE town_id = ${townId} AND source_type = 'event' AND published_at IS NOT NULL AND occurs_at >= ${from} AND slug != ALL(${frozenHiddenSlugs}::text[])`, // FROZEN_FILTER, like the page
        sql`SELECT created_at FROM traffic_incidents WHERE town_id = ${townId} AND created_at >= ${from}`,
        sql`SELECT created_at, title, company FROM jobs WHERE town_id = ${townId} AND created_at >= ${from}`,
        sql`SELECT MIN(m.meeting_date) AS floor FROM meeting_decisions md JOIN meetings m ON m.id = md.meeting_id WHERE m.town_id = ${townId}`,
        sql`SELECT MIN(u.entry_date) AS floor FROM project_updates u JOIN projects p ON p.id = u.project_id WHERE p.town_id = ${townId}`,
        sql`SELECT MIN(published_at) AS floor FROM stories WHERE town_id = ${townId} AND source_type = 'event' AND superseded_by_slug IS NULL`,
        sql`SELECT MIN(created_at) AS floor FROM traffic_incidents WHERE town_id = ${townId}`,
        sql`SELECT MIN(created_at) AS floor FROM jobs WHERE town_id = ${townId}`,
      ]);
      const data = {
        decisions: { rows: decisionRows, floor: decisionsFloor.floor },
        projects: { rows: projectRows, floor: projectsFloor.floor },
        sales: { rows: salesRows },
        events: { rows: eventRows.filter(isCountedOccurrence), floor: eventsFloor.floor }, // lib/event-occurrence.mjs, like the page
        traffic: { rows: trafficRows, floor: trafficFloor.floor },
        jobs: { rows: jobRows, floor: jobsFloor.floor },
      };
      const meetingsHaveTime = THIS_WEEK_MEETINGS_HAVE_TIME[townId] ?? false;
      for (const { year, month } of months) {
        if (!monthGate(data, year, month, monthTz, meetingsHaveTime).indexable) noindexThinPageUrls.add(`/month/${year}-${String(month).padStart(2, '0')}/`);
      }
    }
  }

  // /this-week/<slug>/ thin-week mirror -- see THIS_WEEK_TIMEZONES' own
  // comment above for the counting caveat. A week only gets a page (per
  // [week].astro's own getStaticPaths) if a real 'weekly' story exists for
  // it, or it's the current week -- so those are the only slugs checked.
  const thisWeekTz = townTimezone(townId);
  const pageWeekSlugs = new Set([isoWeekSlugMirror(localDatePartsMirror(new Date(), thisWeekTz))]);
  for (const s of stories) {
    if (s.occurs_at && s.source_type === 'weekly') pageWeekSlugs.add(isoWeekSlugMirror(localDatePartsMirror(new Date(s.occurs_at), thisWeekTz)));
  }

  const projectUpdates = await sql`
    SELECT u.meeting_date FROM project_updates u JOIN projects p ON p.id = u.project_id
     WHERE p.town_id = ${townId} AND u.meeting_date IS NOT NULL
  `;
  // The same arts query as lib/db.ts getAllArtsEvents() (Brookings only, like the page)
  const artsEvents = townId === 'brookings_sd' ? await sql`
    SELECT title, starts_at, event_url, location FROM sdsu_events
     WHERE town_id = ${townId} AND bucket = 'arts_culture' AND NOT is_filtered ORDER BY starts_at ASC LIMIT 1000` : [];
  let gameStarts = [];
  let regionalGameDates = [];
  if (townId === 'brookings_sd') {
    // Mirrors getSeasonGames (lib/db.ts): sport_events of program 'sdsu', current season (1 Aug - 31 Jul in the town's zone), scheduled or final.
    const nowParts = localDatePartsMirror(new Date(), thisWeekTz);
    const seasonYear = nowParts.m >= 8 ? nowParts.y : nowParts.y - 1;
    const games = await sql`SELECT start_at FROM sport_events
      WHERE town_id = ${townId} AND program_id = 'sdsu' AND status IN ('scheduled', 'final') AND withdrawn_at IS NULL
        AND start_at >= make_timestamptz(${seasonYear}, 8, 1, 0, 0, 0, ${thisWeekTz})
        AND start_at < make_timestamptz(${seasonYear + 1}, 8, 1, 0, 0, 0, ${thisWeekTz})`;
    gameStarts = games.map((g) => g.start_at);
  } else {
    const regionalGames = await sql`SELECT game_date FROM regional_sports_games WHERE town_id = ${townId} AND game_date IS NOT NULL`;
    regionalGameDates = regionalGames.map((g) => g.game_date);
  }
  // One counting function for this filter and for this-week/[week].astro's own noindex (lib/week-count.mjs): superseded rows out, cross-source dedup in.
  const weekItemCounts = countWeekItems({ stories, artsEvents, projectUpdates, gameStarts, regionalGameDates }, thisWeekTz,
    THIS_WEEK_MEETINGS_HAVE_TIME[townId] ?? false);

  // Only the newest RECENT_WEEKS_INDEXED weeks stay indexable -- mirrors lib/this-week.ts's
  // recentWeekSlugs(): older /this-week/<week>/ pages AND their /s/weekly-* stories are noindex.
  // Per-town override mirrors SiteConfig.recentWeeksIndexed (Broomfield 1 = only the current week); src/lib/recent-weeks-mirror.test.ts fails if they disagree.
  const RECENT_WEEKS_OVERRIDE = { broomfield_co: 1 };
  const RECENT_WEEKS_INDEXED = RECENT_WEEKS_OVERRIDE[townId] ?? 8;
  const recentWeekSlugsMirror = new Set([...pageWeekSlugs].sort().reverse().slice(0, RECENT_WEEKS_INDEXED));
  for (const slug of pageWeekSlugs) {
    if (isThinWeek(weekItemCounts.get(slug) ?? 0) || !recentWeekSlugsMirror.has(slug)) noindexThinPageUrls.add(`/this-week/${slug}/`);
  }
  for (const s of stories) {
    if ((s.source_type !== 'weekly' && s.source_type !== 'university_digest') || !s.occurs_at) continue;
    if (!recentWeekSlugsMirror.has(isoWeekSlugMirror(localDatePartsMirror(new Date(s.occurs_at), thisWeekTz)))) {
      noindexStoryUrls.add(`/s/${publicSlugMirror(s.slug)}/`);
    }
  }

  // /events/<facet>/ thin-facet mirror (2026-10-07, Broomfield sitemap fix;
  // extended 2026-10-08, Phase 2 item 2a, for the new 'outdoor' facet):
  // mirrors pages/events/[facet].astro's own `isNoindex = facet.slug ===
  // 'free' ? false : items.length < 3` for the 'today'/'this-weekend'/
  // 'kids'/'library'/'outdoor' facets only ('free' is explicitly exempt on
  // that page and 'campus' isn't part of this fix). Deliberately simplified
  // relative to the real page in two ways, both erring the SAME safe direction
  // THIS_WEEK_TIMEZONES' own comment above documents (this mirror's count
  // >= the real page's): (1) no cross-source dedup against SDSU arts
  // events (lib/events.ts's buildEventFeed) -- dedup only ever REDUCES a
  // count, so skipping it can only overcount; (2) arts events themselves
  // aren't counted at all here, acceptable because the one town with a real
  // arts feed (brookings_sd) already has hundreds of plain 'event' stories
  // a week, nowhere near the MIN_TAG_PAGE_ITEMS=3 boundary this exists to
  // protect. Verify with scripts/verify_sitemap_noindex_disjoint.mjs
  // against a real build before trusting this for a town/facet combination
  // that's actually close to the line.
  const eventFacetCounts = { today: 0, 'this-weekend': 0, kids: 0, library: 0, outdoor: 0 };
  let eventsNextSevenDays = 0; // /today/ is noindex when this (plus arts/Ticketmaster on the page) is zero; this mirror may only undercount, never overcount
  const KIDS_RE_MIRROR = /\b(kids?|children|childrens?|toddler|preschool|storytime|story time|famil(?:y|ies)|youth|teens?|tween)\b/i;
  const facilityVenues = await sql`
    SELECT name, aliases, category FROM places WHERE town_id = ${townId} AND category IN ('library', 'park')
  `;
  const normalizeVenueMirror = (raw) => {
    if (!raw || !raw.trim()) return null;
    const namePart = raw.split(',')[0].replace(/^[A-Z0-9 .'-]+:\s*/, '');
    const normalized = namePart.replace(/\s+/g, ' ').trim().toLowerCase();
    return normalized || null;
  };
  const libraryVenueNames = new Set();
  const parkVenueNames = new Set();
  for (const f of facilityVenues) {
    const targetSet = f.category === 'library' ? libraryVenueNames : parkVenueNames;
    for (const candidate of [f.name, ...(f.aliases ?? [])]) {
      const norm = normalizeVenueMirror(candidate);
      if (norm) targetSet.add(norm);
    }
  }
  const eventsToday = utcMidnightMirror(localDatePartsMirror(new Date(), thisWeekTz));
  // Events correctness Phase 2, item 2a verification (2026-10-08): mirrors
  // lib/events.ts's weekendAnchorOffset() -- the naive `(5 - weekday + 7) %
  // 7` this used to be (still was, until this fix) is wrong on a real
  // Saturday/Sunday (jumps a full week ahead instead of the weekend already
  // in progress) -- see that function's own doc comment for the full case
  // breakdown. Keeping this mirror in sync matters here specifically:
  // scripts/verify_sitemap_noindex_disjoint.mjs would otherwise fail on any
  // Saturday/Sunday build, since this mirror's thin/not-thin verdict could
  // disagree with the real /events/this-weekend/ page's.
  const weekdayOfTodayMirror = eventsToday.getUTCDay();
  let daysToFridayMirror = weekdayOfTodayMirror === 6 ? -1 : weekdayOfTodayMirror === 0 ? -2 : (5 - weekdayOfTodayMirror + 7) % 7;
  if (daysToFridayMirror + 2 <= 0) daysToFridayMirror += 7;
  for (const s of stories) {
    if (s.source_type !== 'event' || !s.occurs_at) continue;
    // Events correctness Phase 1: getUpcomingStories() (the real page's own
    // data source) now excludes a superseded recurring-program duplicate
    // (see Story's own superseded_by_slug doc comment in lib/db.ts) --
    // mirrored here too, or this count could overcount relative to the
    // real page on a borderline facet, which is the one direction
    // scripts/verify_sitemap_noindex_disjoint.mjs actually checks for
    // (this mirror's other two simplifications both only ever overcount,
    // see the comment above eventFacetCounts' declaration -- this one
    // must stay exact, not just safely conservative).
    if (s.superseded_by_slug) continue;
    if (new Date(s.occurs_at) < new Date(Date.now() - 12 * 60 * 60 * 1000)) continue;
    const eventDay = utcMidnightMirror(localDatePartsMirror(new Date(s.occurs_at), thisWeekTz));
    const offset = Math.round((eventDay.getTime() - eventsToday.getTime()) / 86_400_000);
    if (offset >= 0 && offset <= 6 && !s.is_recurring_series) eventsNextSevenDays++; // mirrors lib/events.ts selectWeekCandidates (stories only)
    if (offset <= 0) eventFacetCounts.today++;
    if (offset >= daysToFridayMirror && offset <= daysToFridayMirror + 2) eventFacetCounts['this-weekend']++;
    const haystack = `${s.title ?? ''} ${(s.body ?? '').slice(0, 200)}`;
    if (KIDS_RE_MIRROR.test(haystack)) eventFacetCounts.kids++;
    const venueNorm = normalizeVenueMirror(s.venue_raw);
    if (venueNorm && libraryVenueNames.has(venueNorm)) eventFacetCounts.library++;
    if (venueNorm && parkVenueNames.has(venueNorm)) eventFacetCounts.outdoor++;
  }
  if (eventsNextSevenDays === 0) noindexThinPageUrls.add('/today/'); // may leave an indexable page (arts events, Glasgow's Ticketmaster shows) out of the sitemap; never lists a noindex one
  for (const [facetSlug, count] of Object.entries(eventFacetCounts)) {
    if (count < MIN_TAG_PAGE_ITEMS) noindexThinPageUrls.add(`/events/${facetSlug}/`);
  }

  return {
    map, noindexHomeSaleUrls, excludedGatedPages, noindexStoryUrls, noindexThinPageUrls,
    crossCanonicalStoryUrls, frozenHiddenSlugs,
  };
}

const {
  map: lastmodMap, noindexHomeSaleUrls, excludedGatedPages, noindexStoryUrls, noindexThinPageUrls,
  crossCanonicalStoryUrls, frozenHiddenSlugs,
} = await buildLastmodMap(activeCity, env.DATABASE_URL);
// Holiday pages: lastmod = the day a row last changed (data-updated.json), never the build date.
for (const [pathname, date] of holidayLastmodEntries(activeCity)) lastmodMap.set(pathname, date);

export default defineConfig({
  site: SITE_URLS[activeCity],
  output: 'static',
  // Astro 7 changed the default to 'jsx', which drops whitespace between inline elements ("a <b>b</b>" -> "a<b>b</b>")
  // and can glue words together. true keeps the v5/v6 behaviour: collapse whitespace, never remove it.
  compressHTML: true,
  integrations: [
    // WebP variants of the photo pools + the dead-image-URL check (integrations/image-variants.mjs, Fas 1a 2026-11-18).
    imageVariants(),
    {
      // Evening-layer inertia (lib/evening-verdict.ts, owner 2026-11-15): the count the pages decided on is published as
      // /evening-state.json, which the next build reads from the live site. No verdict file (no evening page built) = no state file.
      name: 'evening-state',
      hooks: {
        'astro:build:done': async ({ dir }) => {
          try {
            const v = JSON.parse(fs.readFileSync(EVENING_VERDICT_PATH, 'utf8'));
            if (v.townId === activeCity && v.state) fs.writeFileSync(path.join(fileURLToPath(dir), 'evening-state.json'), JSON.stringify(v.state));
          } catch { /* no verdict this build */ }
          // /traffic/ inertia (lib/traffic-verdict.ts, owner 2026-11-15): same hand-off, only for a town with the 'inertia' rule.
          try {
            const t = JSON.parse(fs.readFileSync(TRAFFIC_VERDICT_PATH, 'utf8'));
            if (t.townId === activeCity && t.state) fs.writeFileSync(path.join(fileURLToPath(dir), 'traffic-state.json'), JSON.stringify(t.state));
          } catch { /* no traffic page this build */ }
        },
      },
    },
    {
      // Pre-launch towns (SiteConfig.noindexSite): public/ is copied into every build, so strip what belongs to the
      // LIVE sites (their games, Google/IndexNow verification files) and what advertises a site to crawlers/LLMs
      // (llms.txt, the news sitemap). Nothing here is needed for the pages themselves.
      name: 'prelaunch-cleanup',
      hooks: {
        'astro:build:done': async ({ dir }) => {
          const root = fileURLToPath(dir);
          // /ads.txt exists only for a town with a real AdSense publisher id (src/pages/ads.txt.ts serves one for Moreno Valley
          // only). Everywhere else the route's placeholder body is removed so the host answers a real 404, not a 200 "Not found".
          if (activeCity !== 'moreno_valley_ca') fs.rmSync(path.join(root, 'ads.txt'), { force: true });
          // Dated events from a frozen source past its window (lib/frozen-sources.mjs): the Worker 302s these to /events/ instead of
          // the archive 301 (server/pruned-events.ts, owner 2026-11-14). Series are told apart by their path and are not listed.
          fs.writeFileSync(path.join(root, FROZEN_HIDDEN_EVENTS_ASSET),
            JSON.stringify(frozenHiddenSlugs.filter((s) => /^event-\d+$/.test(s))));
          // Each game only on the site it belongs to (src/lib/game-owners.mjs).
          stripForeignGames(root, activeCity);
          // Main menu and footer: an entry stays only when its target is built and indexable (src/lib/nav-prune.mjs).
          if (NAV_ONLY_INDEXABLE_TOWNS.has(activeCity)) {
            const { removed, rewritten } = pruneNavInDist(root);
            for (const r of rewritten) console.log(`[build] nav: ${r.from} -> ${r.to} (redirect stub)`);
            for (const r of removed) console.log(`[build] nav: dropped ${r.href} (${r.reason})`);
          }
          if (!NOINDEX_SITE_TOWNS.has(activeCity)) return;
          for (const rel of ['games', 'google1f70310a17e1b00a.html', '1fdbd9a2782398d4ca47d6c335de0ecf.txt', 'ads.txt', 'llms.txt', 'news-sitemap.xml']) {
            fs.rmSync(path.join(root, rel), { recursive: true, force: true });
          }
        },
      },
    },
    {
      // ONE index decision per build (src/lib/index-decision.mjs, owner 2026-12-03): remember where the finished pages are, so the
      // sitemap filter below (sitemap's own astro:build:done, which runs after this one) reads each page's own robots/canonical.
      name: 'index-decision-dir',
      hooks: { 'astro:build:done': async ({ dir }) => { BUILT_DIR = fileURLToPath(dir); } },
    },
    sitemap({
      filter: (page) => {
        // Towns with SiteConfig.noindexSite (Glasgow until real data flows): nothing is advertised.
        if (NOINDEX_SITE_TOWNS.has(activeCity)) return false;
        const pathname = new URL(page).pathname;
        // A built HTML page decides for itself; the rules below are only the fallback for an URL without one.
        const own = builtPageIndexable(BUILT_DIR, pathname);
        if (own !== null) return own;
        // The noindex /whats-on/<slug>/ detail pages are no longer built (SPEC Fas 13a); the guard stays so one can never reach the sitemap.
        const isWhatsOnDetailPage = pathname.startsWith('/whats-on/') && pathname !== '/whats-on/';
        // Phase 4, "Add to calendar" (2026-10-09): per-event .ics files
        // (site/src/pages/s/[slug].ics.ts) are a download, not a page --
        // keep them out of the sitemap the same way the HTML event pages
        // they belong to are already noindexed (see lib/noindex.ts).
        const isIcsFile = pathname.endsWith('.ics');
        // Paginated archive pages over page 1 are noindex in the page (components/meetings/ArchivePage.astro, SPEC Fas 13b punkt 4).
        const isArchivePageN = pathname.startsWith('/city-hall/archive/page/');
        // The page's own verdict wins for /today/ where it writes one (it can be indexable with no events this week).
        if (pathname === '/today/' && todayVerdict(activeCity) !== null) return todayVerdict(activeCity);
        const isEveningNoindex = (pathname === '/tonight/' || pathname === '/this-weekend/') && !eveningIndexable(activeCity);
        return !noindexHomeSaleUrls.has(pathname)
          && !isEveningNoindex
          && !(pathname === '/open-late/' && !openLateIndexable(activeCity))
          && !(pathname === '/traffic/' && !trafficIndexable(activeCity))
          && !excludedGatedPages.has(pathname)
          && !noindexStoryUrls.has(pathname)
          && !noindexThinPageUrls.has(pathname)
          && !crossCanonicalStoryUrls.has(pathname)
          && !isWhatsOnDetailPage
          && !isArchivePageN
          && !isIcsFile;
      },
      serialize(item) {
        const lastmod = lastmodMap.get(new URL(item.url).pathname);
        return lastmod ? { ...item, lastmod: new Date(lastmod).toISOString() } : item;
      },
    }),
    {
      // Build guard (owner 2026-10-28): at most 30 NEW indexable pages compared with the live sitemap, unless
      // ALLOW_NEW_INDEXABLE_PAGES=yes. Runs after the sitemap integration has written dist/sitemap-0.xml. A site with no sitemap yet
      // (noindexSite) has nothing to check; an unreadable live sitemap only warns.
      name: 'new-indexable-guard',
      hooks: {
        'astro:build:done': async ({ dir }) => {
          if (NOINDEX_SITE_TOWNS.has(activeCity)) return;
          const file = path.join(fileURLToPath(dir), 'sitemap-0.xml');
          if (!fs.existsSync(file)) return;
          const built = sitemapPaths(fs.readFileSync(file, 'utf8'));
          const live = await fetchLiveSitemapPaths(SITE_URLS[activeCity]);
          if (live === null) {
            console.warn(`[build] new-indexable guard: live sitemap unreadable, ${built.length} indexable page(s) built, nothing to compare with`);
            return;
          }
          const res = checkNewIndexable(built, live, env.ALLOW_NEW_INDEXABLE_PAGES);
          console.log(`[build] indexable pages: ${built.length} built, ${res.message}`);
          if (!res.ok) throw new Error(`[build] new-indexable guard: ${res.message}`);
        },
      },
    },
  ],
});
