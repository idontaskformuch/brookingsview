// Real rows (CLAUDE.md #15): the two towns' own config, read 28 Dec 2026 from the pages in evidence/small-sports-all-2026-12-28.
import { describe, expect, it } from 'vitest';
import { MORENO_VALLEY_WEEKLY_SPORTS } from '../config/weekly-sports/moreno_valley_ca';
import { GLASGOW_WEEKLY_SPORTS } from '../config/weekly-sports/gb/glasgow';
import { inOrder, sessionTime, weeklySportsHtml } from './weekly-sports';

const text = (html: string) => html.replace(/<style>[\s\S]*?<\/style>/g, '').replace(/<[^>]+>/g, '\n').replace(/\n+/g, '\n');
const [moreno] = MORENO_VALLEY_WEEKLY_SPORTS, [glasgow] = GLASGOW_WEEKLY_SPORTS;

describe('weekly sports', () => {
  it('times: one AM/PM when both ends share it; 24-hour in Glasgow', () => {
    expect(sessionTime({ start: '17:00', end: '21:00' }, false)).toBe('5–9 PM');
    expect(sessionTime({ start: '11:00', end: '14:00' }, false)).toBe('11 AM–2 PM');
    expect(sessionTime({ start: '10:00', end: '14:30' }, true)).toBe('10:00–14:30');
  });
  it('Moreno Valley: badminton on Friday only, membership and fees where the city gives them', () => {
    const by = (id: string) => moreno.groups.find((g) => g.id === id)!;
    expect(by('badminton').sessions.map((s) => s.weekday)).toEqual([5]);
    expect(inOrder(by('pickleball').sessions).map((s) => s.weekday)).toEqual([1, 2, 4, 0]);
    expect(by('volleyball').needs!.join()).toContain('membership');
    expect(by('badminton').needs!.join()).toContain('membership');
    const t = text(weeklySportsHtml(moreno));
    expect(t).not.toContain('Saturday');
    expect(by('pickleball').fees).toBeUndefined();
    for (const id of ['volleyball', 'badminton']) expect(by(id).fees).toMatch(/\$2, or \$4\.75.*\$2\.50, or \$6\.50/);
  });
  it('Glasgow: the nine sessions, each with a place, and the prices the page gives', () => {
    const all = glasgow.groups.flatMap((g) => g.sessions);
    expect(all).toHaveLength(9);
    expect(all.every((s) => s.place)).toBe(true);
    expect(all.flatMap((s) => s.price?.match(/£[\d.]+/)?.[0] ?? [])).toEqual(['£3.50', '£3', '£5', '£2.50', '£2.50', '£2.50']);
  });
  it('both pages wait for the owner', () => {
    expect([moreno.indexApproved, glasgow.indexApproved]).toEqual([false, false]);
  });
});
