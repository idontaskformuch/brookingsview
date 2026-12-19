/** QA build.events-page-weight + build.area-events-horizon (owner 19 Dec 2026, fifth message). Real rows only (rule 15):
 *  tests/fixtures/chicago_portal_events/portal_events_2026-12-19.json (ids named per test). Days are Chicago calendar days, from
 *  the record's starts_at; offsets count from the build day 19 Dec 2026. */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { groupsByWeek, weekLabel } from './events-page';
import { areaEventCandidates, AREA_BLOCK_MAX, AREA_EVENTS_HORIZON_DAYS } from './areas';
import { EVENT_DAY_WINDOW } from './constants';

const FIX = JSON.parse(readFileSync(fileURLToPath(new URL(
  '../../../tests/fixtures/chicago_portal_events/portal_events_2026-12-19.json', import.meta.url)), 'utf8'));
type Rec = { id: number; title: string; starts_at: string; venue: string | null };
const rec = (id: number): Rec => FIX.records.find((r: Rec) => r.id === id);
const dayKey = (r: Rec) => new Date(r.starts_at).toLocaleDateString('en-CA', { timeZone: 'America/Chicago' });
const offset = (r: Rec) => Math.round((Date.parse(`${dayKey(r)}T00:00:00Z`) - Date.parse('2026-12-19T00:00:00Z')) / 86_400_000);
const row = (id: number) => ({ id, title: rec(id).title, dayKey: dayKey(rec(id)), offset: offset(rec(id)) });
const group = (id: number) => ({ key: dayKey(rec(id)), label: dayKey(rec(id)), rows: [rec(id).title] });

describe('the real rows behind the tests', () => {
  it('have the days the tests name', () => {
    expect(row(339139)).toMatchObject({ dayKey: '2026-12-26', offset: 7 }); // Make a Thank You Card, Daley Richard J.-Bridgeport
    expect(row(338391)).toMatchObject({ dayKey: '2026-12-28', offset: 9 }); // Painting at Eugene Field
    expect(row(338411)).toMatchObject({ dayKey: '2026-12-31', offset: 12 }); // New Year's Eve At Noon Party at Lincoln
    expect(row(339744)).toMatchObject({ dayKey: '2027-01-25', offset: 37 }); // Weird Book Club at Map Room (19:00 Chicago, 01:00Z next day)
  });
});

describe('/events/week/<iso-week>/: the later days by ISO week', () => {
  const weeks = groupsByWeek([group(339744), group(338411), group(339139), group(338391)]);
  it('one page per ISO week, in date order; 2026 has a week 53 (Dec 28 - Jan 3)', () => {
    expect(weeks.map((w) => [w.slug, w.first, w.last, w.rows])).toEqual([
      ['2026-w52', '2026-12-26', '2026-12-26', 1],
      ['2026-w53', '2026-12-28', '2026-12-31', 2],
      ['2027-w04', '2027-01-25', '2027-01-25', 1],
    ]);
  });
  it('counts a day\'s nearby rows with its own', () => {
    expect(groupsByWeek([{ ...group(338391), nearby: [rec(338411).title] }])[0].rows).toBe(2);
  });
  it('labels the days a page covers', () => {
    expect(weekLabel('2026-12-26', '2026-12-26')).toBe('Dec 26');
    expect(weekLabel('2026-12-28', '2026-12-31')).toBe('Dec 28–31');
    expect(weekLabel('2026-12-28', '2027-01-03')).toBe('Dec 28–Jan 3');
    expect(weekLabel('2026-12-28', '2027-01-03', 'gb')).toBe('28 Dec–3 Jan');
    expect(weekLabel('2026-12-28', '2026-12-31', 'gb')).toBe('28–31 Dec');
  });
});

describe('area hubs: the next listings within 30 days, not only the /events/ days', () => {
  const windowRows = [row(338347)]; // Cookies, Cocoa, and Crafts, today
  const later = [row(339139), row(338391), row(339744)];
  it('takes a row after the /events/ days (Bridgeport, Sat 26 Dec), and nothing past 30 days', () => {
    expect(EVENT_DAY_WINDOW).toBe(7);
    expect(row(339139).offset).toBeGreaterThanOrEqual(EVENT_DAY_WINDOW); // the pre-fix hub (window days only) never saw it
    expect(areaEventCandidates(windowRows, later).map((r) => r.id)).toEqual([338347, 339139, 338391]);
    expect(AREA_EVENTS_HORIZON_DAYS).toBe(30);
    expect(AREA_BLOCK_MAX).toBe(7);
  });
});
