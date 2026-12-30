// Real rows (CLAUDE.md #15): the two towns' own config, read 28 Dec 2026 from the pages in evidence/small-sports-all-2026-12-28.
import { describe, expect, it } from 'vitest';
import { MORENO_VALLEY_WEEKLY_SPORTS } from '../config/weekly-sports/moreno_valley_ca';
import { GLASGOW_WEEKLY_SPORTS } from '../config/weekly-sports/gb/glasgow';
import { inOrder, sessionTime, weeklyOpen, weeklySportsHtml, weeklySportsList } from './weekly-sports';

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
    // each volleyball session with its own age group's price only; badminton is for all ages: both
    const under = 'Under 18: $2.05 residents, $2.65 nonresidents', adults = 'Adults: $5.20 residents, $6.75 nonresidents';
    expect(by('volleyball').fees).toBeUndefined();
    expect(by('volleyball').sessions.map((s) => [s.ages, s.price])).toEqual([['Kids and teens', under], ['Adults', adults], ['Adults', adults]]);
    expect(by('badminton').fees).toBe(`${under}. ${adults}`);
    expect(t).not.toContain('per visit'); // the city does not say it
  });
  it('Glasgow: the six sport sessions, no family play, each with a place, and the prices the page gives', () => {
    const all = glasgow.groups.flatMap((g) => g.sessions);
    expect(all).toHaveLength(6);
    expect(all.every((s) => s.place)).toBe(true);
    expect(all.flatMap((s) => s.price?.match(/£[\d.]+/)?.[0] ?? [])).toEqual(['£3.50', '£3', '£5']);
  });
  it('open since 28 Dec 2026, linked from /sports/; a page without a session left is noindex and out of the list', () => {
    expect([moreno, glasgow].map(weeklyOpen)).toEqual([true, true]);
    expect(text(weeklySportsList([moreno]))).toContain('Open play: pickleball, volleyball, badminton\n8 a week');
    const empty = { ...glasgow, groups: glasgow.groups.map((g) => ({ ...g, sessions: [] })) }; // the real page, its sessions gone
    expect(weeklyOpen(empty)).toBe(false);
    expect(weeklySportsList([empty])).toBe('');
    expect(weeklySportsList([empty, moreno])).not.toContain('/sports/disability/');
    expect(weeklyOpen({ ...glasgow, indexApproved: false })).toBe(false);
  });
});
