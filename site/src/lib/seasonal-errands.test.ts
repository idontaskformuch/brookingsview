/** Seasonal errand pages (Broomfield search-data Phase 2, owner 13 Dec 2026). Real data: config/city-answers/broomfield_co.ts
 *  christmas-tree-recycling, dates from broomfield.org/4401 ("between Dec. 18 and Jan. 14, 2027", read 4 and 11 Dec 2026). */
import { describe, expect, it } from 'vitest';
import { answerPagesFor } from '../config/city-answers';
import { FRONT_PAGE_BY_TOWN } from '../config/front-page';
import { holidayEffectRules } from '../config/public-holidays/effects';
import { buildUsChristmasPage } from '../config/holiday-pages/christmas-us';
import { nextUpFor, onOrAfter, seasonLabel, seasonalErrandsFor, seasonalFrontPage, seasonalOnDay } from './seasonal-errands';
import { selectFrontPage, type FrontPageInput } from './front-page';
import { frontPageHolidays } from './front-page-holidays';
import { dateLong } from './front-page-decks';

const TREES = '/christmas-tree-recycling/';
const page = () => answerPagesFor('broomfield_co').find((p) => p.slug === 'christmas-tree-recycling')!;

describe('title and H1: the season of the verified dates', () => {
  it('Dec 18, 2026 - Jan 14, 2027 is "2026–27", filled in title and H1', () => {
    expect(seasonLabel({ start: '2026-12-18', end: '2027-01-14' })).toBe('2026–27');
    expect(seasonLabel({ start: '2027-06-01', end: '2027-06-30' })).toBe('2027');
    expect(page().title).toBe('Broomfield Christmas Tree Recycling 2026–27: Drop-Off Sites');
    expect(page().h1).toBe('Broomfield Christmas tree recycling 2026–27: drop-off sites');
  });
  it('no page in any town keeps a "{season}" placeholder', () => {
    for (const town of ['broomfield_co', 'brookings_sd', 'moreno_valley_ca']) {
      for (const p of answerPagesFor(town)) expect(`${p.title ?? ''} ${p.h1} ${p.description ?? ''}`, p.slug).not.toContain('{season}');
    }
  });
});

describe('the Tree Branch facility row (owner 23 Dec 2026)', () => {
  it('has the hours and closed days of broomfield.org/2995, read 23 Dec 2026', () => {
    const facts = page().answers.find((a) => a.id === 'where')!.blocks.find((b) => b.kind === 'facts')!;
    const row = (facts as { rows: { label: string; value: string }[] }).rows.find((r) => r.label === 'Tree Branch Recycling Facility')!;
    expect(row.value).toMatch(/Open Wednesdays 1 to 5 p\.m\. and Saturdays 8 a\.m\. to 5 p\.m\. Closed Dec 23, Dec 26, Jan 2\.$/);
  });
});

describe('links in', () => {
  it('/christmas/ (Broomfield) lists our page in its links; the city page stays the row source', () => {
    const xmas = buildUsChristmasPage('broomfield_co', [])!;
    expect(xmas.related[0]).toEqual({ label: 'Christmas tree recycling: drop-off sites', href: TREES });
    expect(xmas.facts.some((f) => f.label === 'Holiday tree recycling' && f.source.url.includes('/4401/'))).toBe(true);
  });
  it('/holidays/: Christmas Day and New Year\'s Day link to it, a holiday outside the program does not', () => {
    const rule = holidayEffectRules('broomfield_co').find((r) => r.href === TREES)!;
    const day = (iso: string) => Date.parse(`${iso}T00:00:00Z`);
    expect(rule.matches(day('2026-12-25'))).toBe(true);
    expect(rule.matches(day('2027-01-01'))).toBe(true);
    expect(rule.matches(day('2027-01-18'))).toBe(false); // MLK Day
    expect(seasonalOnDay('broomfield_co', '2026-12-17')).toEqual([]);
  });
  it('/leaf-branch-drop-off/ "next up": from 30 days before Dec 18 through Jan 14 only', () => {
    expect(nextUpFor('broomfield_co', 'leaf-branch-drop-off', '2026-11-17')).toEqual([]);
    expect(nextUpFor('broomfield_co', 'leaf-branch-drop-off', '2026-11-18').map((n) => n.href)).toEqual([TREES]);
    expect(nextUpFor('broomfield_co', 'leaf-branch-drop-off', '2027-01-14').map((n) => n.href)).toEqual([TREES]);
    expect(nextUpFor('broomfield_co', 'leaf-branch-drop-off', '2027-01-15')).toEqual([]);
    expect(nextUpFor('broomfield_co', 'christmas-tree-recycling', '2026-12-20')).toEqual([]);
  });
  it('other towns have no seasonal pages (nothing added there)', () => {
    expect(seasonalErrandsFor('brookings_sd')).toEqual([]);
    expect(seasonalErrandsFor('moreno_valley_ca')).toEqual([]);
  });
});

describe('front page: secondary Dec 18 - Jan 1 (owner 23 Dec 2026), lead Jan 2 - Jan 14, gone Jan 15', () => {
  const seasonal = seasonalFrontPage('broomfield_co', (iso) => dateLong(Date.parse(`${iso}T00:00:00Z`) / 86_400_000, 'en-US'));
  const fp = (noonLocal: string) => {
    const now = new Date(`${noonLocal}T19:00:00Z`); // 12:00 in Denver (MST)
    const i: FrontPageInput = {
      cityName: 'Broomfield', timezone: 'America/Denver', locale: 'en-US', config: FRONT_PAGE_BY_TOWN.broomfield_co,
      alerts: [], holidays: frontPageHolidays('broomfield_co', now.getUTCFullYear()), evening: [], games: [], meetings: [], seasonal,
    };
    const r = selectFrontPage(i, now);
    return { lead: r.lead.url === TREES, secondary: r.secondaries.some((s) => s.url === TREES), deck: [r.lead, ...r.secondaries].find((x) => x.url === TREES)?.deck[0] };
  };
  it('dates resolve inside the program', () => {
    expect(seasonal[0]).toMatchObject({ secondaryFrom: '2026-12-18', leadFrom: '2027-01-02', until: '2027-01-14', url: TREES });
    expect(onOrAfter('2026-12-18', '01-02')).toBe('2027-01-02');
  });
  it('Dec 17: not on the front page', () => expect(fp('2026-12-17')).toMatchObject({ lead: false, secondary: false }));
  it('Dec 23, Dec 26 and Jan 1: a secondary, never the lead', () => {
    expect(fp('2026-12-23')).toMatchObject({ lead: false, secondary: true });
    expect(fp('2026-12-26')).toMatchObject({ lead: false, secondary: true });
    expect(fp('2027-01-01')).toMatchObject({ lead: false, secondary: true });
  });
  it('Jan 2 and Jan 14: the lead, with the last day in the deck', () => {
    expect(fp('2027-01-02')).toMatchObject({ lead: true, deck: 'Eight city drop-off sites take live holiday trees until January 14.' });
    expect(fp('2027-01-14')).toMatchObject({ lead: true });
  });
  it('Jan 15: gone', () => expect(fp('2027-01-15')).toMatchObject({ lead: false, secondary: false }));
});
