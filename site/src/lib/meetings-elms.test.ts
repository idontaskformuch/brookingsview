/** Chicago City Clerk eLMS rows on /city-hall/ and the hubs (C3, owner 19 Dec 2026): link-only, the clerk's own meeting page.
 *  Rows: the two real rows of tests/fixtures/chicago_elms_meetings_2026-12-19.json as scrapers/parsers/chicago_elms_v1.py stores them. */
import { afterEach, describe, expect, it } from 'vitest';
import { buildMeetings, sourceOf, publicCommentDeadline, type MeetingRow } from './meetings-view';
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

/* Public-comment deadline (owner 19 Dec 2026; without "written" too, ninth message). Every `comment` below is verbatim from a real eLMS row in
 * .claude/evidence/chicago-c0/clerk-elms-meeting.json or chicago-c3-meetings/elms-api-window.json, named by meetingId prefix and meeting day. */
describe('eLMS public-comment deadline', () => {
  const cases: [string, string, string, { ymd: string; time: string; written: boolean } | null][] = [
    ['1B5AA8AE', '2026-12-21', 'Written Public Comment Deadline: December 18, 2026, 11:00 AM', { ymd: '2026-12-18', time: '11:00 AM', written: true }],
    ['73D8F620', '2026-12-21', 'Votes may be taken.  Written public comment deadline is December 18, 2026, 9:00 AM', { ymd: '2026-12-18', time: '9:00 AM', written: true }],
    ['5D0B2052', '2026-12-17', 'Written Public Comments Deadline: December 15, 2026 at 10:00 AM', { ymd: '2026-12-15', time: '10:00 AM', written: true }],
    ['983C0AD7', '2026-12-15', 'Written Public Comment Deadline: December 14th at 10:30 AM', { ymd: '2026-12-14', time: '10:30 AM', written: true }],
    ['5C971227', '2026-11-30', 'Written Public Comment Deadline: November 27 2026, 10:30 AM    Votes may be taken.', { ymd: '2026-11-27', time: '10:30 AM', written: true }],
    ['7F0B31CB', '2026-11-16', 'Written Public Comment Deadline: November 13th, 2026, 10:00 AM', { ymd: '2026-11-13', time: '10:00 AM', written: true }],
    ['BBF5DC84', '2026-11-12', 'R2026-0028755 public hearing on establishment of Business Improvement District (BID) No. 1 - Magnificent Mile \nPublic Written Comment Deadline:  November 11, 2026, 12 PM\nNo vote to be taken', { ymd: '2026-11-11', time: '12:00 PM', written: true }],
    ['251A0456', '2026-10-08', 'Written Comments due October 7, 2026 at 1:00 PM\nComments are to be sent to ectd@cityfochicago.org', { ymd: '2026-10-07', time: '1:00 PM', written: true }],
    ['84EA0F1F', '2026-09-15', 'Written public comment deadline:  September 14. 2026, 12:00 Noon\nFirst revised Notice: room change from 201A to Council Chambers', { ymd: '2026-09-14', time: '12:00 PM', written: true }],
    ['82462D24', '2026-09-17', 'Written Public Comment Deadline: September 16, 2026, 1:00PM', { ymd: '2026-09-16', time: '1:00 PM', written: true }],
    ['3220B252', '2027-01-19', 'Written Public Comment Deadline: January 15, 2027, 8:00 AM', { ymd: '2027-01-15', time: '8:00 AM', written: true }],
    // no "written" in the clerk's phrase: shown as "Public comment deadline"
    ['3A60CFE5', '2026-12-03', 'Public Comment Deadline: December 2, 2026, 12:30 PM   Votes may be taken.', { ymd: '2026-12-02', time: '12:30 PM', written: false }],
    // not a comment deadline, or no date in it: nothing shown
    ['35130D9B', '2026-10-07', 'Votes will NOT be taken.  This Joint Meeting amended to begin at 1:15 PM on the same day with written public comment deadline also extended 15 minutes longer.', null],
    ['5B56424B', '2026-11-13', 'Direct Introduction Deadline Tuesday November 3rd at 5pm', null],
    ['D7BBF3E9', '2026-11-10', "Oversight, Independent Bodies & the Law Department\n- License Appeal Commission\n\n*Public comments will be available at the beginning of each scheduled hearing date prior to Hearings' start.", null],
  ];
  for (const [id, meetingYmd, comment, want] of cases) it(`${id}: ${want ? `${want.ymd} ${want.time}` : 'none'}`, () => expect(publicCommentDeadline(comment, meetingYmd)).toEqual(want));

  // The real row 1B5AA8AE (Committee on Finance, 21 Dec 2026 11:00 CST), verbatim; built on the deadline day, the day after, and with only
  // the status changed to Cancelled.
  const finance21 = row(3, {
    meetingId: '1B5AA8AE-94F8-F111-A2D0-001DD800CF87', bodyId: 'D99FC72B-B0D7-EC11-A7B4-001DD804F0C4', body: 'Committee on Finance',
    status: 'Scheduled & Published', location: 'City Council Chamber, 2nd Floor, City Hall, 121 North LaSalle Street - Chicago, IL 60602',
    comment: 'Written Public Comment Deadline: December 18, 2026, 11:00 AM', date: '2026-12-21T17:00:00+00:00',
  }, '2026-12-21T17:00:00Z');
  afterEach(() => { delete process.env.BUILD_NOW; });
  it('the card and the row show it while the day has not passed', () => {
    process.env.BUILD_NOW = '2026-12-18T12:00:00Z';
    const [m] = buildMeetings([finance21], 'America/Chicago', true, undefined, cfg);
    expect(m.commentDeadline).toBe('Written public comment deadline: Fri, Dec 18, 11:00 AM');
    expect(upcomingRow(m, 'us', cfg.portal, (s) => s).deadline).toBe('Written public comment deadline: Fri, Dec 18, 11:00 AM');
  });
  // The real row 3A60CFE5 (Committee on Pedestrian and Traffic Safety, 3 Dec 2026 12:30 CST), verbatim: the clerk wrote "Public Comment
  // Deadline" without "written".
  const pedestrian3 = row(5, {
    meetingId: '3A60CFE5-9BDF-F111-84EA-001DD80B58E5', bodyId: 'E99FC72B-B0D7-EC11-A7B4-001DD804F0C4', body: 'Committee on Pedestrian and Traffic Safety',
    status: 'Scheduled & Published', location: 'City Council Chamber, 2nd Floor, City Hall, 121 North LaSalle Street - Chicago, IL 60602',
    comment: 'Public Comment Deadline: December 2, 2026, 12:30 PM   Votes may be taken.', date: '2026-12-03T18:30:00+00:00',
  }, '2026-12-03T18:30:00Z');
  it('a deadline without "written" is shown as "Public comment deadline", same hiding rules', () => {
    process.env.BUILD_NOW = '2026-12-01T12:00:00Z';
    const [m] = buildMeetings([pedestrian3], 'America/Chicago', true, undefined, cfg);
    expect(m.commentDeadline).toBe('Public comment deadline: Wed, Dec 2, 12:30 PM');
    expect(upcomingRow(m, 'us', cfg.portal, (s) => s).deadline).toBe('Public comment deadline: Wed, Dec 2, 12:30 PM');
    process.env.BUILD_NOW = '2026-12-03T12:00:00Z';
    expect(buildMeetings([pedestrian3], 'America/Chicago', true, undefined, cfg)[0].commentDeadline).toBeNull();
    process.env.BUILD_NOW = '2026-12-01T12:00:00Z';
    const c = row(6, { ...pedestrian3.raw_data as object, status: 'Cancelled' }, '2026-12-03T18:30:00Z');
    expect(buildMeetings([c], 'America/Chicago', true, undefined, cfg)[0].commentDeadline).toBeNull();
  });
  it('not once the day has passed', () => {
    process.env.BUILD_NOW = '2026-12-19T12:00:00Z';
    expect(buildMeetings([finance21], 'America/Chicago', true, undefined, cfg)[0].commentDeadline).toBeNull();
  });
  it('not on a cancelled meeting', () => {
    process.env.BUILD_NOW = '2026-12-18T12:00:00Z';
    const c = row(4, { ...finance21.raw_data as object, status: 'Cancelled' }, '2026-12-21T17:00:00Z');
    expect(buildMeetings([c], 'America/Chicago', true, undefined, cfg)[0].commentDeadline).toBeNull();
  });
});
