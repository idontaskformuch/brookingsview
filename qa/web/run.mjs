#!/usr/bin/env node
// QA of one live town site.
//   Pass A  every sitemap URL, desktop light, images/fonts/media BLOCKED: status + content only.
//   Pass B  key pages x {desktop,mobile} x {light,dark}: images load only in the two light combos;
//           axe (WCAG A/AA), images, empty sections, client-fill, stale alerts, past events.
//   Pass C  /today, /events, / with the browser clock set to 07:00, 19:00 and 23:30 town time
//           (past events / stale alerts / buckets that never fill), assets blocked.
//   Links   (--links on, Mon-Wed) internal links outside the sitemap + external links, a third a day: once a week each (links.mjs).
// Usage: node qa/web/run.mjs --town brookings_sd [--base URL] [--pass A,B,C] [--links on|off] [--limit N] [--out file]
//
// TRAFFIC HYGIENE (owner requirement 2026-10-21: QA must not pollute visitor stats, and must not
// load the sites more than needed):
//  * own User-Agent "ViewMediaQA/1.0 (+<base>/contact)" -- filterable server-side;
//  * localStorage bv_cookie_consent=declined BEFORE any page script runs, so the site's own
//    GA4 snippet (BaseLayout.astro) never loads and AdSense (accept-gated) never loads;
//  * analytics/ads hosts are aborted at the network layer; attempts are reported as qa.tracking (soft).
//    Cloudflare's edge-injected Web Analytics beacon (cloudflareinsights) is aborted too, not reported;
//  * x-qa-bypass header (QA_BYPASS_TOKEN, optional) is attached ONLY to first-party requests;
//  * images, fonts and media are aborted in Pass A and C and in the dark combos of Pass B;
//  * `requests` in the result counts only requests that really left for the network, per pass.
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { linksToday, linkPart, inPart, neverRead, hostKey, readLink } from './links.mjs';
import {
  checkPage, checkDiag, checkRun, compileBlocklist, applyWaivers, zonedInstant, ALLOW_SIBLING_SELECTOR,
  KEY_PAGES, CLOCK_TIMES, CLOCK_PAGES, routeFindings, EVENING_PAGES, weekPagePath, DIGEST_LINK_RE, eveningFindings, safetyFindings,
  challengeFinding, navRouteFindings,
} from './checks.mjs';
import { readNavRoutes } from './nav-routes.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const req = createRequire(resolve(root, 'site/package.json'));
const { chromium } = req('playwright-core');
const AXE_SRC = readFileSync(req.resolve('axe-core/axe.min.js'), 'utf8');

const arg = (n, d) => { const i = process.argv.indexOf(`--${n}`); return i > -1 ? process.argv[i + 1] : d; };
const town = arg('town');
if (!town) { console.error('--town required'); process.exit(2); }
const cfg = JSON.parse(readFileSync(resolve(root, `configs/${town}.json`), 'utf8'));
const base = (arg('base') ?? `https://${cfg.domain}`).replace(/\/$/, '');
const passes = new Set(arg('pass', 'A,B,C,E').split(','));
const withLinks = arg('links', 'off') === 'on';
const limit = Number(arg('limit', 0));
const outFile = resolve(root, arg('out', `qa/out/${town}.json`));
// Sites that refused the link sweep before, kept between the runs by the workflow's cache (owner 1 Jan 2027: a 403 is not asked again).
const refusedFile = resolve(root, `qa/out/refused/${town}.json`);
const BYPASS = process.env.QA_BYPASS_TOKEN;
const UA = `ViewMediaQA/1.0 (+${base}/contact)`;
const BLOCKED = /(googletagmanager|google-analytics|analytics\.google|googlesyndication|doubleclick|googleadservices|cloudflareinsights|adsbygoogle)/i;
const NOISE = /(challenges\.cloudflare\.com|challenges\.cloud|cdn-cgi\/challenge-platform)/i;
const HEAVY = new Set(['image', 'font', 'media']);
const origin = new URL(base).origin;

const requests = { A: 0, B: 0, C: 0, E: 0, links: 0, sitemap: 0, routes: 0 };
let curPass = 'sitemap';
const firstPartyHeaders = () => ({ 'user-agent': UA, ...(BYPASS ? { 'x-qa-bypass': BYPASS } : {}) });

// A single network blip (ETIMEDOUT from a runner, 2026-10-28) must not fail the whole sweep:
// 3 attempts, 30 s each, 5 s apart. An HTTP error status is a real answer and is not retried.
async function getText(url) {
  let lastErr;
  for (let attempt = 1; attempt <= 3; attempt++) {
    requests.sitemap++;
    try {
      const r = await fetch(url, { headers: firstPartyHeaders(), redirect: 'follow', signal: AbortSignal.timeout(30000) });
      if (!r.ok) throw Object.assign(new Error(`${url} -> HTTP ${r.status}`), { final: true });
      return await r.text();
    } catch (e) {
      lastErr = e;
      if (e.final || attempt === 3) break;
      await new Promise((res) => setTimeout(res, 5000));
    }
  }
  throw lastErr;
}

async function sitemapPaths() {
  const idx = await getText(`${base}/sitemap-index.xml`);
  const subs = [...idx.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]);
  const paths = new Set();
  for (const s of subs) {
    const xml = await getText(`${base}${new URL(s).pathname}`);
    for (const m of xml.matchAll(/<loc>([^<]+)<\/loc>/g)) {
      const u = new URL(m[1]);
      paths.add(u.pathname + u.search);
    }
  }
  return [...paths];
}

async function launch() {
  for (const opts of [{}, { channel: 'msedge' }, { channel: 'chrome' }]) {
    try { return await chromium.launch(opts); } catch { /* try next */ }
  }
  throw new Error('no Chromium/Edge/Chrome available (CI: npx playwright-core install chromium)');
}

/** One context per (viewport, theme, blockHeavy[, clock]); consent pre-declined, tracking aborted. */
async function newContext(browser, { mobile = false, theme = 'light', blockHeavy = true, clockAt = null }) {
  const context = await browser.newContext({
    userAgent: UA, timezoneId: cfg.timezone, colorScheme: theme,
    viewport: mobile ? { width: 390, height: 844 } : { width: 1280, height: 900 },
    ...(mobile ? { isMobile: true, hasTouch: true, deviceScaleFactor: 1 } : {}),
  });
  await context.addInitScript((t) => {
    try {
      localStorage.setItem('bv_cookie_consent', JSON.stringify({ choice: 'declined', ts: Date.now() }));
      localStorage.setItem('bv_theme', t);
    } catch {}
  }, theme);
  if (clockAt) await context.clock.install({ time: clockAt });
  await context.route('**/*', (route) => {
    const r = route.request();
    const u = r.url();
    if (BLOCKED.test(u)) return route.abort();
    if (blockHeavy && HEAVY.has(r.resourceType())) return route.abort();
    requests[curPass]++;
    if (BYPASS && u.startsWith(origin)) return route.continue({ headers: { ...r.headers(), 'x-qa-bypass': BYPASS } });
    return route.continue();
  });
  return context;
}

/** Everything the checks need, read in the page (so the page's own clock -- real or faked -- applies). */
function pageProbe({ allowSel, wantLinks }) {
  document.querySelectorAll(allowSel).forEach((el) => { el.style.display = 'none'; });
  const now = new Date();
  const visible = (el) => (el.checkVisibility ? el.checkVisibility() : el.offsetParent !== null);
  const txt = (el) => (el ? el.innerText : '');
  let lone = 0;
  const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let n = w.nextNode(); n; n = w.nextNode()) {
    if (n.textContent.trim() === '--' && n.parentElement && !['SCRIPT', 'STYLE'].includes(n.parentElement.tagName)) lone++;
  }
  // sections that show a heading and nothing else: climb from the <h2> (max 3 levels, stop at a
  // section/article/aside) until something with real content shows up; none found = empty
  const emptySections = [];
  const mainEl = document.querySelector('main');
  document.querySelectorAll('main h2').forEach((h) => {
    if (!visible(h)) return;
    const hText = h.innerText;
    let box = h, ok = false;
    for (let lvl = 0; lvl < 3 && !ok; lvl++) {
      box = box.parentElement;
      if (!box || box === mainEl) { box = null; break; }
      const rest = (box.innerText || '').replace(hText, '').trim();
      ok = rest.length >= 3 || [...box.querySelectorAll('img, a, li, table, canvas, svg, iframe, input, button')].some(visible); // visible only: hidden (ended) cards do not count
      if (!ok && ['SECTION', 'ARTICLE', 'ASIDE'].includes(box.tagName)) break;
    }
    if (!ok && box) emptySections.push(hText.trim().slice(0, 60));
  });
  // "Recently" listing cards that started more than 90 days ago: a programme's first-seen date, not a recent event
  const staleRecently = [];
  document.querySelectorAll('main h2').forEach((h) => {
    if (!/^recently$/i.test(h.innerText.trim())) return;
    h.closest('.sec')?.nextElementSibling?.querySelectorAll('[data-start]').forEach((el) => {
      if (now.getTime() - Date.parse(el.dataset.start) > 90 * 24 * 3600 * 1000) staleRecently.push(`${(el.innerText || '').trim().split('\n').filter(Boolean).slice(0, 2).join(' / ').slice(0, 70)} (${el.dataset.start})`);
    });
  });
  // /today: template has events but nothing was filled and no "nothing scheduled" note
  const tpl = document.getElementById('today-event-items');
  const bucketShown = (id) => { const b = document.getElementById(id); return !!b && !b.hidden && visible(b); };
  const noneEl = document.getElementById('today-no-events');
  const clientfill = tpl ? {
    items: [...tpl.content.children].filter((c) => c.tagName === 'LI').length,
    tonight: bucketShown('today-tonight'), tomorrow: bucketShown('today-tomorrow'),
    none: !!noneEl && !noneEl.hidden && visible(noneEl),
  } : null;
  // alerts still visible after their end
  const staleAlerts = [];
  document.querySelectorAll('[data-ends]').forEach((el) => {
    const e = Date.parse(el.getAttribute('data-ends'));
    if (!Number.isNaN(e) && e < now.getTime() && visible(el)) staleAlerts.push(`${el.getAttribute('data-ends')} :: ${(el.innerText || '').trim().slice(0, 70)}`);
  });
  // events in the Tonight / Tomorrow buckets that are over, or not tomorrow
  const tz = tpl?.dataset.tz || undefined;
  const dayKey = (d) => new Intl.DateTimeFormat('en-CA', { timeZone: tz }).format(d);
  const today = dayKey(now), tomorrow = dayKey(new Date(now.getTime() + 24 * 3600 * 1000));
  const pastEvents = [];
  for (const [id, wantDay] of [['today-tonight', null], ['today-tomorrow', tomorrow]]) {
    document.querySelectorAll(`#${id} li[data-start]`).forEach((li) => {
      const s = Date.parse(li.dataset.start), e = li.dataset.end ? Date.parse(li.dataset.end) : null;
      const label = `${id.replace('today-', '')}: ${(li.innerText || '').trim().split('\n')[0].slice(0, 60)} (${li.dataset.start})`;
      if (id === 'today-tonight') {
        // same rule as lib/local-day.ts eventEndsAt: an end only counts if it is after the start, else start + 3 h
        const endsAt = e !== null && e > s ? e : s + 3 * 3600 * 1000;
        if (endsAt <= now.getTime()) pastEvents.push(label);
        else if (dayKey(new Date(s)) > today) pastEvents.push(label + ' [not today]');
      } else if (dayKey(new Date(s)) !== wantDay) pastEvents.push(label + ' [not tomorrow]');
    });
  }
  // all-day events (local midnight start, no real end -- lib/local-day.ts isAllDay) must say "All day", never a clock
  const allDayClock = [];
  const pageTz = document.documentElement.dataset.timezone || tz;
  document.querySelectorAll('[data-start]').forEach((el) => {
    const s = Date.parse(el.getAttribute('data-start'));
    const e = el.getAttribute('data-end') ? Date.parse(el.getAttribute('data-end')) : null;
    if (Number.isNaN(s) || !pageTz) return;
    const hmOf = (ms) => new Intl.DateTimeFormat('en-GB', { timeZone: pageTz, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(ms));
    if (hmOf(s) !== '00:00') return;
    if (e !== null && e > s && hmOf(e) !== '00:00') return; // a real end (not a later local midnight) keeps the clock
    const when = (el.querySelector('.item__when')?.innerText || '').trim();
    if (/12(:00)?\s?(AM|am)/.test(when)) allDayClock.push(`${when} (${el.getAttribute('data-start')})`);
  });
  // evening layer (/tonight, /this-weekend): every card/row with what the checks need; null on other pages
  let evening = null;
  const evRoot = document.querySelector('[data-ev-page]');
  if (evRoot) {
    const hourIn = (iso, z) => Number(new Intl.DateTimeFormat('en-GB', { timeZone: z, hour: '2-digit', hourCycle: 'h23' }).format(new Date(iso)));
    const days = [...evRoot.querySelectorAll('.ev-day, .tc-day')].map((d, i) => {
      const z = d.dataset.tz || pageTz;
      // every event is a row of the date-tile list (components/pop/PopEventList.astro); the "Up next" copies in [data-tc-soon] are left out (same events again)
      const entries = [...d.querySelectorAll('[data-pop-row]')].filter((el) => !el.closest('[data-tc-soon]')).map((el) => {
        const a = el.querySelector('a.pl__card');
        const group = (el.dataset.group ?? '').trim();
        return { list: 'rows', start: el.dataset.start, end: el.dataset.end ?? null, visible: visible(el), group,
          title: (el.querySelector('.pl__title')?.innerText ?? '').replace(/\s*↻\s*$/, '').trim(), href: a?.getAttribute('href') ?? '',
          venue: (el.querySelector('.pl__meta')?.innerText ?? '').split(' · ')[0].trim(),
          localHour: el.dataset.start ? hourIn(el.dataset.start, z) : -1 };
      });
      const late = [...d.querySelectorAll('.ev-row[data-late], .tc-card[data-late], .otl-row[data-late]')].map((el) => ({ name: el.querySelector('.ev-title, .tc-title, .otl-row__name')?.innerText.trim() ?? '', meta: (el.querySelector('.ev-meta, .tc-meta, .otl-row__meta')?.innerText ?? '').replace(/ · closes soon$/, '').trim() }));
      return { id: i, visible: visible(d), entries, late };
    });
    const tcCount = document.querySelector('[data-tc-count]');
    const tcLabel = document.querySelector('[data-tc-count-label]');
    const sumText = document.querySelector('[data-sum="count"] [data-sum-text]');
    const sumMatch = tcCount && tcLabel && visible(tcCount) ? /^([\d,]+) things? on (.+)$/.exec(`${tcCount.innerText.trim()} ${tcLabel.innerText.trim()}`) : sumText && visible(sumText) ? /^([\d,]+) things? on (.+)$/.exec(sumText.innerText.trim()) : null;
    evening = { nowIso: now.toISOString(), days, summaryCount: sumMatch ? Number(sumMatch[1].replace(/,/g, '')) : null, period: sumMatch ? sumMatch[2] : '',
      aboutText: document.getElementById('about-this-page')?.innerText ?? '',
      weatherText: document.querySelector('.ev-weather')?.innerText ?? '',
      freeCount: [...evRoot.querySelectorAll('.ev-label, .tc-badge--free, [data-pop-row] .ui-pill--ok')].filter((l) => !l.closest('[data-tc-soon]')).filter((l) => visible(l) && l.innerText.trim() === 'Free').length + [...evRoot.querySelectorAll('.ev-group-name')].filter((h) => visible(h) && /^free/i.test(h.innerText.trim())).length };
  }
  // public-safety notices (/today line, /safety/): the text the browser built from /api/safety, null on pages without them
  const safetyEls = [...document.querySelectorAll('[data-safety]')];
  const safety = safetyEls.length ? { text: safetyEls.map((e) => e.innerText || '').join('\n').trim(), unavailable: safetyEls.some((e) => /cannot reach/i.test(e.innerText || '')) } : null;
  return {
    nowIso: now.toISOString(), evening, safety,
    title: document.title, titleCount: document.querySelectorAll('title').length,
    h1: [...document.querySelectorAll('h1')].map((h) => h.innerText.trim()),
    metaRobots: document.querySelector('meta[name=robots]')?.content ?? '',
    metaDescription: document.querySelector('meta[name=description]')?.content ?? '',
    mainText: txt(document.querySelector('main')) || txt(document.body),
    // visible text OUTSIDE <main> (header, navigation, sign strip, footer): web.literal reads it too
    shellText: (() => {
      const c = document.body.cloneNode(true);
      c.querySelectorAll('main, script, style, noscript, template, svg, [data-qa-allow-sibling-sites]').forEach((e) => e.remove());
      return (c.textContent || '').replace(/\s+/g, ' ').trim();
    })(),
    // headings and summaries in <main>: web.zero-count reads them (table cells like "0 listings" are data, not announcements)
    headingTexts: [...document.querySelectorAll('main h1, main h2, main h3, main h4, main h5, main h6, main summary')].map((h) => (h.innerText || '').trim()).filter(Boolean),
    imgAlts: [...document.querySelectorAll('main img')].map((i) => i.alt || ''),
    loneDashNodes: lone,
    brokenImgs: [...document.images].filter((i) => i.complete && i.naturalWidth === 0 && i.currentSrc && !i.currentSrc.startsWith('data:')).map((i) => i.currentSrc),
    emptySections, staleRecently, clientfill, staleAlerts, pastEvents, allDayClock,
    // meetings pages: organ strings no BODIES table knows (data-mtg-unknown), and links with an empty href (meetings.unknown-organ, web.empty-link)
    unknownOrgans: [...document.querySelectorAll('[data-mtg-unknown]')].map((e) => e.getAttribute('data-mtg-unknown')),
    // the date-tile event lists ([data-pop-list], components/pop/PopEventList.astro) hold no picture or placeholder at all (owner 2026-11-09: no thumbnails) and
    // their tile (date or start time) stays small (web.event-big-tile; born 2026-11-06 when a full-size FallbackTile led a day list). The old .evd selector no longer matches anything.
    // Rollout 2026-11-09: the same lists now also carry /tonight, /this-weekend, the week roundup (/this-week/<week>/) and the university digest, so (a) a picture
    // anywhere in those places and (b) the markup they used before (.ev-card highlight cards, .ev-row event rows, .wk-row, the /tonight category swipe rows)
    // are findings too: the Open late / Open tonight PLACE rows (data-late) are not events and keep their own markup.
    eventBigTiles: [
      ...[...document.querySelectorAll('[data-pop-list] img, [data-pop-list] picture, [data-pop-list] video, [data-pop-list] .ui-fb')]
        .map((e) => `picture or placeholder in a date-tile list: ${Math.round(e.getBoundingClientRect().width)}x${Math.round(e.getBoundingClientRect().height)} px`),
      ...[...document.querySelectorAll('[data-ev-page] img, [data-ev-page] picture, .wk-groups img, .wk-groups picture, .ev-card-img')]
        .map((e) => `picture in an event list on /tonight, /this-weekend or a week/digest page: ${Math.round(e.getBoundingClientRect().width)}x${Math.round(e.getBoundingClientRect().height)} px`),
      // OLD_EVENT_MARKUP: the old EveningRow is matched by its own .ev-time child, not by .ev-row, which since Fas 4 (2026-11-21) is also the
      // design system's EventRow (components/ui/EventRow.astro, .ev-row__time). Fixtures: tests/fixtures/qa_event_row_markup_2026-11-21/.
      ...[...document.querySelectorAll('.ev-card, .ev-highlights, .wk-row, .wk-list, .ev-row:not([data-late]) > .ev-time, .tc-cat:not([data-bucket="late"])')]
        .map((e) => `old event list markup (.${e.classList.contains('ev-time') ? 'ev-row' : [...e.classList][0] ?? e.tagName.toLowerCase()}) where the date-tile list belongs`),
      ...[...document.querySelectorAll('[data-pop-list] [data-pop-tile], [data-pop-list] [data-pop-time-tile]')]
        .filter((e) => e.getBoundingClientRect().height > 80)
        .map((e) => `tile ${Math.round(e.getBoundingClientRect().width)}x${Math.round(e.getBoundingClientRect().height)} px (over 80)`),
    ],
    emptyLinks: [...document.querySelectorAll('main a[href]')].filter((a) => (a.getAttribute('href') ?? '').trim() === '').map((a) => (a.innerText || '').trim().slice(0, 60)),
    // sideways scroll: some element reaches past the phone viewport (web.hscroll reads it on the mobile combos). Measured by element edges
    // against screen.width, not documentElement.scrollWidth: in mobile emulation the layout viewport is stretched to 980 on every page.
    hscroll: (() => {
      const cw = Math.min(document.documentElement.clientWidth, screen.width);
      const offs = [...document.body.querySelectorAll('*')].filter((e) => { const r = e.getBoundingClientRect(); if (!(r.width > 0 && r.right > cw + 1) || getComputedStyle(e).position === 'fixed') return false;
          // clipped or scrolled inside its own box (a table in an overflow-x wrapper) is fine
          for (let a = e.parentElement; a && a !== document.body; a = a.parentElement) { if (getComputedStyle(a).overflowX !== 'visible' && a.getBoundingClientRect().right <= cw + 1) return false; }
          return true; })
        .sort((a, b) => b.getBoundingClientRect().right - a.getBoundingClientRect().right);
      if (!offs.length) return null;
      const off = offs[0];
      const name = `${off.tagName.toLowerCase()}${off.className && typeof off.className === 'string' ? '.' + off.className.trim().split(/\s+/).slice(0, 2).join('.') : ''}`;
      return { scrollWidth: Math.round(off.getBoundingClientRect().right), clientWidth: cw, offender: name };
    })(),
    links: wantLinks ? [...document.querySelectorAll('a[href]')].map((a) => a.getAttribute('href')) : [],
    // internal links inside <main>, collected on every page (no extra request) for web.duplicate-content
    outLinks: [...new Set([...document.querySelectorAll('main a[href^="/"]')].map((a) => a.getAttribute('href')))],
  };
}

async function snapshot(context, path, { inSitemap = false, blockHeavy = true, axe = false, label = '', wantLinks = false } = {}) {
  const page = await context.newPage();
  const consoleErrors = [], failedRequests = [], blockedAttempts = [];
  let redirects = 0, status = 0, cfMitigated = '';
  page.on('console', (m) => {
    if (m.type() !== 'error') return;
    const loc = m.location()?.url ?? '';
    if (BLOCKED.test(loc) || NOISE.test(loc)) return;
    if (/^Failed to load resource: net::ERR_FAILED/.test(m.text()) && blockHeavy) return; // our own image/font aborts
    if (/^Refused to connect to 'data:,'/.test(m.text()) || /^%c%d font-size:0/.test(m.text())) return;
    consoleErrors.push(m.text());
  });
  page.on('pageerror', (e) => consoleErrors.push(`pageerror: ${e.message}`));
  page.on('requestfailed', (r) => {
    if (BLOCKED.test(r.url()) || NOISE.test(r.url())) return;
    if (blockHeavy && HEAVY.has(r.resourceType())) return; // our own abort
    failedRequests.push(`${r.url()} (${r.failure()?.errorText ?? '?'})`);
  });
  page.on('response', (r) => {
    if (r.url().startsWith(origin) && r.status() >= 400 && r.request().resourceType() !== 'document') failedRequests.push(`${r.url()} (HTTP ${r.status()})`);
  });
  page.on('request', (r) => { if (BLOCKED.test(r.url()) && !/cloudflareinsights/i.test(r.url())) blockedAttempts.push(r.url()); });
  const url = `${base}${path}`;
  const snap = { url, path, label, inSitemap, imagesBlocked: blockHeavy };
  try {
    const resp = await page.goto(url, { waitUntil: 'load', timeout: 30000 });
    status = resp?.status() ?? 0;
    cfMitigated = resp?.headers()['cf-mitigated'] ?? '';
    for (let r = resp?.request().redirectedFrom(); r; r = r.redirectedFrom()) redirects++;
    await page.waitForLoadState('networkidle', { timeout: 3000 }).catch(() => {});
    await page.waitForTimeout(500); // let client-rendered blocks settle
    const data = await page.evaluate(pageProbe, { allowSel: ALLOW_SIBLING_SELECTOR, wantLinks });
    let axeViolations = [];
    if (axe) {
      await page.evaluate(AXE_SRC);
      axeViolations = await page.evaluate(async () => {
        const r = await window.axe.run(document, { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa'] }, resultTypes: ['violations'] });
        return r.violations.map((v) => ({ id: v.id, impact: v.impact, help: v.help, count: v.nodes.length,
          targets: v.nodes.slice(0, 3).map((n) => n.target.join(' ').slice(0, 90)) }));
      });
    }
    return { ...snap, status, cfMitigated, redirects, consoleErrors, failedRequests, blockedAttempts, axe: axeViolations, ...data };
  } catch (e) {
    return { ...snap, status: status || 0, cfMitigated, redirects, title: '', titleCount: 0, h1: [], metaRobots: '', metaDescription: '',
      mainText: '', imgAlts: [], loneDashNodes: 0, brokenImgs: [], links: [], consoleErrors: [], failedRequests: [], blockedAttempts: [],
      emptySections: [], staleRecently: [], clientfill: null, staleAlerts: [], pastEvents: [], allDayClock: [], axe: [], navError: String(e.message).slice(0, 200) };
  } finally { await page.close(); }
}

async function pool(items, n, fn) {
  let i = 0;
  await Promise.all(Array.from({ length: n }, async () => { while (i < items.length) await fn(items[i++]); }));
}

async function linkChecks(context, snaps, inSitemap) {
  const internal = new Map(), external = new Map();
  for (const s of snaps) for (const h of s.links ?? []) {
    if (!h || h.startsWith('#') || /^(mailto|tel|javascript|sms):/i.test(h)) continue;
    let u; try { u = new URL(h, s.url); } catch { continue; }
    if (u.origin === origin) {
      const p = u.pathname + u.search;
      if (inSitemap.has(p) || /\.(xml|txt|pdf|ics)$/i.test(p)) continue;
      if (!internal.has(p)) internal.set(p, s.path);
    } else if (/^https?:$/.test(u.protocol)) {
      const k = u.origin + u.pathname + u.search;
      if (!external.has(k)) external.set(k, s.path);
    }
  }
  curPass = 'links';
  const out = [];
  const now = new Date();
  let refused = {};
  try { refused = JSON.parse(readFileSync(refusedFile, 'utf8')); } catch { /* the first run */ }
  const today = linksToday([...external.keys()], now, Object.keys(refused));
  const inner = [...internal].filter(([p]) => inPart(p, linkPart(now)));
  await pool(inner, 4, async ([p, from]) => {
    requests.links++;
    const mk = (m) => ({ check: 'web.status', town, url: `${base}${p}`, path: p, message: `broken internal link (${m}), linked from ${from}` });
    try {
      const r = await context.request.get(`${base}${p}`, { headers: firstPartyHeaders(), maxRedirects: 5, timeout: 20000 });
      if (r.status() >= 400) out.push(mk(`HTTP ${r.status()}`));
    } catch (e) { out.push(mk(String(e.message).slice(0, 80))); }
  });
  // external: one request each, one host at a time, politely spaced; 401/429 are walls, not breakage; a 403 or a challenge is a no (never-read-hosts.json)
  const byHost = new Map();
  for (const k of today.read) { const from = external.get(k); const h = new URL(k).host; (byHost.get(h) ?? byHost.set(h, []).get(h)).push([k, from]); }
  await pool([...byHost.values()], 4, async (list) => {
    for (const [k, from] of list) {
      try {
        const r = await readLink(k, { refused: Object.keys(refused), userAgent: UA });
        if (!r) continue; // on the list, or refused a moment ago
        if (r.refused) refused[hostKey(r.at)] = { date: now.toISOString().slice(0, 10), url: r.at, from };
        else if (r.status >= 400 && ![401, 429].includes(r.status)) out.push({ check: 'web.extlink', town, url: k, path: from, message: `external link HTTP ${r.status}, linked from ${from}` });
      } catch (e) { out.push({ check: 'web.extlink', town, url: k, path: from, message: `external link unreachable (${String(e.cause?.code ?? e.message).slice(0, 60)}), linked from ${from}` }); }
      await new Promise((r) => setTimeout(r, 1000));
    }
  });
  mkdirSync(dirname(refusedFile), { recursive: true });
  writeFileSync(refusedFile, JSON.stringify(refused, null, 1));
  const missing = Object.entries(refused).filter(([h]) => !neverRead(`https://${h}/`)); // one finding per town, so one issue
  if (missing.length) out.push({ check: 'web.refused-host', town, url: missing[0][1].url, path: '/#refused-hosts',
    message: `refused the link sweep and is not asked again; add to qa/web/never-read-hosts.json: ${missing.map(([h, f]) => `${h} (${f.date}, linked from ${f.from})`).join('; ')}` });
  return { findings: out, checked: inner.length + today.read.length,
    plan: { part: today.part + 1, internal: inner.length, external: today.read.length, of: internal.size + external.size - today.registerTotal, register_of: today.registerTotal } };
}

async function main() {
  const started = new Date().toISOString();
  // Preflight (Glasgow, owner 2026-12-03): a challenged home page = one finding for the town, no sweep.
  try {
    requests.routes++;
    const r = await fetch(`${base}/`, { headers: firstPartyHeaders(), signal: AbortSignal.timeout(20000) });
    const challenged = challengeFinding(town, `${base}/`, r.status, Object.fromEntries(r.headers), r.status === 200 ? '' : (await r.text()));
    if (challenged) {
      const result = { town, base, started, finished: new Date().toISOString(), passes: [], loads: {}, links_checked: 0, pages: 0, requests,
        requests_total: requests.routes, clock_seen: {}, user_agent: UA, bypass_header: !!BYPASS, skipped: 'cloudflare challenge', findings: [challenged] };
      mkdirSync(dirname(outFile), { recursive: true });
      writeFileSync(outFile, JSON.stringify(result, null, 2));
      console.log(`[qa] ${town}: ${challenged.message}`);
      return;
    }
  } catch { /* no answer: the sweep's own status checks report it */ }
  let paths = await sitemapPaths();
  if (limit) paths = paths.slice(0, limit);
  const inSitemap = new Set(paths);
  const keyPaths = KEY_PAGES.filter((p) => inSitemap.has(p) || (limit && paths.includes(p)));
  const browser = await launch();
  const snapsA = [], snapsBC = [];
  const counts = {};

  if (passes.has('A') || withLinks) {
    curPass = 'A';
    const ctx = await newContext(browser, {});
    await pool(paths, 3, async (p) => { snapsA.push(await snapshot(ctx, p, { inSitemap: true, wantLinks: withLinks })); });
    counts.A = snapsA.length;
    await ctx.close();
  }

  if (passes.has('B')) {
    curPass = 'B';
    counts.B = 0;
    const combos = [
      { name: 'desktop-light', mobile: false, theme: 'light', blockHeavy: false },
      { name: 'mobile-light', mobile: true, theme: 'light', blockHeavy: false },
      { name: 'desktop-dark', mobile: false, theme: 'dark', blockHeavy: true },
      { name: 'mobile-dark', mobile: true, theme: 'dark', blockHeavy: true },
    ];
    for (const c of combos) {
      const ctx = await newContext(browser, c);
      await pool(keyPaths, 2, async (p) => {
        snapsBC.push(await snapshot(ctx, p, { inSitemap: true, blockHeavy: c.blockHeavy, axe: true, label: c.name }));
        counts.B++;
      });
      await ctx.close();
    }
  }

  if (passes.has('C')) {
    curPass = 'C';
    counts.C = 0;
    const day = new Intl.DateTimeFormat('en-CA', { timeZone: cfg.timezone }).format(new Date());
    for (const hhmm of CLOCK_TIMES) {
      const at = zonedInstant(day, hhmm, cfg.timezone);
      const ctx = await newContext(browser, { clockAt: at });
      await pool(CLOCK_PAGES.filter((p) => inSitemap.has(p)), 2, async (p) => {
        snapsBC.push(await snapshot(ctx, p, { inSitemap: true, label: `@${hhmm}`, blockHeavy: true }));
        counts.C++;
      });
      await ctx.close();
    }
  }

  if (passes.has('E')) {
    // Evening layer: noindex, so not in the sitemap and not in Pass A. Desktop light now, then with the page clock at 19:00 and 23:30
    // town time (rows that ended must be hidden). A town without the page answers 404 and is skipped.
    curPass = 'E';
    counts.E = 0;
    const day = new Intl.DateTimeFormat('en-CA', { timeZone: cfg.timezone }).format(new Date());
    // + the places that print the same event list: this week's roundup and (Brookings) the newest university digest
    const listPages = [...EVENING_PAGES, weekPagePath(cfg.timezone)];
    try {
      const uni = await fetch(`${base}/university/`, { headers: firstPartyHeaders(), signal: AbortSignal.timeout(20000) });
      const digest = uni.status === 200 ? DIGEST_LINK_RE.exec(await uni.text())?.[1] : null;
      if (digest) listPages.push(digest);
    } catch { /* no digest to visit */ }
    for (const clock of [null, '19:00', '23:30']) {
      const ctx = await newContext(browser, clock ? { clockAt: zonedInstant(day, clock, cfg.timezone) } : { blockHeavy: true });
      await pool(listPages, 2, async (p) => {
        const sn = await snapshot(ctx, p, { inSitemap: false, label: clock ? `@${clock}` : 'evening', blockHeavy: true });
        if (sn.status === 200) { snapsBC.push(sn); counts.E++; }
      });
      await ctx.close();
    }
  }

  let linkFindings = [], linksChecked = 0, linkPlan = null;
  if (withLinks) {
    const ctx = await newContext(browser, {});
    const r = await linkChecks(ctx, snapsA, inSitemap);
    linkFindings = r.findings; linksChecked = r.checked; linkPlan = r.plan;
    await ctx.close();
  }
  await browser.close();

  // web.routes: two plain requests, redirects not followed (the browser passes above would hide a 301/soft 404)
  curPass = 'routes';
  const probe = async (p) => {
    requests.routes++;
    try {
      const r = await fetch(`${base}${p}`, { redirect: 'manual', headers: firstPartyHeaders(), signal: AbortSignal.timeout(20000) });
      const body = r.status === 200 ? (await r.text()).slice(0, 2000) : (await r.body?.cancel(), '');
      return { status: r.status, body, location: r.headers.get('location') };
    } catch { return null; }
  };
  const routeProbes = { adsTxt: await probe('/ads.txt'), advertise: await probe('/advertise') };
  const navRoutes = await readNavRoutes(base, firstPartyHeaders());
  requests.routes += navRoutes.answers.length + 1;
  const routeResults = [...routeFindings(town, base, routeProbes), ...navRouteFindings(town, base, navRoutes)];

  const blocklist = JSON.parse(readFileSync(resolve(root, 'qa/out/blocklist.json'), 'utf8'));
  const compiled = compileBlocklist(blocklist);
  const waivers = JSON.parse(readFileSync(resolve(root, 'qa/known-issues.json'), 'utf8')).waivers;
  const today = new Date().toISOString().slice(0, 10);
  // paths the owner has approved for indexing; empty until the owner says yes (a page without noindex outside this list is a hard finding)
  const eveningApproved = (JSON.parse(readFileSync(resolve(root, 'qa/evening-index-approved.json'), 'utf8'))[town] ?? []);
  snapsA.sort((a, b) => a.path.localeCompare(b.path));
  const all = [
    ...snapsA.flatMap((s) => [...checkPage(s, town, compiled), ...safetyFindings(s, town)]),
    ...snapsBC.flatMap((s) => [...checkPage(s, town, compiled), ...checkDiag(s, town), ...eveningFindings(s, town, eveningApproved), ...safetyFindings(s, town)]),
    ...checkRun([...snapsA, ...snapsBC.filter((x) => x.label === 'evening')], town), ...linkFindings, ...routeResults,
  ];
  // the same defect seen in several combos is one finding per (check, path, message-sans-label)
  const seen = new Set();
  let findings = all.filter((f) => { const k = `${f.check}|${f.path}|${f.message}`; return seen.has(k) ? false : (seen.add(k), true); });
  findings = applyWaivers(findings, waivers, today);

  // proof that the fake clock really reached the page: first page's own Date per Pass C label
  const clock_seen = {};
  for (const s of snapsBC) if (s.label?.startsWith('@') && s.nowIso && !clock_seen[s.label]) clock_seen[s.label] = s.nowIso;

  const total = Object.values(requests).reduce((a, b) => a + b, 0);
  const result = { town, base, started, finished: new Date().toISOString(), passes: [...passes], loads: counts, links_checked: linksChecked, link_plan: linkPlan,
    pages: counts.A ?? 0, requests, requests_total: total, clock_seen, user_agent: UA, bypass_header: !!BYPASS, findings };
  mkdirSync(dirname(outFile), { recursive: true });
  writeFileSync(outFile, JSON.stringify(result, null, 2));
  const by = findings.reduce((a, f) => ((a[f.check] = (a[f.check] ?? 0) + 1), a), {});
  if (linkPlan) console.log(`[qa] ${town}: links ${JSON.stringify(linkPlan)}`);
  console.log(`[qa] ${town}: loads ${JSON.stringify(counts)}, requests ${JSON.stringify(requests)} = ${total}, findings ${JSON.stringify(by)}`);
}

main().catch((e) => { console.error(e); process.exit(1); });
