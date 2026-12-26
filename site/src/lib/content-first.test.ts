// Owner rule 2026-11-11: content comes straight after the H1; explanations, sources and method live in "About this page" at the bottom.
// The same checker runs on the real dist/ of every town in scripts/verify_content_first.mjs (part of the battery); this file pins its rules.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { findIntroText } from '../../../scripts/content_first.mjs';

const page = (body: string) => `<html><body><header>masthead</header><main id="main"><div class="shell">${body}</div></main><footer>f</footer></body></html>`;
const LONG = 'Public places in Example, with the address and whether it is open right now, checked against each official page.';

describe('findIntroText', () => {
  it('flags an explanatory paragraph between the H1 and the first content block', () => {
    const html = page(`<header><h1>Places</h1><p>${LONG}</p></header><ul class="x"><li>a</li></ul>`);
    expect(findIntroText(html, '/facilities/')).toHaveLength(1);
  });

  it("capital projects (2026-11-20 battery): a project page shows the City's own summary under the H1, the list page has no lede", () => {
    // Real Broomfield rows from the first live run: Stoneybrook Drive Retaining Wall Replacement's description, and the list page's
    // old lede (27 projects), which moved to About this page.
    const detail = page(`<article class="cip"><header><p class="cip-group">Timeline: see the City's page</p><h1>Stoneybrook Drive Retaining Wall Replacement</h1><p class="cip-sum">The Stoneybrook Drive Retaining Wall Replacement project is now complete.</p></header><section><h2>Timeline</h2><ul><li>a</li></ul></section></article>`);
    expect(findIntroText(detail, '/projects/stoneybrook-drive-retaining-wall-replacement/')).toEqual([]);
    const lede = `<p class="cip-lede">27 projects on the City's list of <a href="https://www.broomfield.org/3763/Current-Capital-Improvement-Projects">current capital improvement projects</a>. Phases and dates are the City's own words. The groups below only sort them by the City's timeline lines.</p>`;
    expect(findIntroText(page(`<header class="cip-head"><h1>Ongoing capital projects (per the City)</h1></header>${lede}<section class="cip-group"><ul><li>a</li></ul></section>`), '/projects/')).toHaveLength(1);
  });

  it('the seasonal link line (answer-next): label, one link and dates pass; any explaining sentence in the same class is red (owner 23 Dec 2026)', () => {
    // The real line of Broomfield /leaf-branch-drop-off/ in the red battery of 23 Dec 2026.
    const LINK = '<a href="/christmas-tree-recycling/" data-astro-cid-co5lh64p>Christmas tree recycling: drop-off sites</a>';
    const line = (inner: string) => findIntroText(page(`<header class="lede"><h1>Broomfield leaf, branch and yard waste drop-off</h1><p class="answer-next">${inner}</p></header><section><h2>Where</h2></section>`), '/leaf-branch-drop-off/');
    expect(line(`Now: ${LINK}, Dec 18 – Jan 14, 2027`)).toEqual([]);
    expect(line(`Next up: ${LINK}, 18 Dec – 14 Jan 2027`)).toEqual([]);
    expect(line(LONG)).toHaveLength(1);
    expect(line(`Now: ${LINK}, Dec 18 – Jan 14, 2027. The city takes live trees only.`)).toHaveLength(1);
    expect(line(`The city also takes trees. Now: ${LINK}, Dec 18 – Jan 14, 2027`)).toHaveLength(1);
    expect(line(`Now: ${LINK}, ${LINK}`)).toHaveLength(1);
    expect(line('Now: Christmas tree recycling: drop-off sites, Dec 18 – Jan 14, 2027')).toHaveLength(1);
  });

  it("/open-late/: the closing times, the trains and 'Regular hours' pass there and on no other page (owner 26 Dec 2026)", () => {
    const html = page('<h1>Open late in Chicago</h1><p class="rh" hidden><strong>Regular hours. They can differ today.</strong></p><p class="co-lead">The Red and Blue Lines run all night, every day.</p><section><h2>4 AM bars</h2></section>');
    expect(findIntroText(html, '/open-late/')).toEqual([]);
    expect(findIntroText(html, '/tonight/')).toHaveLength(2);
    expect(findIntroText(page(`<h1>Open late in Chicago</h1><p>${LONG}</p><ul></ul>`), '/open-late/')).toHaveLength(1);
  });

  it('passes when the content follows the H1 and the explanation sits in the about section', () => {
    const html = page(`<header><h1>Places</h1></header><ul><li>a</li></ul><section class="ui-about" data-about-this-page><h2>About this page</h2><p>${LONG}</p></section>`);
    expect(findIntroText(html, '/facilities/')).toEqual([]);
  });

  it('a holiday page\'s "Last checked" stamp is a data row, also with a two-digit day (2026-11-11: 30 chars tripped MIN_CHARS)', () => {
    const html = page(`<header class="hp-title"><h1>Thanksgiving 2026</h1><p class="hp-checked">Last checked <time datetime="2026-11-11">November 11, 2026</time></p></header><section class="hp-group"><ul><li>a</li></ul></section>`);
    expect(findIntroText(html, '/thanksgiving/')).toEqual([]);
  });

  it('the photo credit under the holiday band (H1 on the photo) is not an explanation (Fas 1b 2026-11-18)', () => {
    // The real Broomfield /thanksgiving/ markup from the 2026-11-18 Fas 1 build: band photo broomfield_co-autumn credit line.
    const html = page(`<header class="hp-title"><figure class="city-photo city-photo--band"><div class="city-photo__frame"><img src="/x-960.webp" alt="a"><div class="city-photo__scrim"><h1 class="hp-title__h1--photo">Thanksgiving 2026: closures, events, food help</h1></div></div><figcaption class="city-photo__credit"><p class="image-attribution"><a href="https://www.pexels.com/@elijah-pilchard">Photo by Elijah Pilchard on Pexels</a></p></figcaption></figure><p class="hp-checked">Checked November 4 – November 17, 2026</p></header><section class="hp-group"><ul><li>a</li></ul></section>`);
    expect(findIntroText(html, '/thanksgiving/')).toEqual([]);
  });

  it('the active-warning line above the front-page lead is allowed (standards: active warnings are the banner on top, Fas 1a 2026-11-18)', () => {
    // The real markup from the Broomfield front page built 2026-11-18 (SafetyNotices compact), followed by the lead.
    const html = page(`<header class="orientation"><h1>What's happening in Broomfield today</h1></header><p class="safety-compact" data-safety="compact" data-active-only="1" data-tz="America/Denver" data-radius="25" hidden> <strong>Fire and air:</strong> <span data-safety-line></span> <a href="/safety/">Details and evacuation links</a> </p><div class="front"><article class="lead"><h2>Thanksgiving</h2></article></div>`);
    expect(findIntroText(html, '/')).toEqual([]);
  });

  it("the weather hero's conditions line is data, not an explanation (Broomfield /weather/ failed the battery 2026-11-21 on it)", () => {
    // The real Broomfield /weather/ hero markup (heroHtml) with the conditions line the build printed that day.
    const html = page(`<header class="wx-head"><h1>Broomfield Weather: Today's Forecast and the Week Ahead</h1><p class="wx-meta"><a href="https://www.weather.gov/">National Weather Service</a></p></header><div data-weather-region><div class="ui-hero ui-hero--ink" data-wx-hero><p class="ui-hero__label">Today’s high</p><p class="ui-hero__value"><span>46°</span><span class="ui-hero__unit">F</span></p><p class="ui-hero__sub">Chance Light Snow then Partly Sunny</p><p class="ui-hero__meta">High 46° · Low 23°</p></div></div>`);
    expect(findIntroText(html, '/weather/')).toEqual([]);
    // The same text in an ordinary paragraph is still an explanation.
    expect(findIntroText(page(`<h1>T</h1><p>Chance Light Snow then Partly Sunny</p><ul><li>a</li></ul>`), '/weather/')).toHaveLength(1);
  });

  it("/new-year/'s date line and /christmas/'s link to /new-year/ are data and navigation (battery red 2026-12-11, owner yes)", () => {
    // Real Glasgow markup from the 2026-12-11 battery build (dist/new-year/ and dist/christmas/).
    const ny = page(`<h1>Hogmanay &amp; New Year in Glasgow 2026</h1> <p class="ny-dates">31 Dec – 2 Jan 2027 · <a href="/christmas/">Christmas in Glasgow</a> · <a href="/holidays/">Public holidays</a></p> <section><h2>Wednesday 31 December</h2></section>`);
    expect(findIntroText(ny, '/new-year/')).toEqual([]);
    const see = (cls: string, label: string) => page(`<header><h1>Christmas in Glasgow 2026</h1> <p class="${cls}"><a href="/new-year/">${label}</a></p> </header><section class="hm"><h2>Open and closed</h2></section>`);
    expect(findIntroText(see('hol__see', 'Hogmanay and New Year: events, what’s open and closed'), '/christmas/')).toEqual([]);
    // US template: the same line with config/countries/us.json newYear.label (changed fields: class and label).
    expect(findIntroText(see('hp-see', 'New Year: events, what’s open and closed'), '/christmas/')).toEqual([]);
    // The same text without the class is still flagged.
    expect(findIntroText(see('', 'Hogmanay and New Year: events, what’s open and closed'), '/christmas/')).toHaveLength(1);
  });

  it('flags a "Looking for X? See Y" link line too', () => {
    const html = page(`<h1>Past events</h1><p>Looking for what's coming up? See <a href="/events/">What's on</a>, updated every day.</p><h2>May</h2>`);
    expect(findIntroText(html, '/events/past/')).toHaveLength(1);
  });

  it('lets the data rows through: freshness stamp, vote status line, season status line, unofficial label', () => {
    for (const cls of ['cw-checked', 'vote-lead', 'season-status', 'er-unofficial', 'wx-meta']) {
      const html = page(`<h1>T</h1><p class="${cls}">Last checked 2:03 AM, Wednesday, November 11, 2026</p><ul><li>a</li></ul>`);
      expect(findIntroText(html, '/closures/'), cls).toEqual([]);
    }
  });

  it('ignores short labels and stops at the first block even when later text is long', () => {
    expect(findIntroText(page('<h1>T</h1><p>Short.</p><ul></ul>'), '/x/')).toEqual([]);
    expect(findIntroText(page(`<h1>T</h1><h2>Section</h2><p>${LONG}</p>`), '/x/')).toEqual([]);
  });

  it('allows pages whose opening text is the content (policy pages, detail pages) but still checks index pages', () => {
    const html = page(`<h1>T</h1><p>${LONG}</p><h2>Next</h2>`);
    for (const path of ['/about/', '/terms/', '/offline/', '/winter-guide/', '/s/some-story/', '/facilities/arrowhead-park/', '/city-hall/projects/rezoning/']) {
      expect(findIntroText(html, path), path).toEqual([]);
    }
    for (const path of ['/whats-on/', '/facilities/', '/city-hall/projects/']) expect(findIntroText(html, path), path).toHaveLength(1);
  });

  it('does not count the compact section hero image as content', () => {
    const html = page(`<img class="section-hero section-hero--compact" src="/a.jpg" alt=""><h1>T</h1><ul><li>a</li></ul>`);
    expect(findIntroText(html, '/today/')).toEqual([]);
  });
});

describe('page sources: the moved text is in the about slot', () => {
  const src = (rel: string) => readFileSync(join(__dirname, '..', rel), 'utf8');
  it('BaseLayout renders the about slot after the content, inside <main>', () => {
    // the template only: the frontmatter's notes on the markup quote these tags (comments moved there 2026-11-25)
    const file = src('layouts/BaseLayout.astro');
    const layout = file.slice(file.indexOf('\n---', 3) + 4);
    expect(layout).toContain('<slot name="about" />');
    expect(layout.indexOf('<slot />')).toBeLessThan(layout.indexOf('<slot name="about" />'));
    expect(layout.indexOf('<slot name="about" />')).toBeLessThan(layout.indexOf('<footer class="colophon">'));
  });
  it('AboutThisPage is open text under an "About this page" heading, not a <details>', () => {
    const c = src('components/ui/AboutThisPage.astro');
    expect(c).toContain("title = 'About this page'");
    expect(c).not.toContain('<details');
  });
  it('no page type outside the home/section heroes still imports SectionHero (owner 2026-11-11: only the compact /today, /tonight, /this-weekend heroes stay)', () => {
    const keep = new Set(['pages/today.astro', 'components/town-evening/TownTonight.astro', 'components/town-evening/TownWeekend.astro']);
    const pages = ['city-hall.astro', 'closures.astro', 'farm-report.astro', 'game-day.astro', 'jackrabbits.astro', 'sports.astro', 'university.astro', '[traffic].astro', 'workplace-watch/index.astro', 'city-hall/projects/[slug].astro'];
    for (const p of pages) expect(src(`pages/${p}`), p).not.toContain('<SectionHero');
    for (const p of keep) expect(src(p), p).toContain('<SectionHero');
  });
});
