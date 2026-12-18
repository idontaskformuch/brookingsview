import { readFileSync } from 'node:fs';
import { thresholdsForTown } from './thresholds.mjs';
import { describe, expect, it } from 'vitest';
import { ALL_CONFIGS } from './site-config';
import { sourceBlurbFor } from './about-sources';

// Broomfield AdSense audit (.claude/specs/broomfield-adsense-audit.md), owner decisions 2026-11-04.
const broomfield = ALL_CONFIGS.find((c) => c.townId === 'broomfield_co')!;
const read = (rel: string) => readFileSync(new URL(rel, import.meta.url), 'utf8');

describe('Broomfield audit fixes', () => {
  it('sourceBlurb names no school district (both sources are dead ends, school_alerts enabled:false)', () => {
    expect(sourceBlurbFor('broomfield_co', broomfield.siteName)).not.toMatch(/Adams 12|Boulder Valley|school/i);
  });
  it('the AI content track is retired and its sections are off', () => {
    expect(broomfield.contentTrackRetired).toBe(true);
    for (const s of ['reviews', 'recipes', 'editorials', 'columns']) expect(broomfield.disabledSections).toContain(s);
  });
  it('only the current week page stays indexable (the 25-own-words facility rule is every town\'s: thin-facility-mirror.test.ts)', () => {
    // Broomfield's own override (1) equalled the global default since owner 4 dec and was removed in A5c; the resolved value is still 1.
    expect(thresholdsForTown('broomfield_co').thisWeek.recentWeeksIndexed).toBe(1);
  });
  it('every story read-back in db.ts that can return the content track filters on RETIRED_TYPES', () => {
    const db = read('./db.ts');
    // getAllStories drives /s/ route generation: without the filter the 34 AI pages would still be built.
    const fn = db.slice(db.indexOf('export async function getAllStories'), db.indexOf('export async function getAllStories') + 700);
    expect(fn).toContain('RETIRED_TYPES');
  });
  it('contact page does not claim a library for Broomfield', () => {
    // A5d: the coverage line is config (SiteConfig.content.contactCoverage), and the page prints it.
    expect(broomfield.content?.contactCoverage).toBe('the city and county');
    expect(read('../pages/contact.astro')).toContain('siteConfig.content?.contactCoverage');
  });
  it('the AI content track is retired in every town (owner 2026-11-05): no AI /s/ pages, so nothing may canonicalize to them', () => {
    for (const c of ALL_CONFIGS) expect(c.contentTrackRetired, c.townId).toBe(true);
  });
});

describe('contact form gate on a pre-launch site (Chicago C2, owner 17 Dec)', () => {
  it('the form waits for /api/contact-status on gb and noindexSite towns; launched US towns keep it visible', () => {
    expect(read('../pages/contact.astro')).toContain("const formGated = siteConfig.country === 'gb' || siteConfig.noindexSite === true;");
  });
});

describe('form-only contact on Chicago (owner 17 Dec: no hello@, null MX stays)', () => {
  it('chicago_il has no removalEmail and /contact renders no mailto for a null address', () => {
    expect(ALL_CONFIGS.find((c) => c.townId === 'chicago_il')?.removalEmail).toBeNull();
    const page = read('../pages/contact.astro');
    expect(page).toContain('siteConfig.removalEmail === null');
    expect(page).toContain("siteConfig.removalEmail === null ? '#contact-form'");
  });
});

describe('form-only contact on Glasgow (owner 18 Dec, like Chicago)', () => {
  it('glasgow has no removalEmail and the gb privacy page renders no mailto for a null address', () => {
    expect(ALL_CONFIGS.find((c) => c.townId === 'glasgow')?.removalEmail).toBeNull();
    const privacy = read('../components/legal/gb/PrivacyBody.astro');
    // Both controller-contact spots fall back to the form; before the fix each was a bare mailto:${removalEmail} (mailto:null).
    expect(privacy.match(/siteConfig\.removalEmail === null\s*\? <>[Uu]se the <a href="\/contact\/">contact form<\/a><\/>/g)?.length).toBe(2);
    expect(privacy).not.toMatch(/^\s*(For anything on this page, contact|You can also ask for it in a portable format\. Email)\s*$/m);
  });
});
