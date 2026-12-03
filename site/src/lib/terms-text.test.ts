import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { ALL_CONFIGS } from './site-config';
import { termsServiceSentence } from './terms-text';
import { hasCommentsOrPolls } from './reader-input';

// Owner 3 dec (10), D. Before: US /terms/ said "an automated local news site", Glasgow "an automated local information
// site", /about "local information service"; "Comments and polls" stood in all three US towns although only Moreno Valley
// and Broomfield had Worker Pulse.
const usTerms = readFileSync(new URL('../pages/terms.astro', import.meta.url), 'utf8');
const gbTerms = readFileSync(new URL('../components/legal/gb/TermsBody.astro', import.meta.url), 'utf8');

describe('terms (D)', () => {
  it('both terms pages use the one approved sentence', () => {
    expect(termsServiceSentence('Glasgow Loop')).toBe('Glasgow Loop is a local information service: public information, such as meeting agendas, calendars and official alerts, collected by software and shown as the source published it.');
    for (const page of [usTerms, gbTerms]) {
      expect(page).toContain('termsServiceSentence(siteConfig.siteName)');
      expect(page).not.toMatch(/automated local (news|information) site/);
    }
  });
  it('"Comments and polls" follows the feature, not the town', () => {
    for (const page of [usTerms, gbTerms]) expect(page).toMatch(/hasCommentsOrPolls\(siteConfig\) && \(\s*(<>)?\s*<>?\s*<h2>Comments and polls<\/h2>/);
    const on = ALL_CONFIGS.filter((c) => hasCommentsOrPolls(c)).map((c) => c.townId);
    expect(on).toEqual(['moreno_valley_ca']); // Worker Pulse (comments + shift poll) is Moreno Valley's only since A3
    expect(hasCommentsOrPolls({ hasWorkplaceWatch: true })).toBe(true);
    expect(hasCommentsOrPolls({ hasWorkplaceWatch: undefined })).toBe(false);
  });
});
