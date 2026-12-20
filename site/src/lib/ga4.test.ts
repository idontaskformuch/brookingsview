import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { describe, expect, it } from 'vitest';
import { ga4GuardProblem, ga4NeedsOptIn } from './ga4';

// GA4 for Glasgow (owner 2026-11-24): opt-in for every visitor, a way to change the choice, a placeholder the build refuses.
const layout = readFileSync(new URL('../layouts/BaseLayout.astro', import.meta.url), 'utf8');
const banner = readFileSync(new URL('../components/CookieBanner.astro', import.meta.url), 'utf8');
const cookiesGb = readFileSync(new URL('../components/legal/gb/CookiesBody.astro', import.meta.url), 'utf8');

describe('ga4GuardProblem', () => {
  it('stops the build only for a UK town with an id that is not in opt-in mode', () => {
    expect(ga4GuardProblem('gb', 'G-ABCDEFGH12', false)).toMatch(/opt-in/);
    expect(ga4GuardProblem('gb', 'G-ABCDEFGH12', true)).toBeNull();
    expect(ga4GuardProblem('gb', undefined, false)).toBeNull(); // no id: nothing rendered, no build error
    expect(ga4GuardProblem('us', 'G-L7JGXKQVNV', false)).toBeNull(); // Moreno Valley's real id, opt-out as before
  });
  it('the opt-in mode comes from the country profile: gb opt-in, us opt-out', () => {
    expect(ga4NeedsOptIn('gb')).toBe(true);
    expect(ga4NeedsOptIn('us')).toBe(false);
  });
});

describe('gb legal texts match what the site does (owner 2026-11-24)', () => {
  const privacyGb = readFileSync(new URL('../components/legal/gb/PrivacyBody.astro', import.meta.url), 'utf8');
  // Cloudflare Web Analytics: gone 3 Dec (owner 3 dec (10), no beacon live), REVERSED 14 Dec (owner 2026-12-14): the beacon is in
  // BaseLayout (cf-web-analytics.test.ts), so the texts MUST describe it, in the owner's wording. Since 16 Dec Cloudflare injects
  // it (no token in the code); the texts stay, gated on site-config cfWebAnalytics (owner 2026-12-16: same service).
  it('cookies page: Cloudflare Web Analytics listed as analytics that set no cookies, GA4 only after Accept, change via Cookie settings, the _ga cookies named', () => {
    expect(cookiesGb).toContain('{siteConfig.cfWebAnalytics && (');
    expect(cookiesGb).toContain('<h2>Analytics that set no cookies</h2>');
    expect(cookiesGb).toContain('<strong>Cloudflare Web Analytics.</strong> We use Cloudflare Web Analytics to count page views.');
    expect(cookiesGb).toContain('our legitimate interest in understanding how the site is used.');
    expect(cookiesGb).toContain('switched off until you press <strong>Accept analytics cookies</strong> in the cookie banner');
    // Owner 2026-12-16: the page names the banner buttons as the banner does (build.gb-cookie-banner-wording).
    expect(cookiesGb).toContain('press <strong>Reject analytics cookies</strong>, or do not answer');
    expect(cookiesGb).toContain('change to <strong>Reject analytics cookies</strong>');
    expect(cookiesGb).not.toMatch(/<strong>(Accept|Decline)<\/strong>|After Accept|change to Decline/);
    expect(cookiesGb).toContain('data-cookie-settings>Cookie settings</button>');
    expect(cookiesGb).toContain('<code>_ga</code>');
  });
  it('privacy page: Google as recipient, consent only, 14-month retention', () => {
    expect(privacyGb).toContain('The recipient is Google');
    expect(privacyGb).toContain('Our lawful basis is your consent');
    expect(privacyGb).toContain('keep this data for 14 months');
  });
  it('privacy pages (gb + us): Cloudflare Web Analytics in the owner wording, gb with legitimate interest (owner 2026-12-14)', () => {
    const privacyUs = readFileSync(new URL('../pages/privacy.astro', import.meta.url), 'utf8');
    const flat = (s: string) => s.replace(/\s+/g, ' ');
    const wording = 'We use Cloudflare Web Analytics to count page views. It does not set cookies or store anything on your device, and it '
      + 'does not follow you across other websites. It records which page was visited, the referring page, browser and device type, '
      + 'and country. Cloudflare processes this for us as our service provider.';
    for (const [name, src] of [['gb', privacyGb], ['us', privacyUs]] as const) {
      expect(src, name).toContain('{siteConfig.cfWebAnalytics && (');
      expect(flat(src), name).toContain(wording);
    }
    expect(flat(privacyGb)).toContain('We rely on our legitimate interest in understanding how the site is used.');
    expect(flat(privacyUs)).not.toContain('legitimate interest'); // gb pages only
    expect(flat(cookiesGb)).toContain(wording);
    // US cookies page (owner 20 Dec 2026): the same paragraph under the gb heading, without the legitimate-interest sentence.
    const cookiesUs = readFileSync(new URL('../pages/cookies.astro', import.meta.url), 'utf8');
    expect(cookiesUs).toContain('{siteConfig.cfWebAnalytics && (');
    expect(cookiesUs).toContain('<h2>Analytics that set no cookies</h2>');
    expect(flat(cookiesUs)).toContain(`<strong>Cloudflare Web Analytics.</strong> ${wording}`);
    expect(flat(cookiesUs)).not.toContain('legitimate interest');
  });
});

describe('BaseLayout wiring', () => {
  it('throws only through ga4GuardProblem, and the opt-in script is separate from the opt-out one', () => {
    expect(layout).toContain('ga4GuardProblem(siteConfig.country, siteConfig.ga4MeasurementId, ga4OptIn)');
    expect(layout).not.toContain('PLACEHOLDER');
    expect(layout).toContain('import.meta.env.PROD && !ga4OptIn');
    expect(layout).toContain('import.meta.env.PROD && ga4OptIn');
  });
  it('shows "Cookie settings" in the footer of an opt-in town and the cookies page, both opening the banner again', () => {
    expect(layout).toContain('data-cookie-settings>Cookie settings</button>');
    expect(cookiesGb).toContain('data-cookie-settings>Cookie settings</button>');
    expect(banner).toContain("closest('[data-cookie-settings]')");
    expect(banner).toContain('banner.hidden = false');
  });
  // Opt-in banner wording (owner 2026-12-16): the GOV.UK Design System cookie banner text (OGL/MIT), adapted to the site's name.
  // Replaces the one-line "We use cookies to see which pages people read. More" + Decline/Accept of 2026-11-25.
  const optInBranch = banner.slice(banner.indexOf('{optIn ? ('), banner.indexOf(') : (', banner.indexOf('{optIn ? (')));
  it('the opt-in banner asks in the GOV.UK wording, with the site name in the heading', () => {
    expect(optInBranch).toContain('<h2 class="banner__heading">Cookies on {siteConfig.siteName}</h2>');
    expect(optInBranch).toContain("<p>We'd like to use analytics cookies so we can understand how you use the site and make improvements.</p>");
    expect(optInBranch).toContain('<button type="button" data-consent="accepted">Accept analytics cookies</button>');
    expect(optInBranch).toContain('<button type="button" data-consent="declined">Reject analytics cookies</button>');
    expect(optInBranch).toContain('<a class="banner__link" href="/cookies/">View cookies</a>');
    expect(optInBranch).not.toContain('We use cookies to see which pages people read');
    expect(optInBranch).not.toMatch(/>(Accept|Decline)<\/button>/);
  });
  it('the opt-in banner confirms the choice in the GOV.UK wording, with a link to /cookies/ and a way to hide it', () => {
    for (const [choice, verb] of [['accepted', 'accepted'], ['declined', 'rejected']] as const) {
      const at = optInBranch.indexOf(`data-banner-confirm="${choice}"`);
      expect(at, choice).toBeGreaterThan(-1);
      const block = optInBranch.slice(at, optInBranch.indexOf('Hide cookie message', at) + 40);
      expect(block, choice).toContain(`<p>You've ${verb} analytics cookies. You can <a href="/cookies/">change your cookie settings</a> at any time.</p>`);
      expect(block, choice).toContain('data-banner-hide>Hide cookie message</button>');
      expect(optInBranch.slice(at - 60, at + 80), choice).toContain('hidden');
    }
    // the script swaps the question for the confirmation of the choice made, and "Cookie settings" brings the question back
    expect(banner).toContain('question.hidden = true;');
    expect(banner).toContain('confirm.hidden = false;');
    expect(banner).toContain('showQuestion();');
  });
  it('Accept and Reject have equal weight: no class on either button, so the same style; no GOV.UK look', () => {
    const buttons = optInBranch.match(/<button[^>]*data-consent=[^>]*>/g) ?? [];
    expect(buttons).toHaveLength(2);
    for (const b of buttons) expect(b).not.toContain('class');
    // markup and CSS only (the comments name GOV.UK as the source of the wording): no govuk-* classes, GDS font, GOV.UK colours or crown
    const style = banner.slice(banner.indexOf('<style>'), banner.indexOf('</style>'));
    for (const part of [optInBranch, style]) expect(part).not.toMatch(/govuk|GDS Transport|#1d70b8|#00703c|#0b0c0c|crown/i);
    expect(style).toContain('var(--font-ui)');
    // the US banner keeps its own text and buttons
    expect(banner).toContain('data-consent="declined">Decline</button>');
    expect(banner).toContain('data-consent="accepted" class="banner__accept">Okay</button>');
  });
  it('the opt-in banner keeps the consent values GA4 listens for (accepted/declined); "Cookie settings" stays on the cookies page', () => {
    expect(optInBranch).not.toContain('Cookie settings');
    expect(cookiesGb).toContain('data-cookie-settings>Cookie settings</button>');
    expect(banner).toContain("setConsent(choice);");
    expect(banner).toContain("const choice = btn.getAttribute('data-consent') as 'accepted' | 'declined';");
  });
  it('without an id there is no GA4 script, no footer "Cookie settings" and (UK) no banner', () => {
    expect(layout).toContain('{siteConfig.ga4MeasurementId && import.meta.env.PROD && !ga4OptIn && (');
    expect(layout).toContain('{siteConfig.ga4MeasurementId && import.meta.env.PROD && ga4OptIn && (');
    expect(layout).toContain('{ga4OptIn && siteConfig.ga4MeasurementId && <button');
  });
  it('a UK town without GA4 shows no banner (nothing needs consent)', () => {
    // Since Chicago C2 the rule lives in cookieBannerShown (tested below); the layout calls it.
    expect(layout).toContain('{cookieBannerShown(siteConfig) && <CookieBanner');
  });
});

/** Runs the real opt-in <script is:inline> from BaseLayout in a fake browser. */
function optInScript(): string {
  const start = layout.indexOf('import.meta.env.PROD && ga4OptIn && (');
  const open = layout.indexOf('<script is:inline data-ga4-id', start);
  const body = layout.slice(layout.indexOf('>', open) + 1, layout.indexOf('</script>', open));
  return body;
}

function browser(stored: string | null) {
  const appended: string[] = [];
  const listeners: Record<string, ((e: unknown) => void)[]> = {};
  const win: Record<string, unknown> = {
    addEventListener: (t: string, f: (e: unknown) => void) => (listeners[t] ||= []).push(f),
    dataLayer: undefined,
  };
  const ctx = {
    window: win,
    document: {
      currentScript: { dataset: { ga4Id: 'G-ABCDEFGH12' } },
      createElement: () => ({}),
      head: { appendChild: (el: { src?: string }) => appended.push(el.src ?? '') },
      cookie: '',
    },
    location: { hostname: 'www.glasgowloop.co.uk' },
    localStorage: { getItem: () => stored },
    encodeURIComponent, Date,
  };
  vm.createContext(ctx);
  vm.runInContext(optInScript(), ctx);
  return { appended, win, fire: (choice: string) => (listeners['bv:consent'] || []).forEach((f) => f({ detail: { choice } })) };
}

describe('the opt-in GA4 script, run for real', () => {
  const rec = (choice: string) => JSON.stringify({ choice, ts: 1 });
  it('loads nothing without a stored choice, after Decline, or when storage is unreadable', () => {
    expect(browser(null).appended).toEqual([]);
    expect(browser(rec('declined')).appended).toEqual([]);
    expect(browser('not json').appended).toEqual([]);
  });
  it('loads gtag.js only when the stored choice is accepted', () => {
    expect(browser(rec('accepted')).appended).toEqual(['https://www.googletagmanager.com/gtag/js?id=G-ABCDEFGH12']);
  });
  it('Accept in the banner loads it at once; Decline later switches it off and the next page view loads nothing', () => {
    const b = browser(null);
    b.fire('accepted');
    expect(b.appended).toHaveLength(1);
    b.fire('declined');
    expect(b.win['ga-disable-G-ABCDEFGH12']).toBe(true);
    expect(browser(rec('declined')).appended).toEqual([]); // the next page view, with the stored Decline
  });
});

describe('cookieBannerShown (Chicago C2, 2026-12-17)', () => {
  it('a US town with no GA4 and no ads gets no banner (the skeleton said "We use Google Analytics" without it)', async () => {
    const { cookieBannerShown } = await import('./ga4');
    const { ALL_CONFIGS } = await import('./site-config');
    const chicago = ALL_CONFIGS.find((c) => c.townId === 'chicago_il')!;
    // Chicago has had GA4 since 19 Dec 2026 (owner, G-TKS4R7JNZX, opt-out like the other US sites): the C2 rule is tested on its row
    // with only the id removed.
    expect(cookieBannerShown({ ...chicago, ga4MeasurementId: undefined })).toBe(false);
    expect(chicago.ga4MeasurementId).toBe('G-TKS4R7JNZX');
    expect(ga4NeedsOptIn(chicago.country)).toBe(false);
    // every town with a GA4 id shows its banner; Manchester (M2 skeleton, 20 Dec 2026) has no id until M6, no ads -> no banner
    // (Cloudflare Web Analytics sets no cookie)
    for (const c of ALL_CONFIGS) expect(cookieBannerShown(c), c.townId).toBe(Boolean(c.ga4MeasurementId));
    expect(ALL_CONFIGS.filter((c) => !c.ga4MeasurementId).map((c) => c.townId)).toEqual(['greater_manchester']);
    expect(cookieBannerShown({ country: 'us', ads: { enabled: true } })).toBe(true);
    expect(cookieBannerShown({ country: 'gb', ads: { enabled: true } })).toBe(false);
  });
});
