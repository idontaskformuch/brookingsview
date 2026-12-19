/** Chicago City Clerk eLMS rows on /city-hall/ and the hubs (C3, owner 19 Dec 2026): link-only, the clerk's own meeting page.
 *  Rows: the two real rows of tests/fixtures/chicago_elms_meetings_2026-12-19.json as scrapers/parsers/chicago_elms_v1.py stores them. */
import { describe, expect, it } from 'vitest';
import { buildMeetings, sourceOf, type MeetingRow } from './meetings-view';
import { upcomingRow } from './meeting-rows';
import { MEETINGS_TOWNS } from '../config/meetings';

const cfg = MEETINGS_TOWNS.chicago_il;
const row = (id: number, raw: Record<string, unknown>, date: string): MeetingRow => ({
  id, body: String(raw.body), meeting_date: date, agenda_url: null, minutes_url: null, raw_data: raw, created_at: '2026-12-19T12:00:00Z',
  authority_id: null, story_slug: null,
} as unknown as MeetingRow);
const council29 = row(1, {
  meetingId: '9C1F24CE-7DF9-F111-A2CE-001DD800DBB0', bodyId: 'BAA9B630-573B-EC11-B6E5-001DD804D4DD', body: 'City Council',
  status: 'Scheduled & Published', location: 'City Council Chamber, 2nd Floor, City Hall, 121 North LaSalle Street - Chicago, IL 60602',
  date: '2026-12-29T16:00:00+00:00', meeting_url: 'https://chicityclerkelms.chicago.gov/Meeting/?meetingId=9C1F24CE-7DF9-F111-A2CE-001DD800DBB0',
}, '2026-12-29T16:00:00Z');
const cancelled9 = row(2, {
  meetingId: '93D04C47-98C8-F111-AAAE-001DD803847B', bodyId: 'BAA9B630-573B-EC11-B6E5-001DD804D4DD', body: 'City Council', status: 'Cancelled',
  date: '2026-12-09T16:00:00+00:00', meeting_url: 'https://chicityclerkelms.chicago.gov/Meeting/?meetingId=93D04C47-98C8-F111-AAAE-001DD803847B',
}, '2026-12-09T16:00:00Z');

describe('eLMS meetings', () => {
  const [m9, m29] = buildMeetings([cancelled9, council29], 'America/Chicago', true, undefined, cfg);
  it('is recognised as its own source', () => expect(sourceOf(council29)).toBe('elms'));
  it('shows the time, the place and the clerk page; no agenda', () => {
    expect(m29.time).toBe('10:00 AM');
    expect(m29.location).toContain('121 North LaSalle Street');
    expect(m29.agendaUrl).toBeNull();
    expect(m29.items).toEqual([]);
    expect(m29.meetingPage).toEqual({ href: 'https://chicityclerkelms.chicago.gov/Meeting/?meetingId=9C1F24CE-7DF9-F111-A2CE-001DD800DBB0',
      label: "Meeting page on the City Clerk's site" });
    expect(m29.unknownOrgan).toBe(false);
  });
  it('a cancelled meeting says so', () => expect(m9.cancelled).toBe(true));
  it('the compact row carries the clerk link as a chip', () => {
    const r = upcomingRow(m29, 'us', cfg.portal, (s) => `/s/${s}/`);
    expect(r.chips).toEqual([{ label: "Meeting page on the City Clerk's site", href: m29.meetingPage!.href, external: true }]);
  });
  it('other towns get no meeting-page link', () => {
    const [b] = buildMeetings([council29], 'America/Chicago', true, undefined, MEETINGS_TOWNS.broomfield_co);
    expect(b.meetingPage).toBeNull();
  });
});
