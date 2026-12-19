import { describe, expect, it } from 'vitest';
import { ALL_CONFIGS } from './site-config';
import { editorialPolicyFor, editorialPolicyProblems, policyRules } from './editorial-policy';
import { enabledSections } from './nav-sections';
import { aboutSourcesFor } from './about-sources';

// Owner 3 dec (10), B. Before: one hand-written page for every town that named Brookings, Moreno Valley and Broomfield
// on every site (Glasgow too) and said "nothing here tells you when to buy or sell a home" (Home Sales), with no list of
// sections and no build check.
describe('editorial policy from config', () => {
  it('lists exactly the nav sections and the /about sources of each town', () => {
    for (const c of ALL_CONFIGS) {
      const p = editorialPolicyFor(c);
      expect(p.sections).toEqual(enabledSections(c));
      expect(p.sources).toEqual(aboutSourcesFor(c.townId));
      expect(p.sections.length, c.townId).toBeGreaterThan(0);
      if (!c.noindexSite) expect(p.sources.length, c.townId).toBeGreaterThan(0);
    }
  });
  it('an empty source list is a problem on a launched site, not on a pre-launch noindex skeleton (Chicago C2)', () => {
    const chicago = ALL_CONFIGS.find((c) => c.townId === 'chicago_il')!;
    const empty = { ...editorialPolicyFor(chicago), sources: [] };
    expect(editorialPolicyProblems({ ...chicago, noindexSite: true }, empty)).toEqual([]); // Chicago launched 19 Dec 2026
    expect(editorialPolicyProblems({ ...chicago, noindexSite: false }, empty)).toEqual(['chicago_il: no source to list']);
  });
  it('has no problem for any real town (the module throws on load otherwise)', () => {
    for (const c of ALL_CONFIGS) expect(editorialPolicyProblems(c), c.townId).toEqual([]);
  });
  it('names no other town and no home buying in any town', () => {
    for (const c of ALL_CONFIGS) {
      const text = policyRules(c).map((r) => `${r.title} ${r.body}`).join(' ');
      for (const o of ALL_CONFIGS) if (o.townId !== c.townId) expect(text, `${c.townId} names ${o.cityName}`).not.toContain(o.cityName);
      expect(text).not.toMatch(/buy or sell a home/i);
    }
  });
  it('fails on the old text: another town named, a retired topic, a section the town does not build', () => {
    const glasgow = ALL_CONFIGS.find((c) => c.townId === 'glasgow')!;
    const p = editorialPolicyFor(glasgow);
    const bad = { ...p, rules: [...p.rules, { title: 'No predictions, no advice', body: 'Nothing here tells you when to buy or sell a home. A daily check of the pages for Brookings, Moreno Valley and Broomfield. See /jobs/.' }] };
    const problems = editorialPolicyProblems(glasgow, bad).join('\n');
    expect(problems).toContain('another town ("Brookings")');
    expect(problems).toContain('retired section');
    expect(problems).toContain('/jobs/');
  });
});
