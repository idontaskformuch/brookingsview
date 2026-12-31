// Manchester View M2 skeleton (owner 20 Dec 2026; plan .claude/specs/tm-rollout-and-multi-council-plan.md "Owner answers 20 Dec"):
// noindex, every source off, the ten councils as areas with link-only meetings pages, empty launch allowlist, the approved sender.
import { describe, expect, it } from 'vitest';
import { ALL_CONFIGS } from './site-config';
import { TOWN_REGISTRY } from './town-registry.mjs';
import { LAUNCH_ALLOWLIST } from '../config/launch-allowlist.mjs';
import { contactFrom } from '../../server/_shared';
import { areasProblems } from './areas';
import manchesterJson from '../../../configs/greater_manchester.json';

const gm = ALL_CONFIGS.find((c) => c.townId === 'greater_manchester')!;

describe('greater_manchester before launch', () => {
  it('is noindex site-wide, with an empty launch allowlist, not in the network, no ads, no GA4 yet', () => {
    expect(TOWN_REGISTRY.greater_manchester.noindexSite).toBe(true);
    expect(TOWN_REGISTRY.greater_manchester.siteName).toBe('Manchester View');
    expect(TOWN_REGISTRY.greater_manchester.domain).toBe('manchesterview.co.uk');
    expect((LAUNCH_ALLOWLIST as Record<string, string[]>).greater_manchester).toEqual([]);
    expect(gm.listedInNetwork).toBe(false);
    expect(gm.ads?.enabled).toBe(false);
    expect(gm.ga4MeasurementId).toBeUndefined();
    expect(gm.country).toBe('gb');
    expect(gm.nation).toBe('england');
  });

  it('runs the Met Office sources and Ticketmaster from the store (etapp 1, owner 31 Dec 2026)', () => {
    const on = Object.entries(manchesterJson.data_sources).filter(([, v]) => (v as { enabled: boolean }).enabled).map(([k]) => k);
    expect(on).toEqual(['weather', 'weather_alerts']);
    expect(gm.disabledSections).toContain('traffic'); // TfGM unavailable, off for the launch (owner 20 Dec)
    expect(gm.ticketmaster).toMatchObject({ enabled: true, source: 'db', radiusMiles: 18 });
  });

  it('has the ten GM councils as areas, each with a bin finder and an https meetings link (link-only)', () => {
    const list = gm.areas!.list;
    expect(list.map((a) => a.gss)).toEqual(['E08000001', 'E08000002', 'E08000003', 'E08000004', 'E08000005', 'E08000006', 'E08000007',
      'E08000008', 'E08000009', 'E08000010']);
    expect(list.map((a) => a.slug)).toEqual(['bolton', 'bury', 'manchester', 'oldham', 'rochdale', 'salford', 'stockport', 'tameside',
      'trafford', 'wigan']);
    for (const a of list) {
      expect(a.authorityId, a.slug).toBe(`gm_${a.slug}`);
      expect(a.binFinder?.url, a.slug).toMatch(/^https:\/\//);
      expect(a.meetingsUrl, a.slug).toMatch(/^https:\/\/[^/]+\/mgCalendarMonthView\.aspx$/);
      expect(a.meetingsVerifiedOn, a.slug).toBeUndefined();
    }
    expect(gm.inTown?.authorities).toEqual(list.map((a) => a.gss));
    expect(areasProblems(gm.areas!, gm.inTown?.authorities)).toEqual([]);
  });

  it('sends contact mail as "Manchester View contact form <contact@broomfieldview.com>" (owner 20 Dec, answer 2)', () => {
    expect(contactFrom('greater_manchester')).toBe('Manchester View contact form <contact@broomfieldview.com>');
  });
});
