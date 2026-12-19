/** lib/transit-alerts.ts (Chicago C3, owner 19 Dec 2026). Rows: real CTA alerts of the 19 Dec dry run (scrapers/parsers/cta_alerts_v1.py),
 *  as db.getTransitAlertsListedAt returns them: 93306 (#22/#24 stop change since 2022, no end), 118935 (Argyle elevator, Red Line),
 *  and the #7 Harrison reroute of 20 Dec 9 AM-4 PM. */
import { describe, expect, it } from 'vitest';
import { transitHeadline, transitReadState, transitSections, whenLine, TRANSIT_STALE_HOURS, type TransitAlertRow } from './transit-alerts';
import { isSectionBuilt } from './sections';

const TZ = 'America/Chicago';
const NOW = Date.parse('2026-12-19T12:00:00Z');
const stop: TransitAlertRow = {
  external_incident_id: 'cta:93306', title: 'Temporary Bus Stop Change',
  description: 'The SB #22 and #24 bus stop mid-block on Clark between Madison and Monroe will be temporarily discontinued. Use Clark/Randolph or Clark/Adams for SB buses.',
  road: '#22 Clark; #24 Wentworth', starts_at: '2022-07-11T14:00:00Z', ends_at: null, last_seen_at: '2026-12-19T11:17:32Z',
  raw_data: { url: 'http://www.transitchicago.com/travel_information/alert_detail.aspx?AlertId=93306', impact: 'Bus Stop Relocation', tbd: true, major: false,
    services: [{ kind: 'bus', id: '22', name: 'Clark', url: null }, { kind: 'bus', id: '24', name: 'Wentworth', url: null }] },
};
const elevator: TransitAlertRow = {
  external_incident_id: 'cta:118935', title: 'Elevator at Argyle Temporarily Out-of-Service',
  description: 'The elevator at Argyle (Red Line) is temporarily out-of-service.', road: 'Argyle; Red Line',
  starts_at: '2026-12-07T10:55:00Z', ends_at: null, last_seen_at: '2026-12-19T11:17:32Z',
  raw_data: { url: 'http://www.transitchicago.com/travel_information/alert_detail.aspx?AlertId=118935', impact: 'Elevator Status', tbd: true, major: false,
    services: [{ kind: 'station', id: '41200', name: 'Argyle', url: null }, { kind: 'rail', id: 'Red', name: 'Red Line', url: null }] },
};
// cta:119070, the #7 Harrison reroute of 20 Dec (one of 19 daily rows in the dry run), 9:00 AM-4:00 PM local
const harrison: TransitAlertRow = {
  external_incident_id: 'cta:119070', title: 'Temporary Reroute',
  description: 'EB #7 buses operate via Harrison, Loomis, Jackson and Racine, then Harrison.', road: '#7 Harrison',
  starts_at: '2026-12-20T15:00:00Z', ends_at: '2026-12-20T22:00:00Z', last_seen_at: '2026-12-19T11:17:32Z',
  raw_data: { url: null, impact: 'Planned Reroute', tbd: false, major: false, services: [{ kind: 'bus', id: '7', name: 'Harrison', url: null }] },
};

describe('transitSections', () => {
  const sections = transitSections([stop, elevator, harrison], NOW, TZ);
  it('splits in effect / starting soon, trains before buses', () => {
    expect(sections.map((s) => s.key)).toEqual(['now', 'soon']);
    expect(sections[0].train.map((a) => a.id)).toEqual(['cta:118935']);
    expect(sections[0].bus.map((a) => a.id)).toEqual(['cta:93306']);
    expect(sections[1].bus.map((a) => a.id)).toEqual(['cta:119070']);
  });
  it('labels bus routes with their number', () => {
    expect(sections[0].bus[0].services).toEqual(['#22 Clark', '#24 Wentworth']);
    expect(sections[0].train[0].services).toEqual(['Argyle', 'Red Line']);
  });
  it('dates in plain words', () => {
    expect(sections[0].bus[0].when).toBe('Since Jul 11, 2022, 9:00 AM, no end date given');
    expect(sections[1].bus[0].when).toBe('Dec 20, 9:00 AM – Dec 20, 4:00 PM');
  });
  it('headline counts only what is in effect', () => {
    expect(transitHeadline(sections)).toBe('2 alerts in effect: 1 for trains, 1 for buses.');
  });
  it('an alert starting after 7 days is left to the operator page', () => {
    const later = { ...harrison, external_incident_id: 'cta:later', starts_at: '2027-01-05T15:00:00Z', ends_at: '2027-01-05T22:00:00Z' };
    expect(transitSections([later], NOW, TZ)).toEqual([]);
  });
});

describe('groupRepeats', () => {
  it('the daily #7 Harrison alerts (real ids 119069-119071, only id and day changed per row) are one listing', () => {
    const day = (id: string, d: number): TransitAlertRow => ({ ...harrison, external_incident_id: id,
      starts_at: `2026-12-${d}T15:00:00Z`, ends_at: `2026-12-${d}T22:00:00Z` });
    const s = transitSections([day('cta:119069', 19), day('cta:119070', 20), day('cta:119071', 21)], NOW, TZ);
    // NOW is 6:00 AM local on 19 Dec: the first day has not started yet
    expect(s.map((x) => x.key)).toEqual(['soon']);
    expect(s[0].bus).toHaveLength(1);
    expect(s[0].bus[0].when).toBe('Dec 19 – Dec 21, 9:00 AM – 4:00 PM each day (3 days)');
    expect(s[0].bus[0].days).toBe(3);
  });
});

describe('transitReadState', () => {
  it('fresh within the window, stale after it, none without a read', () => {
    expect(transitReadState({ started_at: '2026-12-19T11:17:00Z', finished_at: '2026-12-19T11:18:00Z' }, NOW).kind).toBe('fresh');
    const old = NOW - (TRANSIT_STALE_HOURS + 1) * 3_600_000;
    expect(transitReadState({ started_at: new Date(old).toISOString(), finished_at: new Date(old).toISOString() }, NOW).kind).toBe('stale');
    expect(transitReadState(null, NOW).kind).toBe('none');
  });
});

describe('whenLine', () => {
  it('a bare-date end shows no clock', () => {
    // #125 reroute: ends 2027-11-26 (bare date -> 23:59:59 local)
    expect(whenLine(Date.parse('2025-10-06T14:00:00Z'), Date.parse('2027-11-27T05:59:59Z'), NOW, TZ)).toBe('Since Oct 6, 2025, 9:00 AM, until Nov 26, 2027');
  });
});

describe('traffic section gate', () => {
  it('builds /traffic/ for a transit-alerts town without a road source', () => {
    const t = { operator: 'CTA', url: 'u', credit: 'c', notAffiliated: 'n', sourceKey: 'transit_alerts' };
    expect(isSectionBuilt('traffic', { townId: 'chicago_il', transitAlerts: t } as any)).toBe(true);
    expect(isSectionBuilt('traffic', { townId: 'x' } as any)).toBe(false);
  });
});
