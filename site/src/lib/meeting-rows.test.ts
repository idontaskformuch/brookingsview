/** Designrunda d (2026-12-03). Every meeting below is a real meetings row read 3 Dec 2026 (id, body, meeting_date, whether agenda_url /
 *  minutes_url are set, raw_data.EventTime); the URLs are stand-ins with the real file type, the only fields not copied. */
import { describe, expect, it } from 'vitest';
import { buildMeetings, type MeetingRow } from './meetings-view';
import { MEETINGS_TOWNS } from '../config/meetings';
import { archiveRow, meetingWeeks, mondayOf, monthDigest, upcomingRow, weekDigest } from './meeting-rows';

const GLASGOW = MEETINGS_TOWNS.glasgow;
const BROOKINGS = MEETINGS_TOWNS.brookings_sd;
const g = (id: number, body: string, at: string): MeetingRow => ({ id, body, meeting_date: at, agenda_url: `https://example.invalid/${id}.pdf`, minutes_url: null, raw_data: null });
// glasgow, week of Mon 7 Dec 2026.
const GLASGOW_WEEK = buildMeetings([
  g(15187, 'Planning Local Review Committee', '2026-12-08T11:30:00Z'),
  g(15185, 'Licensing Board', '2026-12-08T14:00:00Z'),
  g(15192, 'Glasgow City IJB Finance, Audit and Scrutiny Committee', '2026-12-09T09:30:00Z'),
  g(15198, 'Glasgow City Council', '2026-12-10T11:00:00Z'),
  g(15290, 'Planning Applications Committee', '2026-12-15T09:30:00Z'),
], 'Europe/London', true, undefined, GLASGOW);
// brookings_sd: Utility Board, Mon 14 Dec, EventTime "1:00 PM".
const UTILITY: MeetingRow = { id: 15165, body: 'Utility Board', meeting_date: '2026-12-14T00:00:00Z', agenda_url: 'https://example.invalid/15165.pdf', minutes_url: null, raw_data: { EventTime: '1:00 PM' } };

describe('weeks', () => {
  it('mondayOf: the Monday of the week (Sunday belongs to the week before)', () => {
    expect(mondayOf('2026-12-10')).toBe('2026-12-07');
    expect(mondayOf('2026-12-07')).toBe('2026-12-07');
    expect(mondayOf('2026-12-13')).toBe('2026-12-07');
  });
  it('meetingWeeks groups by week and names the week by its Monday, never "this week"', () => {
    const weeks = meetingWeeks(GLASGOW_WEEK, GLASGOW);
    expect(weeks.map((w) => [w.label, w.meetings.length])).toEqual([['Week of Mon 7 Dec', 4], ['Week of Mon 14 Dec', 1]]);
  });
  it('weekDigest: count · council when the week mixes organs · agenda out', () => {
    expect(weekDigest(meetingWeeks(GLASGOW_WEEK, GLASGOW)[0].meetings)).toBe('4 meetings · 1 council · agenda out for 4');
  });
  it('Glasgow counts only the full council as "council", not the committees in its group', () => {
    // Operational Performance and Delivery Scrutiny Committee (15159, 2 Dec 13:30) has tone 'council' in the config.
    const ms = buildMeetings([g(15154, 'Planning Applications Committee', '2026-12-01T09:30:00Z'),
      g(15159, 'Operational Performance and Delivery Scrutiny Committee', '2026-12-02T13:30:00Z')], 'Europe/London', true, undefined, GLASGOW);
    expect(weekDigest(ms, GLASGOW)).toBe('2 meetings · agenda out for 2');
  });
  it('no digest for a week of one meeting', () => {
    expect(meetingWeeks(GLASGOW_WEEK, GLASGOW)[1].digest).toBeNull();
  });
  it('a cancelled meeting is counted as cancelled, not as agenda out', () => {
    const [a, b] = meetingWeeks(GLASGOW_WEEK, GLASGOW)[0].meetings;
    expect(weekDigest([a, { ...b, cancelled: true }], GLASGOW)).toBe('2 meetings · agenda out for 1 · 1 cancelled');
  });
});

describe('upcomingRow', () => {
  it('a British town writes 9:30am, as on the rest of its pages (owner 2 Jan 2027)', () => {
    const at = meetingWeeks(GLASGOW_WEEK, GLASGOW).flatMap((w) => w.meetings).map((m) => upcomingRow(m, 'gb', null, (s) => s).time);
    expect([...new Set(at)].sort()).toEqual(['11:30am', '11am', '2pm', '9:30am']);
  });
  it('Brookings Utility Board: date, weekday · time, agenda chip, anchor for the front page', () => {
    const [m] = buildMeetings([UTILITY], 'America/Chicago', false, undefined, BROOKINGS);
    const r = upcomingRow(m, 'us', null, (s) => `/s/${s}/`);
    expect([r.id, r.day, r.weekday, r.time, r.organ]).toEqual(['meeting-15165', 'Dec 14', 'Mon', '1:00 PM', 'Utility Board']);
    expect(r.chips).toEqual([{ label: 'Agenda (PDF)', href: 'https://example.invalid/15165.pdf', external: true }]);
  });
});

describe('archive', () => {
  // brookings_sd story for Planning & Zoning Commission, Tue 1 Dec 2026 (meeting 15243, agenda, no minutes, no EventTime).
  const PZ = { body: 'Planning & Zoning Commission', meeting_date: '2026-12-01T00:00:00Z', agenda_url: 'https://example.invalid/15243.pdf', minutes_url: null, raw_data: null };
  const story = { slug: 'meeting-15243', title: 'Planning & Zoning Commission', source_type: 'meeting', occurs_at: '2026-12-01T00:00:00Z' };
  it('archiveRow takes organ, date and links from the meeting row the story is about', () => {
    const r = archiveRow(story, '/s/meeting-15243/', PZ, BROOKINGS, 'America/Chicago', false, '2026-12-01');
    expect([r.day, r.weekday, r.time, r.href]).toEqual(['Dec 1', 'Tue', null, '/s/meeting-15243/']);
    expect(r.chips.map((c) => c.label)).toEqual(['Agenda (PDF)']);
  });
  it('a story without a meeting row keeps its own title and day', () => {
    const r = archiveRow(story, '/s/meeting-15243/', null, BROOKINGS, 'America/Chicago', false, '2026-12-01');
    expect([r.organ, r.day, r.chips.length]).toEqual(['Planning & Zoning Commission', 'Dec 1', 0]);
  });
  it('monthDigest counts minutes; none for a month of one', () => {
    const a = archiveRow(story, null, PZ, BROOKINGS, 'America/Chicago', false, '2026-12-01');
    const b = archiveRow(story, null, { ...PZ, minutes_url: 'https://example.invalid/m.pdf' }, BROOKINGS, 'America/Chicago', false, '2026-12-01');
    expect(monthDigest([a, b])).toBe('2 meetings · minutes for 1');
    expect(monthDigest([a])).toBeNull();
  });
});
