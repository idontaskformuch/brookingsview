import { describe, expect, it } from 'vitest';
import { gigRows, gigsBuilt, GIGS_MIN, GIGS_DAYS } from './gigs';
import type { EveningEntry } from './evening-items';

/** Real rows from Glasgow's /tonight/ build of 2026-12-04 (ids as the page's data-id). The ONE changed field per row is marked. */
const row = (over: Partial<EveningEntry>): EveningEntry => ({
  id: '', title: '', start: '', end: null, group: 'Live music', labels: [], venue: null, href: null, source: 'ticketmaster', distanceMiles: null,
  driveMinutes: null, checked: '2026-12-04', ...over,
});
const NOW = new Date('2026-12-04T17:00:00Z');
const PROCLAIMERS = row({ id: 'tm:G5dzZbMNVGywm', title: 'The Proclaimers', start: '2026-12-04T19:00:00.000Z', venue: 'O2 Academy Glasgow' });
const HIGHSTOOL = row({ id: 'tm:1AUZko9GkemsdmC', title: 'The Highstool Prophets', start: '2026-12-04T19:00:00.000Z', venue: 'Barrowland Ballroom' });
const FRIDAY_SHOW = row({ id: 'reg:The Stand Comedy Club|The Friday Show|2026-12-04', title: 'The Friday Show', start: '2026-12-04T20:00:00.000Z', venue: 'The Stand Comedy Club', group: 'Comedy & shows', source: 'register' });

describe('gigRows', () => {
  it('Live music only, in town, from now to GIGS_DAYS ahead, by start', () => {
    // Changed field: distanceMiles 30 (a regional show beyond the 5-mile near radius).
    const regional = { ...HIGHSTOOL, id: 'tm:far', distanceMiles: 30 };
    // Changed field: start 15 days later (past the window).
    const later = { ...PROCLAIMERS, id: 'tm:later', start: new Date(NOW.getTime() + (GIGS_DAYS + 1) * 86_400_000).toISOString() };
    expect(gigRows([FRIDAY_SHOW, later, regional, HIGHSTOOL, PROCLAIMERS], NOW, 5).map((r) => r.id)).toEqual(['tm:1AUZko9GkemsdmC', 'tm:G5dzZbMNVGywm']);
  });
});

describe('gigsBuilt (owner 4 dec 2026: at least 10 gigs in 14 days, Glasgow first)', () => {
  // Glasgow's and Broomfield's evening layer as in site-config.ts (mode, maxMiles, includeTicketmasterSports).
  const glasgow = { townId: 'glasgow', eveningLayer: { mode: 'threshold' as const, maxMiles: 15, includeTicketmasterSports: true } };
  it('the threshold is 10 and the window 14 days', () => {
    expect(GIGS_MIN).toBe(10);
    expect(GIGS_DAYS).toBe(14);
  });
  it('built from 10 gigs, not at 9', () => {
    expect(gigsBuilt(glasgow, 10)).toBe(true);
    expect(gigsBuilt(glasgow, 9)).toBe(false);
  });
  it('never for a town outside GIGS_TOWNS or without an evening layer, whatever the count', () => {
    expect(gigsBuilt({ townId: 'broomfield_co', eveningLayer: { mode: 'threshold', maxMiles: 20, includeTicketmasterSports: true } }, 50)).toBe(false);
    expect(gigsBuilt({ townId: 'glasgow', eveningLayer: undefined }, 50)).toBe(false);
  });
});
