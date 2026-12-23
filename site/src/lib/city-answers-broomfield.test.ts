import { META_DESCRIPTION_MAX } from './constants';
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import CityAnswers from '../components/answers/CityAnswers.astro';
import { answerPagesFor } from '../config/city-answers';
import { answerMeta } from './city-answers';
import { visibleText } from './visible-text.mjs';

// Broomfield B1-B5 (owner 2026-11-19). Facts are checked against the pages read on 2026-11-19 (.claude/evidence/city-answers-2026-11/).
// Through answerPagesFor, as every reader gets them: `{season}` filled (lib/season-label.ts, owner 13 Dec 2026).
const page = (slug: string) => answerPagesFor('broomfield_co', true).find((p) => p.slug === slug)!;
const render = async (slug: string, today: string) => visibleText(await (await AstroContainer.create()).renderToString(CityAnswers, { props: { page: page(slug), today } })).text;
const evidence = (f: string) => {
  try { return readFileSync(new URL(`../../../.claude/evidence/city-answers-2026-11/${f}`, import.meta.url), 'utf8').replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' '); }
  catch { return null; } // the notes repo is not in every checkout (CI)
};
// The 2026-12-04 re-read (owner 4 dec 2026, ctr point 6).
const evidence4 = (f: string) => {
  try { return readFileSync(new URL(`../../../.claude/evidence/ctr-2026-12-04/${f}`, import.meta.url), 'utf8').replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' '); }
  catch { return null; }
};

describe('Broomfield answer pages', () => {
  it('B1 (Christmas trees) is published since the 2026-12-04 re-read gave dates and sites (owner 4 dec 2026: indexable before 20 Dec)', () => {
    expect(answerPagesFor('broomfield_co').map((p) => p.slug)).toEqual(['trash-recycling', 'leaf-branch-drop-off', 'snow-plowing', 'pay-water-bill', 'christmas-tree-recycling']);
    const p = page('christmas-tree-recycling');
    expect(p.draft).toBeUndefined();
    expect(p.answers.some((a) => a.unconfirmed)).toBe(false);
    expect(p.answers.every((a) => a.checked === '2026-12-23')).toBe(true);
    expect(answerMeta(p, { siteName: 'Broomfield View', town: 'Broomfield', today: '2026-12-04' })).toEqual({
      title: 'Broomfield Christmas Tree Recycling 2026–27: Drop-Off Sites',
      description: 'Recycle a real Christmas tree in Broomfield Dec 18 to Jan 14, 2027 at eight city drop-off sites, from Bronco Park to the Tree Branch Recycling Facility.',
    });
  });
  it('B1: the dates and all eight sites are the city page\'s own words (read 2026-12-04)', async () => {
    const t = await render('christmas-tree-recycling', '2026-12-04');
    const sites = ['Bronco Park', 'Broadlands Park West', 'Lac Amora Park', 'Community Park Ball Fields', 'Broomfield Recycle Center', 'Meridian Park',
      'Anthem Community Park Parking Lot', 'Tree Branch Recycling Facility'];
    for (const s of [...sites, 'between Dec. 18 and Jan. 14, 2027', 'Westlake Drive and Grove Circle. The tree drop-off is north of the backstop.']) expect(t).toContain(s);
    const src = evidence4('broomfield-org-4401-holiday-tree-recycling.html');
    if (!src) return;
    for (const s of [...sites, 'between Dec. 18 and Jan. 14, 2027', 'Westlake Drive and Grove Circle. The tree drop-off is north of the backstop.',
      '2990 W. 124th Avenue. Tree drop-off is located east of the guard shack by the mulch pile.']) expect(src).toContain(s);
  });
  it('B5: every way to pay, as the city\'s How to pay my Utility bill page writes it (read 2026-12-04)', async () => {
    const t = await render('pay-water-bill', '2026-12-04');
    for (const s of ['1-855-442-6900', '303-438-6319', 'Checks and money orders only', '1 DesCombes Dr, Broomfield, CO 80020', 'Community Assistance Center']) expect(t).toContain(s);
    const src = evidence4('broomfield-org-1873-how-to-pay-utility-bill.html');
    if (!src) return;
    for (const s of ['1-855-442-6900', '303-438-6319', 'Checks/Money Orders only', '1 DesCombes Dr', 'Community Assistance Center', 'no additional fees']) expect(src).toContain(s);
  });
  it('B2 names no pickup day and no holiday shift (the source has neither)', async () => {
    const t = await render('trash-recycling', '2026-11-19');
    expect(t).toContain('Waste Connections of Colorado');
    expect(t).not.toMatch(/\b(Monday|Tuesday|Wednesday|Thursday|Friday)\b|holiday/i);
  });
  it('B3: a closed day disappears once it has passed; with none left the page says so', async () => {
    const nov19 = await render('leaf-branch-drop-off', '2026-11-19');
    expect(nov19).toContain('Saturday, November 28, 2026');
    const nov29 = await render('leaf-branch-drop-off', '2026-11-29');
    expect(nov29).not.toContain('November 28');
    expect(nov29).toContain('Wednesday, December 23, 2026');
    const jan3 = await render('leaf-branch-drop-off', '2027-01-03');
    expect(jan3).toContain('No closed days are listed for the coming weeks.');
    expect(jan3).not.toMatch(/December 2[36]|January 2, 2027/);
  });
  it('B3: the page\'s <title>, meta, fact rows and closed days all come from its `facility` (owner order 2026-11-26 (11))', async () => {
    const m = answerMeta(page('leaf-branch-drop-off'), { siteName: 'Broomfield View', town: 'Broomfield', today: '2026-11-26' });
    expect(m.title).toBe('Broomfield Leaf & Branch Drop-Off: Hours & Rules (2026)');
    // What it takes in the meta (owner 4 dec 2026, ctr point 6), from the page's own "Yes" list.
    expect(m.description).toBe('Free for Broomfield residents at 2990 W 124th Ave. Open Wed 1–5 PM & Sat 8 AM–5 PM. Next closed: Sat Nov 28. Takes branches, leaves, grass and pumpkins.');
    const t = await render('leaf-branch-drop-off', '2026-11-26');
    // The rows as the page had them before the fields: hours, address and the closed days appear once, as written.
    for (const s of ['Tree Branch Recycling Facility, 2990 W 124th Avenue', 'Wednesdays 1 to 5 p.m. and Saturdays 8 a.m. to 5 p.m., year-round, with some exceptions for holidays.',
      'Broomfield residents only, no contractors or non-residents. Proof of residency is required at the gate.', 'Free. Free mulch is available year-round for residents: bring a shovel.',
      'Saturday, November 28, 2026', 'Wednesday, December 23, 2026']) expect(t).toContain(s);
    // Every hour and every date in the meta is on the page: a change in the fields changes both.
    expect(t).toContain('Wednesdays 1 to 5 p.m.');
    expect(t).toContain('Saturdays 8 a.m. to 5 p.m.');
  });
  it('the other pages have a hand-written title (town first, no site suffix; owner order 2026-11-26 (12))', () => {
    const p = page('pay-water-bill');
    // The ways to pay in title and meta (owner 4 dec 2026, ctr point 6).
    expect(answerMeta(p, { siteName: 'Broomfield View', town: 'Broomfield', today: '2026-12-04' })).toEqual({
      title: 'Pay Your Broomfield Water Bill: Online, Phone or In Person',
      description: 'Pay the Broomfield water and sewer bill online with no fee, by phone at 1-855-442-6900, by mail, at the drop box or in person. Questions: 303-438-6319.',
    });
    expect(p.description!.length).toBeLessThanOrEqual(META_DESCRIPTION_MAX);
    expect(p.title!.length).toBeLessThanOrEqual(60);
    expect(page('trash-recycling').title).toBe('Broomfield Trash & Recycling Guide'); // no "pickup days": the source has no common pickup day
    expect(page('snow-plowing').title).toBe('Broomfield Snow Plowing: Street Priority & Timing');
  });
  it('the facts are the source pages\' own (B3 hours and closures, B4 thresholds, B5 no fee)', () => {
    const branch = evidence('broomfield-org-2995-tree-branch-recycling.html');
    const snow = evidence('broomfield-org-1350-snow-and-ice-priority-routes.html');
    const pay = evidence('www-broomfield-org-2348-pay-online.html');
    if (!branch || !snow || !pay) return;
    for (const s of ['Wednesdays, 1-5 p.m.', 'Saturdays, 8 a.m. - 5 p.m.', 'Nov. 28 Dec. 23 Dec. 26 Jan. 2, 2027', '2990 W 124th Avenue', '303-464-5651']) expect(branch).toContain(s);
    for (const s of ['4+ inches = one lane plowed', '12+ inches = two lanes plowed', 'US 287, 120th Avenue']) expect(snow).toContain(s);
    expect(pay).toContain('Water/sewer bill payment is available online with no additional fees.');
  });
});

describe('the Worker never sends a built answer page home (live 2026-12-08: /trash-recycling/ in the Broomfield sitemap answered 302 -> /)', () => {
  it('no answer page of any town has a static-gate redirect', async () => {
    const { resolveStaticGateRedirect } = await import('../../server/_shared');
    for (const town of ['brookings_sd', 'moreno_valley_ca', 'broomfield_co', 'glasgow']) {
      for (const p of answerPagesFor(town)) expect(resolveStaticGateRedirect(`/${p.slug}/`, town), `${town} /${p.slug}/`).toBeNull();
    }
  });
});
