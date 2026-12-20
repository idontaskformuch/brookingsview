import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { ALL_CONFIGS } from './site-config';
import { manualBeaconMarkers } from '../../../scripts/verify_no_manual_cwa_beacon.mjs';

// QA build.cf-web-analytics-beacon, REVERSED (owner 2026-12-16). 14 Dec (9ab2cab9) added the Web Analytics beacon by hand because a
// PoliteFetcher check from Sweden saw none in the live HTML; the sites' automatic setup excludes EU visitors (rum/site_info
// ruleset.lite = true), so it was there for everyone else: browsers posted to each zone's /cdn-cgi/rum 10-14 Dec. The manual snippet
// then took its place on every page, reported to cloudflareinsights.com, and Web Analytics recorded ~0 page loads from 14 Dec 13:38Z.
// Rule now: no beacon and no token in the code; Cloudflare injects it. The privacy texts keep describing the same service.
const layout = readFileSync(new URL('../layouts/BaseLayout.astro', import.meta.url), 'utf8');
const configSrc = readFileSync(new URL('./site-config.ts', import.meta.url), 'utf8');
const qaRun = readFileSync(new URL('../../../qa/web/run.mjs', import.meta.url), 'utf8');

/** The real tag from the live https://brookingsview.com/ front page, fetched 2026-12-16 ~04:05Z via PoliteFetcher (build
 *  2026-12-15T23:02:40Z). The one changed field: the token value is replaced by a placeholder (rule 15). */
const LIVE_TAG_16_DEC = '<script defer src="https://static.cloudflareinsights.com/beacon.min.js" data-cf-beacon="{&quot;token&quot;:&quot;TOKEN&quot;}"></script>';

describe('Cloudflare Web Analytics: no hand-added beacon (Cloudflare injects it)', () => {
  it('the built-page check flags the live tag of 16 Dec and passes a page without it', () => {
    expect(manualBeaconMarkers(`<body><main></main>${LIVE_TAG_16_DEC}</body>`)).toEqual(['static.cloudflareinsights.com/beacon.min.js', 'data-cf-beacon']);
    expect(manualBeaconMarkers('<body><main><a href="/privacy/">Privacy</a> Cloudflare Web Analytics</main></body>')).toEqual([]);
  });

  it('the layout renders no beacon', () => {
    expect(layout).not.toMatch(/cloudflareinsights|data-cf-beacon/);
  });

  it('no Web Analytics token in site-config; the six towns with a Web Analytics site carry the flag the privacy texts read (chicago_il: owner 19 Dec 2026; greater_manchester: M2 20 Dec, L10)', () => {
    expect(configSrc).not.toMatch(/cfWebAnalyticsToken/);
    expect(ALL_CONFIGS.filter((c) => c.cfWebAnalytics).map((c) => c.townId).sort())
      .toEqual(['brookings_sd', 'broomfield_co', 'chicago_il', 'glasgow', 'greater_manchester', 'moreno_valley_ca']);
  });

  it('QA runs still abort cloudflareinsights (the injected beacon loads from there too), so QA traffic is never counted (CLAUDE.md 12)', () => {
    expect(qaRun).toMatch(/BLOCKED = \/\([^)]*cloudflareinsights/);
  });
});
