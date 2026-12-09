import { afterEach, describe, expect, it, vi } from 'vitest';

/** help-resources Phase 3 (owner 2026-12-09): the related module on /events/free/ and the holiday pages links /help/ only where the page is
 *  built (help.enabled AND HELP_MIN_ENTRIES visible entries: the gate help.astro redirects on), so it never leads to the redirect stub.
 *  Rows verbatim from the live DB, read 2026-12-09 (read-only): moreno_valley_ca places 309-315 (official, verified 2026-11-27) and 320
 *  (rccd-foundation-moreno-valley-college, queued); broomfield_co 328-330 (operator, verified 2026-12-08). */
const db = vi.hoisted(() => ({ entries: [] as Record<string, unknown>[] }));
vi.mock('@neondatabase/serverless', () => ({
  neon: () => Object.assign(async (strings: TemplateStringsArray) => (strings.join('?').includes('UNION ALL') ? db.entries : []), { query: async () => [] }),
}));
afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs(); });

const row = (id: number, slug: string, name: string, extra: Record<string, unknown> = {}) => ({
  key: `place:${slug}`, place_id: id, slug, name, category: 'food_pantry', role: null, services: null, source_kind: 'official',
  verification_status: 'verified', verified_date: '2026-11-27', valid_from: null, valid_to: null, ...extra,
});
const MV = [
  row(309, 'al-rahma-food-bank', 'Al Rahma Food Bank'),
  row(310, 'building-up-lives-foundation-emergency-food-pantry-booth', 'Building Up Lives Foundation – Emergency Food Pantry Booth'),
  row(311, 'joseph-project-koinonia-evangelistic-center', 'Joseph Project – Koinonia Evangelistic Center'),
  row(312, 'movementchurch-online-choice-market', 'MovementChurch.online – Choice Market'),
  row(313, 'oasis-food-alliance-pantry', 'Oasis Food Alliance Pantry'),
  row(314, 'salvation-army-moreno-valley', 'Salvation Army – Moreno Valley'),
  row(315, 'breakthrough-cdc', 'Breakthrough CDC'),
];
const RCCD_QUEUED = row(320, 'rccd-foundation-moreno-valley-college', 'RCCD Foundation – Moreno Valley College', { verification_status: 'queued' });
const BROOMFIELD = [
  row(328, 'broomfield-fish', 'Broomfield FISH', { source_kind: 'operator', verified_date: '2026-12-08' }),
  row(329, 'north-denver-cares', 'North Denver Cares', { source_kind: 'operator', verified_date: '2026-12-08' }),
  row(330, 'cross-of-christ-community-meals', 'Cross of Christ Community Meals', { category: 'meal_program', source_kind: 'operator', verified_date: '2026-12-08' }),
];

async function related(town: string, entries: Record<string, unknown>[], pageType: 'free_things' | 'holiday') {
  db.entries = entries;
  vi.useFakeTimers({ now: new Date('2026-12-09T18:00:00Z'), toFake: ['Date'] });
  vi.resetModules();
  vi.stubEnv('SITE_CITY', town);
  const { getRelatedContent } = await import('./db');
  return (await getRelatedContent(pageType)).map((i) => i.href);
}

describe('related module: /help/ from /events/free/ and the holiday pages', () => {
  it('links /help/ where the page is built (Moreno Valley: flag on, 7 visible)', async () => {
    expect(await related('moreno_valley_ca', MV, 'free_things')).toEqual(['/help/']);
    expect(await related('moreno_valley_ca', MV, 'holiday')).toEqual(['/help/']);
  });
  it('no link under min_entries: 5 visible + 1 queued (changed: MV rows 311-312 left out, 320 added)', async () => {
    expect(await related('moreno_valley_ca', [...MV.slice(0, 2), ...MV.slice(4), RCCD_QUEUED], 'free_things')).toEqual([]);
  });
  it('no link where the flag is off (Broomfield: help.enabled false)', async () => {
    expect(await related('broomfield_co', BROOMFIELD, 'holiday')).toEqual([]);
  });
  it('no link once every entry is past HELP_MAX_AGE_DAYS (changed: verified_date 2026-10-20 on all MV rows)', async () => {
    expect(await related('moreno_valley_ca', MV.map((r) => ({ ...r, verified_date: '2026-10-20' })), 'holiday')).toEqual([]);
  });
});
