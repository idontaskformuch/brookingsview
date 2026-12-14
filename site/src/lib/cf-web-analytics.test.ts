import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { ALL_CONFIGS } from './site-config';

// Cloudflare Web Analytics by hand (owner 2026-12-14, QA check build.cf-web-analytics-beacon). Automatic setup was on for all four
// towns but the beacon was in none of the live front pages (checked 14 Dec via PoliteFetcher), and Web Analytics recorded 30-310
// page loads in 30 days per town. The tokens are the account's rum/site_info site_token per zone, read 14 Dec 2026.
const layout = readFileSync(new URL('../layouts/BaseLayout.astro', import.meta.url), 'utf8');
const qaRun = readFileSync(new URL('../../../qa/web/run.mjs', import.meta.url), 'utf8');

const TOKENS: Record<string, string> = {
  brookings_sd: 'cc7ca9ebb0064c03a1abbc4f4dc8e65a',
  moreno_valley_ca: 'fcbff1d0837c40a0b610d714924a3b57',
  broomfield_co: '339e6592f3cd4f48a1735406dbb7b2b5',
  glasgow: '8222409ddaad4228bd41065d3476fa8e',
};

describe('Cloudflare Web Analytics beacon', () => {
  it('every town with a Web Analytics site has its own token in config', () => {
    for (const c of ALL_CONFIGS) {
      if (!(c.townId in TOKENS)) continue;
      expect(c.cfWebAnalyticsToken, c.townId).toBe(TOKENS[c.townId]);
    }
    expect(ALL_CONFIGS.filter((c) => c.cfWebAnalyticsToken).map((c) => c.townId).sort()).toEqual(Object.keys(TOKENS).sort());
  });

  it('the layout renders the official beacon with the town token, production only', () => {
    expect(layout).toContain('{siteConfig.cfWebAnalyticsToken && import.meta.env.PROD && (');
    expect(layout).toContain(
      '<script is:inline defer src="https://static.cloudflareinsights.com/beacon.min.js" data-cf-beacon={JSON.stringify({ token: siteConfig.cfWebAnalyticsToken })}></script>',
    );
  });

  it('is not consent-gated (cookieless): its block names no consent or GA4 condition', () => {
    // lastIndexOf: the template's own line, not the frontmatter's "[at: ...]" comment that names it.
    const start = layout.lastIndexOf('{siteConfig.cfWebAnalyticsToken && import.meta.env.PROD && (');
    const block = layout.slice(start, layout.indexOf(')}', start));
    expect(start).toBeGreaterThan(-1);
    expect(block).not.toMatch(/bvConsent|ga4|consent|optIn/i);
  });

  it('QA runs still abort the beacon, so QA traffic is never counted (CLAUDE.md 12)', () => {
    expect(qaRun).toMatch(/BLOCKED = \/\([^)]*cloudflareinsights/);
  });
});
