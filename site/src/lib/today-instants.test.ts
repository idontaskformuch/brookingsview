/** Owner 2026-12-16 (found in the T4-GL api vs db comparison): the header ticker's entries ("N events today", lib/today-instants.ts) took
 *  "now" from the real clock, not BUILD_NOW like the query cache and every other build-time reader, so two builds of the same data with the
 *  same BUILD_NOW differed (Glasgow api/api, 15 min apart: 217 files). Real rows: fixtures/events-brookings-2026-11-20.json (read-only
 *  SELECT 2026-11-20 16:09 UTC; now = 10:09 AM Central). The system clock is faked to 2027-06-01, months after every row: fails before the
 *  fix (the real clock saw every event as over: no entries). */
import { afterEach, describe, expect, it, vi } from 'vitest';
import fixture from './fixtures/events-brookings-2026-11-20.json';
import type { Story, SdsuEvent } from './db';
import { buildTownEntries, countableEntries } from './events-town-view';
import { TODAY_SOON_MS } from './constants';

const stories = fixture.stories.map((s) => ({ ...s, body: '' })) as unknown as Story[];
const arts = fixture.arts as unknown as SdsuEvent[];
vi.mock('./db', async (orig) => ({
  ...(await orig<typeof import('./db')>()),
  getUpcomingStories: async () => stories,
  getUpcomingArtsEvents: async () => arts,
  getFacilities: async () => [],
}));

describe('getTodayEntries reads "now" from BUILD_NOW (owner 2026-12-16)', () => {
  afterEach(() => { vi.unstubAllEnvs(); vi.useRealTimers(); vi.resetModules(); });

  it('BUILD_NOW = the fixture instant, real clock months later: the entries of BUILD_NOW, not of the real clock', async () => {
    vi.stubEnv('BUILD_NOW', fixture.now);
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2027-06-01T12:00:00Z') });
    const { getTodayEntries } = await import('./today-instants');
    const got = await getTodayEntries();
    const now = new Date(fixture.now);
    const want = countableEntries(buildTownEntries(stories, arts, [], now))
      .filter((e) => e.occ.some((o) => Date.parse(o.start) - now.getTime() < TODAY_SOON_MS));
    expect(want.length).toBeGreaterThan(0);
    expect(got).toEqual(want);
  });
});
