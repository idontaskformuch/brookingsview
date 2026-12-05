import { describe, expect, it } from 'vitest';
import { aroundGigRows, gigRows, gigsBuilt, GIGS_TOWNS, GIGS_AROUND_MILES, GIGS_MIN, GIGS_MIN_IN_TOWN, GIGS_DAYS } from './gigs';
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

describe('aroundGigRows (owner 4 dec p4: Around = outside the near radius, within 15 mi)', () => {
  it('Live music beyond the near radius up to 15 mi, same window; in-town, farther and distance-less rows are not Around', () => {
    // Changed field on each: distanceMiles (8 = Around, 15 = the edge, 15.1 and 30 = beyond).
    const at8 = { ...HIGHSTOOL, id: 'tm:at8', distanceMiles: 8 };
    const at15 = { ...PROCLAIMERS, id: 'tm:at15', distanceMiles: 15 };
    const past15 = { ...PROCLAIMERS, id: 'tm:past15', distanceMiles: 15.1 };
    const at30 = { ...HIGHSTOOL, id: 'tm:at30', distanceMiles: 30 };
    // Changed field: distanceMiles 8 on a Comedy row (not Live music).
    const comedy8 = { ...FRIDAY_SHOW, distanceMiles: 8 };
    const rows = [HIGHSTOOL, at8, at15, past15, at30, comedy8];
    expect(aroundGigRows(rows, NOW, 5).map((r) => r.id)).toEqual(['tm:at8', 'tm:at15']);
    // HIGHSTOOL has no distance: in town, never Around.
    expect(gigRows(rows, NOW, 5).map((r) => r.id)).toEqual(['tm:1AUZko9GkemsdmC']);
    expect(GIGS_AROUND_MILES).toBe(15);
  });
});

describe('gigsBuilt (owner 4 dec p4: at least 10 in town + Around AND at least 5 in town, 14 days)', () => {
  // Glasgow's and Broomfield's evening layer as in site-config.ts (mode, maxMiles, includeTicketmasterSports).
  const glasgow = { townId: 'glasgow', eveningLayer: { mode: 'threshold' as const, maxMiles: 15, includeTicketmasterSports: true } };
  it('the thresholds are 10 total and 5 in town, the window 14 days', () => {
    expect(GIGS_MIN).toBe(10);
    expect(GIGS_MIN_IN_TOWN).toBe(5);
    expect(GIGS_DAYS).toBe(14);
  });
  it('built at 10 in town, or 5 in town + 5 Around; not at 9 total, nor under 5 in town whatever Around adds', () => {
    expect(gigsBuilt(glasgow, 10, 0)).toBe(true);
    expect(gigsBuilt(glasgow, 5, 5)).toBe(true);
    expect(gigsBuilt(glasgow, 9, 0)).toBe(false);
    expect(gigsBuilt(glasgow, 5, 4)).toBe(false);
    expect(gigsBuilt(glasgow, 4, 6)).toBe(false);
    expect(gigsBuilt(glasgow, 4, 100)).toBe(false);
  });
  it("the 4 dec recount stays unbuilt: Moreno Valley 0 + 8 Around, Brookings 7 + 0 (state.md 22:06)", () => {
    expect(gigsBuilt({ ...glasgow }, 0, 8)).toBe(false);
    expect(gigsBuilt({ ...glasgow }, 7, 0)).toBe(false);
  });
  it('Broomfield on (owner 5 dec p3): the 4 dec build count 5 in town + 80 Around passes', () => {
    expect(GIGS_TOWNS.has('broomfield_co')).toBe(true);
    expect(gigsBuilt({ townId: 'broomfield_co', eveningLayer: { mode: 'threshold', maxMiles: 20, includeTicketmasterSports: true } }, 5, 80)).toBe(true);
  });
  it('never for a town outside GIGS_TOWNS or without an evening layer, whatever the count', () => {
    expect(gigsBuilt({ townId: 'brookings_sd', eveningLayer: { mode: 'threshold', maxMiles: 20, includeTicketmasterSports: true } }, 50, 50)).toBe(false);
    expect(gigsBuilt({ townId: 'moreno_valley_ca', eveningLayer: { mode: 'threshold', maxMiles: 20, includeTicketmasterSports: true } }, 50, 50)).toBe(false);
    expect(gigsBuilt({ townId: 'glasgow', eveningLayer: undefined }, 50, 50)).toBe(false);
  });
});
