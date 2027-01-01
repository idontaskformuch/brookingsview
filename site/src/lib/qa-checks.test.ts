import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { parse } from 'ultrahtml';
import { querySelectorAll } from 'ultrahtml/selector';
// plain .mjs shared with the Node QA runner (qa/web/run.mjs)
import { checkPage, checkDiag, checkRun, compileBlocklist, applyWaivers, zonedInstant, duplicateContentFindings, routeFindings, eveningFindings, safetyFindings, challengeFinding, navRouteFindings } from '../../../qa/web/checks.mjs';
import { navPaths } from './nav-prune.mjs';

describe('qa preflight: a challenged home page is one finding, not one per URL (Glasgow into qa-daily, owner 2026-12-03)', () => {
  it('cf-mitigated: challenge', () => {
    const f = challengeFinding('glasgow', 'https://glasgowloop.co.uk/', 403, { 'cf-mitigated': 'challenge' }, '');
    expect(f?.check).toBe('web.status');
    expect(f?.path).toBe('/');
    expect(f?.message).toMatch(/sweep skipped/);
  });
  it('403 with the challenge page body, no header', () => {
    expect(challengeFinding('glasgow', 'u', 403, {}, '<title>Just a moment...</title>')).not.toBeNull();
  });
  it('a normal 200 or a plain 404 is not a challenge', () => {
    expect(challengeFinding('glasgow', 'u', 200, {}, '')).toBeNull();
    expect(challengeFinding('glasgow', 'u', 404, {}, 'Not found')).toBeNull();
  });
});

const GOOD_DESC = 'A page about hello world in town, with enough words to read as a real description of what the page answers for a resident.';
const base = {
  url: 'https://x.test/a/', path: '/a/', status: 200, redirects: 0, inSitemap: true,
  title: 'A page', titleCount: 1, h1: ['A'], metaRobots: '', mainText: 'Hello world', metaDescription: GOOD_DESC,
  imgAlts: [], loneDashNodes: 0, brokenImgs: [], consoleErrors: [], failedRequests: [], blockedAttempts: [],
};
const compiled = compileBlocklist({ brookings_sd: ['Moreno Valley', 'Inland Empire', '951'] });
const ids = (s: object, town = 'brookings_sd') => checkPage({ ...base, ...s }, town, compiled).map((f: { check: string }) => f.check);

describe('qa checkPage', () => {
  it('clean page has no findings', () => expect(ids({})).toEqual([]));
  it('non-200 -> web.status only', () => expect(ids({ status: 404, h1: [] })).toEqual(['web.status']));
  it('flags undefined / NaN / null / lone --', () => {
    expect(ids({ mainText: 'Starts undefined' })).toContain('web.literal');
    expect(ids({ mainText: 'NaN items' })).toContain('web.literal');
    expect(ids({ mainText: 'a null b' })).toContain('web.literal');
    expect(ids({ loneDashNodes: 1 })).toContain('web.literal');
    expect(ids({ mainText: 'The nullable column' })).not.toContain('web.literal');
  });
  it('h1/title rules', () => {
    expect(ids({ h1: [] })).toContain('web.h1');
    expect(ids({ h1: ['a', 'b'] })).toContain('web.h1');
    expect(ids({ titleCount: 2 })).toContain('web.h1');
    expect(ids({ title: '  ' })).toContain('web.h1');
  });
  it('broken image and console error are hard checks', () => {
    expect(ids({ brokenImgs: ['/i.png'] })).toContain('web.img');
    expect(ids({ consoleErrors: ['boom'] })).toContain('web.console');
  });
  it('cross-town leak is found with word boundaries (951 not inside 19512)', () => {
    expect(ids({ mainText: 'Moves to Moreno Valley soon' })).toContain('web.leak');
    expect(ids({ mainText: 'Call 951 555' })).toContain('web.leak');
    expect(ids({ mainText: 'Route 19512 closed' })).not.toContain('web.leak');
  });
  it('Cloudflare challenge is named in the status finding', () => {
    const f = checkPage({ ...base, status: 403, cfMitigated: 'challenge' }, 'brookings_sd', compiled);
    expect(f).toHaveLength(1);
    expect(f[0].message).toMatch(/cf-mitigated/);
  });
  it('noindex in sitemap', () => expect(ids({ metaRobots: 'noindex,follow' })).toContain('web.noindex-sitemap'));
  it('tracking attempts are reported (soft) not hidden', () => expect(ids({ blockedAttempts: ['https://www.googletagmanager.com/gtag/js'] })).toContain('qa.tracking'));
});

describe('qa run-level + waivers', () => {
  it('duplicate titles', () => {
    const f = checkRun([{ ...base, path: '/a/' }, { ...base, path: '/b/', metaDescription: `${GOOD_DESC} Second.` }], 'brookings_sd');
    expect(f.map((x: { check: string }) => x.check)).toEqual(['web.title-dup']);
  });
  it('waiver hides until expiry', () => {
    const f = [{ check: 'web.img', town: 'brookings_sd', path: '/a/' }];
    const w = [{ check: 'web.img', town: 'brookings_sd', url_pattern: '/a/', expires: '2026-12-01' }];
    expect(applyWaivers(f, w, '2026-11-01')).toEqual([]);
    expect(applyWaivers(f, w, '2026-12-02')).toHaveLength(1);
  });
});

describe('qa Q1 diag checks', () => {
  const d = (x: object) => checkDiag({ ...base, label: 'desktop-dark', emptySections: [], clientfill: null, staleAlerts: [], pastEvents: [], axe: [], ...x }, 'brookings_sd').map((f: { check: string }) => f.check);
  it('nothing to report on a clean probe', () => expect(d({})).toEqual([]));
  it('empty section', () => expect(d({ emptySections: ['Weather'] })).toEqual(['web.empty']));
  it('client fill: events in template, nothing shown, no note -> hard; any shown part is fine', () => {
    expect(d({ clientfill: { items: 4, tonight: false, tomorrow: false, none: false } })).toEqual(['web.clientfill']);
    expect(d({ clientfill: { items: 4, tonight: true, tomorrow: false, none: false } })).toEqual([]);
    expect(d({ clientfill: { items: 0, tonight: false, tomorrow: false, none: false } })).toEqual([]);
    expect(d({ clientfill: { items: 3, tonight: false, tomorrow: false, none: true } })).toEqual([]);
  });
  it('stale alert and past event', () => {
    expect(d({ staleAlerts: ['2026-10-20T01:00:00Z :: Winter storm'] })).toEqual(['web.stale-alert']);
    expect(d({ pastEvents: ['tonight: Concert'] })).toEqual(['web.past-event']);
  });
  it('axe: serious/critical hard, others soft', () => {
    expect(d({ axe: [{ id: 'color-contrast', impact: 'serious', help: 'x', count: 2, targets: ['a'] }] })).toEqual(['web.axe']);
    expect(d({ axe: [{ id: 'region', impact: 'moderate', help: 'x', count: 1, targets: ['a'] }] })).toEqual(['web.axe-minor']);
  });
  it('images blocked -> no broken-image finding', () => {
    expect(ids({ brokenImgs: ['/i.png'], imagesBlocked: true })).not.toContain('web.img');
  });
});

describe('qa zonedInstant', () => {
  it('town-local wall time -> UTC instant, DST aware', () => {
    expect(zonedInstant('2026-10-21', '19:00', 'America/Chicago').toISOString()).toBe('2026-10-22T00:00:00.000Z'); // CDT = UTC-5
    expect(zonedInstant('2026-12-21', '07:00', 'America/Denver').toISOString()).toBe('2026-12-21T14:00:00.000Z'); // MST = UTC-7
    expect(zonedInstant('2026-10-21', '23:30', 'America/Los_Angeles').toISOString()).toBe('2026-10-22T06:30:00.000Z'); // PDT = UTC-7
  });
});

describe('web.literal reads the page shell, not only <main> (born_from: stray ")}" under the nav, 2026-10-23)', () => {
  // Header HTML captured from the live site while the bug was live: `</nav> )}` left behind in BaseLayout.astro.
  const html = readFileSync(new URL('../../../tests/fixtures/qa_literal_stray_header_2026-10-23.html', import.meta.url), 'utf8');
  const shellText = html
    .replace(/<main[\s\S]*?<\/main>|<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>|<svg[\s\S]*?<\/svg>|<title[\s\S]*?<\/title>/g, ' ')
    .replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
  it('flags the captured buggy header', () => {
    expect(shellText).toContain(')}');
    const found = checkPage({ ...base, mainText: 'Body text', shellText }, 'brookingsview', compiled).filter((f: { check: string }) => f.check === 'web.literal');
    expect(found).toHaveLength(1);
    expect(found[0].message).toContain(')}');
  });
  it('flags loose code characters in the shell and in main', () => {
    for (const bad of [')}', '{{', '}}', '${']) {
      expect(ids({ shellText: `Menu ${bad} Today` })).toContain('web.literal');
      expect(ids({ mainText: `Hello ${bad} world` })).toContain('web.literal');
    }
  });
  it('a clean shell passes', () => expect(ids({ shellText: 'Skip to content Today Events (3) All sections' })).not.toContain('web.literal'));
});

describe('web.duplicate-content (born_from: University digest finding 2026-10-23)', () => {
  const snap = (path: string, mainText: string, outLinks: string[] = []) => ({ url: `https://x.test${path}`, path, status: 200, mainText, outLinks });
  const para = (n: number, seed: string) => Array.from({ length: n }, (_, i) => `${seed}${i % 17}`).join(' ');

  it('flags BOTH pages when the linked page is mostly text already on the linking page (real capture, before the fix)', () => {
    const fx = JSON.parse(readFileSync(new URL('../../../tests/fixtures/qa_duplicate_university_2026-10-23.json', import.meta.url), 'utf8')) as
      { town: string; pages: { path: string; text: string; outLinks: string[] }[] };
    const snaps = fx.pages.map((p) => snap(p.path, p.text, p.outLinks));
    const found = duplicateContentFindings(snaps, fx.town);
    expect(found.map((x: { path: string }) => x.path).sort()).toEqual(['/s/university-digest-2026-w34/', '/university/']);
    expect(found.every((x: { check: string }) => x.check === 'web.duplicate-content')).toBe(true);
    expect(found[0].message).toMatch(/\d+%/);
  });
  it('through checkRun, so the runner reports it with the other run-level checks', () => {
    const a = 'The strongest games this week include a home volleyball match and a choir concert in the evening on campus. '.repeat(6);
    const found = checkRun([{ ...snap('/list/', `${a} Plus other things here.`, ['/detail/']), title: 'L' }, { ...snap('/detail/', a), title: 'D' }], 'brookings_sd');
    expect(found.filter((x: { check: string }) => x.check === 'web.duplicate-content')).toHaveLength(2);
  });
  it('does not flag a detail page that adds real content beyond the teaser', () => {
    const teaser = para(60, 'alpha');
    const detail = `${teaser} ${para(200, 'beta')}`;
    expect(duplicateContentFindings([snap('/list/', teaser, ['/d/']), snap('/d/', detail)], 't')).toEqual([]);
  });
  it('only counts pages that LINK to it (two pages with similar text and no link are not flagged)', () => {
    const t = para(120, 'gamma');
    expect(duplicateContentFindings([snap('/a/', t), snap('/b/', t)], 't')).toEqual([]);
  });
  it('ignores short pages and survives a truncated teaser', () => {
    expect(duplicateContentFindings([snap('/a/', 'tiny text here', ['/b/']), snap('/b/', 'tiny text here')], 't')).toEqual([]);
    const full = para(150, 'delta');
    const truncated = full.split(' ').slice(0, 130).join(' ') + '…';
    expect(duplicateContentFindings([snap('/a/', `${truncated} more`, ['/b/']), snap('/b/', full)], 't').length).toBe(2);
  });
});

describe('web.stale-recently (born 2026-10-24: series start pages under "Recently")', () => {
  const snap = { ...base, label: 'desktop-light', emptySections: [], clientfill: null, staleAlerts: [], pastEvents: [], axe: [] };
  const ids = (x: object) => checkDiag({ ...snap, ...x }, 'glasgow').map((f: { check: string }) => f.check);
  it('flags an old card under Recently', () => expect(ids({ staleRecently: ['Board Games More Games (2026-06-01T23:00:00.000Z)'] })).toEqual(['web.stale-recently']));
  it('is quiet when there is none', () => expect(ids({ staleRecently: [] })).toEqual([]));
});

describe('web.routes (born 2026-10-28: soft-404 /ads.txt, /advertise without redirect)', () => {
  const run = (adsTxt: object | null, advertise: object | null) => routeFindings('brookings_sd', 'https://x.test', { adsTxt, advertise }).map((f: { path: string }) => f.path);
  const ok301 = { status: 301, location: 'https://x.test/advertising/' };
  it('fails the pre-fix behaviour: 200 "Not found" body on /ads.txt', () => expect(run({ status: 200, body: 'Not found' }, ok301)).toEqual(['/ads.txt']));
  it('fails the pre-fix behaviour: the commented placeholder file', () => expect(run({ status: 200, body: '# google.com, pub-0000000000000000, DIRECT, f08c47fec0942fa0' }, ok301)).toEqual(['/ads.txt']));
  it('accepts a real 404', () => expect(run({ status: 404, body: '' }, ok301)).toEqual([]));
  it('accepts a 200 with a real record (Moreno Valley)', () => expect(run({ status: 200, body: 'google.com, pub-9173970727436631, DIRECT, f08c47fec0942fa0' }, ok301)).toEqual([]));
  it('rejects an all-zero placeholder id even when uncommented', () => expect(run({ status: 200, body: 'google.com, pub-0000000000000000, DIRECT, f08c47fec0942fa0' }, ok301)).toEqual(['/ads.txt']));
  it('flags a 5xx on /ads.txt', () => expect(run({ status: 500, body: '' }, ok301)).toEqual(['/ads.txt']));
  it('flags /advertise as a 404, a 302 or a wrong target', () => {
    expect(run(null, { status: 404, location: null })).toEqual(['/advertise']);
    expect(run(null, { status: 302, location: '/advertising/' })).toEqual(['/advertise']);
    expect(run(null, { status: 301, location: '/contact/' })).toEqual(['/advertise']);
  });
  it('accepts a 301 to /advertising/, relative or absolute', () => {
    expect(run(null, { status: 301, location: '/advertising/' })).toEqual([]);
    expect(run(null, ok301)).toEqual([]);
  });
});

describe('web.nav-routes (born 1 Jan 2027: Manchester\'s menu linked /sports/, which answered 302 to the front page)', () => {
  const html = readFileSync(new URL('../../../tests/fixtures/qa_nav_routes_2027-01-01/manchester-front-page.html', import.meta.url), 'utf8'); // as served
  const links = [...navPaths(html)].map(([path, label]) => ({ path, label, status: 200, location: null as string | null }));
  const run = (read: { home: number; answers: typeof links }) => navRouteFindings('greater_manchester', 'https://manchesterview.co.uk', read).map((f: { path: string; message: string }) => [f.path, f.message]);
  it('reads the menu and the footer', () => expect(links.map((l) => l.path)).toEqual(expect.arrayContaining(['/sports/', '/today/', '/privacy/', '/about/'])));
  it('the answer of 1 Jan fails, a 200 on every link passes', () => {
    const served = links.map((l) => (l.path === '/sports/' ? { ...l, status: 302, location: 'https://manchesterview.co.uk/' } : l));
    expect(run({ home: 200, answers: served })).toEqual([['/sports/', 'linked in "Sections", answers HTTP 302 -> https://manchesterview.co.uk/, expected 200 at its own address']]);
    expect(run({ home: 200, answers: links })).toEqual([]);
  });
  it('a front page that could not be read is not a pass', () => {
    expect(run({ home: 403, answers: [] })).toHaveLength(1);
    expect(run({ home: 200, answers: [] })).toHaveLength(1);
  });
});

describe('evening layer checks (Pass E)', () => {
  const fx = JSON.parse(readFileSync(new URL('../../../tests/fixtures/qa_evening_2026-10-29.json', import.meta.url), 'utf8')) as
    { bad: Record<string, unknown>; good: Record<string, unknown>; bad_weekend: Record<string, unknown>; good_weekend: Record<string, unknown> };
  const run = (snap: Record<string, unknown>, approved: string[] = []) =>
    (eveningFindings(snap, 'glasgow', approved) as { check: string }[]).map((f) => f.check);
  it('the page as found 2026-10-29 trips every evening check', () => {
    const got = new Set(run(fx.bad));
    for (const id of ['evening.index-gate', 'evening.summary-count', 'evening.open-late-wording', 'evening.group-misfit', 'evening.dup-row',
      'evening.row-source', 'evening.garbled-title', 'evening.ended-row', 'evening.order', 'evening.stale-read',
      'evening.allcaps-title', 'evening.tour-listing', 'evening.venue-spelling', 'evening.free-claim']) expect(got.has(id), id).toBe(true);
    expect(run(fx.bad_weekend)).toContain('evening.weekend-forecast');
  });
  it('the same page after the fixes is clean', () => { expect(run(fx.good)).toEqual([]); expect(run(fx.good_weekend)).toEqual([]); });
  it('an approved path may be indexable; any other may not', () => {
    const open = { ...fx.good, metaRobots: 'index,follow' };
    expect(run(open)).toContain('evening.index-gate');
    expect(run(open, ['/tonight/'])).not.toContain('evening.index-gate');
  });
  it('every evening check is registered with born_from', () => {
    const reg = JSON.parse(readFileSync(new URL('../../../qa/checks.json', import.meta.url), 'utf8')).checks as Record<string, { born_from: string }>;
    for (const id of new Set(run(fx.bad))) expect(reg[id]?.born_from, id).toBeTruthy();
  });
  it('non-evening pages are untouched', () => expect(run({ ...fx.bad, evening: null })).toEqual([]));
});

describe('public-safety checks', () => {
  const fx = JSON.parse(readFileSync(new URL('../../../tests/fixtures/qa_safety_2026-10-29.json', import.meta.url), 'utf8')) as { bad: Record<string, unknown>; good: Record<string, unknown> };
  const run = (snap: Record<string, unknown>) => (safetyFindings(snap, 'moreno_valley_ca') as { check: string }[]).map((f) => f.check);
  it('a notice with a crime word, or a page that cannot reach its data, trips the checks', () => expect(run(fx.bad).sort()).toEqual(['safety.crime-word', 'safety.unavailable']));
  it('a normal fire and air page is clean', () => expect(run(fx.good)).toEqual([]));
  it('pages without notices are untouched', () => expect(run({ ...fx.bad, safety: null })).toEqual([]));
  it('both checks are registered with born_from', () => {
    const reg = JSON.parse(readFileSync(new URL('../../../qa/checks.json', import.meta.url), 'utf8')).checks as Record<string, { born_from: string }>;
    for (const id of ['safety.crime-word', 'safety.unavailable']) expect(reg[id]?.born_from, id).toBeTruthy();
  });
});

describe('QA runner files parse (a stray newline in run.mjs broke qa-daily 2026-10-24..27 and again 2026-10-29)', () => {
  it('node --check passes for every qa/web/*.mjs', async () => {
    const { execFileSync } = await import('node:child_process');
    const { readdirSync } = await import('node:fs');
    const dir = new URL('../../../qa/web/', import.meta.url);
    for (const f of readdirSync(dir).filter((n) => n.endsWith('.mjs'))) {
      expect(() => execFileSync(process.execPath, ['--check', new URL(f, dir).pathname.replace(/^\/([A-Za-z]:)/, '$1')], { stdio: 'pipe' }), f).not.toThrow();
    }
  });
});

describe('web.description (Bing "too short", 2026-11-03)', () => {
  const fx = JSON.parse(readFileSync(new URL('../../../tests/fixtures/qa_description_2026-11-03.json', import.meta.url), 'utf8')) as {
    bad: { path: string; metaDescription: string }[]; dup: { path: string; metaDescription: string }[]; good: { path: string; metaDescription: string }[];
  };
  const snap = (x: { path: string; metaDescription: string }) => ({ ...base, ...x, url: `https://x.test${x.path}` });
  it('every real bad description trips the check, a good one does not', () => {
    for (const x of fx.bad) expect(ids(snap(x)), x.path).toContain('web.description');
    for (const x of fx.good) expect(ids(snap(x)), x.path).not.toContain('web.description');
  });
  it('noindex pages are not checked', () => expect(ids({ metaDescription: '', metaRobots: 'noindex,follow' })).not.toContain('web.description'));
  it('the same description on two URLs in a run is reported once, a repeat of the same URL is not', () => {
    const found = (checkRun(fx.dup.map(snap), 'brookings_sd') as { check: string }[]).filter((f) => f.check === 'web.description');
    expect(found).toHaveLength(1);
    expect((checkRun([snap(fx.dup[0]), snap(fx.dup[0])], 'brookings_sd') as { check: string }[]).filter((f) => f.check === 'web.description')).toHaveLength(0);
  });
});

describe('web.zero-count (Moreno /home-sales/ "0 most recent", 2026-11-05)', () => {
  const fx = JSON.parse(readFileSync(new URL('../../../tests/fixtures/qa_zero_count_2026-11-05.json', import.meta.url), 'utf8')) as {
    bad: { path: string; headingTexts: string[] }[]; good: { path: string; headingTexts: string[] }[];
  };
  it('a heading that announces zero trips the check, real counts and decimals do not', () => {
    for (const x of fx.bad) expect(ids(x), x.headingTexts.join('|')).toContain('web.zero-count');
    for (const x of fx.good) expect(ids(x), x.headingTexts.join('|')).not.toContain('web.zero-count');
  });
});

describe('web.hscroll (390 px sideways scroll, 2026-11-05)', () => {
  const fx = JSON.parse(readFileSync(new URL('../../../tests/fixtures/qa_hscroll_2026-11-05.json', import.meta.url), 'utf8')) as {
    bad: Record<string, unknown>[]; good: Record<string, unknown>[];
  };
  const diag = (x: object) => (checkDiag({ ...base, ...x }, 'brookings_sd') as { check: string }[]).map((f) => f.check);
  it('a page wider than the phone viewport trips the check, one that fits (or a desktop combo) does not', () => {
    for (const x of fx.bad) expect(diag(x), String(x.path)).toContain('web.hscroll');
    for (const x of fx.good) expect(diag(x), String(x.path)).not.toContain('web.hscroll');
  });
  it('the message names the offender', () => {
    const m = (checkDiag({ ...base, ...fx.bad[0] }, 'brookings_sd') as { message: string }[])[0].message;
    expect(m).toContain('table.jobs');
  });
});

describe('meetings checks (Phase 3, 2026-11-05)', () => {
  const fx = JSON.parse(readFileSync(new URL('../../../tests/fixtures/qa_meetings_2026-11-05.json', import.meta.url), 'utf8')) as Record<string, { bad: object[]; good: object[] }>;
  const page = (x: object) => (checkPage({ ...base, ...x }, 'brookings_sd', compiled) as { check: string }[]).map((f) => f.check);
  it.each([['replacementChar', 'web.replacement-char'], ['emptyLink', 'web.empty-link'], ['unknownOrgan', 'meetings.unknown-organ']])('%s trips %s and the good snapshots do not', (key, check) => {
    for (const x of fx[key].bad) expect(page(x), JSON.stringify(x)).toContain(check);
    for (const x of fx[key].good) expect(page(x), JSON.stringify(x)).not.toContain(check);
  });
});

describe('event tile probe aims at the date-tile list (2026-11-09)', () => {
  const read = (f: string) => readFileSync(new URL(f, import.meta.url), 'utf8');
  const probe = /eventBigTiles:[\s\S]*?emptyLinks:/.exec(read('../../../qa/web/run.mjs'))?.[0] ?? '';
  it('the probe in qa/web/run.mjs selects what the date-tile components really print, not the removed .evd lists', () => {
    expect(probe).not.toBe('');
    expect(probe).not.toMatch(/\.evdb/);
    expect(probe).toMatch(/\[data-pop-list\]/);
    expect(probe).toMatch(/\[data-pop-tile\]/);
    expect(read('../components/pop/PopEventList.astro')).toMatch(/data-pop-list/);
    expect(read('../components/pop/DayTile.astro')).toMatch(/data-pop-tile/);
  });
  it('the probe also covers the rollout places: pictures in /tonight, /this-weekend and week/digest lists, the old list markup, and the time tile', () => {
    expect(probe).toMatch(/\[data-ev-page\] img/);
    expect(probe).toMatch(/\.wk-groups img/);
    expect(probe).toMatch(/\.ev-card/);
    expect(probe).toMatch(/\.wk-row/);
    expect(probe).toMatch(/\.ev-row:not\(\[data-late\]\) > \.ev-time/);
    expect(probe).toMatch(/\[data-pop-time-tile\]/);
    expect(read('../components/pop/TimeTile.astro')).toMatch(/data-pop-time-tile/);
  });
  it('every place that prints event rows uses the date-tile list, and Pass E loads them (/tonight, /this-weekend, this week, the digest)', () => {
    expect(read('../components/evening/EveningDay.astro')).toMatch(/<PopEventList/);
    expect(read('../components/tonight/TonightRows.astro')).toMatch(/<PopEventList/);
    // /tonight's rows are all in TonightRows since "Up next" went (design lift rollout b, owner 2026-11-26 (10)).
    expect(read('../components/town-evening/TownTonight.astro')).toMatch(/<TonightRows /);
    expect(read('../components/WeekGroupList.astro')).toMatch(/<PopEventList/);
    // /this-week/ moved to the day blocks of /events/ (design lift rollout a, owner 2026-11-26 (7)): EventDays, not the tile list.
    expect(read('../components/ThisWeekView.astro')).toMatch(/<EventDays /);
    // The digest's event rows moved into components/UniversityDigest.astro (template-built digest, owner 2026-11-18 G5).
    expect(read('../pages/s/[slug].astro')).toMatch(/<UniversityDigest/);
    expect(read('../components/UniversityDigest.astro')).toMatch(/<WeekGroupList/);
    for (const f of ['../components/evening/EveningDay.astro', '../components/tonight/TonightRows.astro', '../components/WeekGroupList.astro', '../components/town-evening/TownTonight.astro', '../pages/this-weekend.astro', '../components/ThisWeekView.astro']) {
      expect(read(f), f).not.toMatch(/class="(ev-card|ev-highlights|wk-row|wk-list)"|<EveningCard|<EveningRow/);
    }
    const run = read('../../../qa/web/run.mjs');
    expect(run).toMatch(/\[\.\.\.EVENING_PAGES, weekPagePath\(/);
    expect(run).toMatch(/DIGEST_LINK_RE/);
  });
  it('nothing in the site prints the old .evd day list any more', () => {
    for (const f of ['../pages/events.astro', '../pages/index.astro', '../components/pop/PopEventList.astro', '../components/events/BigShowsNearby.astro']) {
      expect(read(f), f).not.toMatch(/class="evdb|class=\{`evdb/);
    }
  });
});

describe('old event row markup vs the design system EventRow (Fas 4, 2026-11-21)', () => {
  // The probe's old-markup selector, read from qa/web/run.mjs and run on real markup: the EventRow (.ev-row + .ev-row__time) that /events/,
  // /today/ and /whats-on/ print since Fas 4 must pass; the removed EveningRow (.ev-row + .ev-time) must still be a finding.
  const run = readFileSync(new URL('../../../qa/web/run.mjs', import.meta.url), 'utf8');
  const sel = /querySelectorAll\('(\.ev-card, [^']+)'\)/.exec(run)?.[1] ?? '';
  const dir = '../../../tests/fixtures/qa_event_row_markup_2026-11-21/';
  const findings = (f: string) => {
    const doc = parse(readFileSync(new URL(dir + f, import.meta.url), 'utf8'));
    // ultrahtml takes one selector at a time; the quoted attribute in .tc-cat:not([data-bucket="late"]) is unquoted for it (same meaning)
    const hits = sel.split(/,\s*/).flatMap((one) => querySelectorAll(doc, one.replace(/="([^"]*)"/g, '=$1')));
    const eventBigTiles = hits.map((n) => `old event list markup (.${(n as { attributes: Record<string, string> }).attributes.class.split(/\s+/)[0]}) where the date-tile list belongs`);
    return (checkPage({ ...base, eventBigTiles }, 'glasgow', compiled) as { check: string }[]).map((x) => x.check);
  };
  it('reads the selector from the probe', () => expect(sel).toMatch(/\.ev-card/));
  it('the new EventRow (event-332696 as built) is not a finding', () => expect(findings('new-eventrow.html')).not.toContain('web.event-big-tile'));
  it('the same row in the old EveningRow markup is a finding', () => expect(findings('old-eveningrow.html')).toContain('web.event-big-tile'));
});

describe('event tile check (2026-11-06)', () => {
  const fx = JSON.parse(readFileSync(new URL('../../../tests/fixtures/qa_event_tiles_2026-11-06.json', import.meta.url), 'utf8')) as Record<string, { bad: object[]; good: object[] }>;
  const page = (x: object) => (checkPage({ ...base, ...x }, 'moreno_valley_ca', compiled) as { check: string }[]).map((f) => f.check);
  it('a full-size tile in an events list trips web.event-big-tile; none does not', () => {
    for (const x of fx.eventBigTile.bad) expect(page(x), JSON.stringify(x)).toContain('web.event-big-tile');
    for (const x of fx.eventBigTile.good) expect(page(x), JSON.stringify(x)).not.toContain('web.event-big-tile');
  });
});

describe('web.double-period (born_from: "about 12:30 p.m.." on Brookings /game-day/, build 2026-11-12)', () => {
  it('flags the real /game-day/ line', () => {
    expect(ids({ mainText: 'Gates open 90 minutes before kickoff, about 12:30 p.m..' })).toContain('web.double-period');
  });
  it('an ellipsis, a path and one period are fine', () => {
    expect(ids({ mainText: 'Gates open 90 minutes before kickoff, about 12:30 p.m. More...' })).not.toContain('web.double-period');
    expect(ids({ mainText: 'see ../events/' })).not.toContain('web.double-period');
  });
});
