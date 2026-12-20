import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { countEventsWindow, eventsIndexable, EVENTS_INDEX_MIN } from './events-index-verdict';

// Real row (rule 15): events id 335425, broomfield_co, "Broncos Touchdown Club", 2026-12-20 21:25Z, 4 Noses Brewing Company.
// Only dayKey and the row count matter to the rule; the other days carry copies of that row (the changed field: dayKey).
const row = { title: 'Broncos Touchdown Club', dayKey: '2026-12-20' };
const days = (perDay: number[]) => perDay.map((n, i) => ({ dayKey: `2026-12-${20 + i}`, rows: Array.from({ length: n }, () => row) }));

describe('/events/ indexing: noindex under 5 listings in the next 7 days, every source counted (owner 20 Dec 2026)', () => {
  it('the threshold is 5', () => { expect(EVENTS_INDEX_MIN).toBe(5); });
  it('4 listings = noindex, 5 = indexable', () => {
    expect(eventsIndexable(countEventsWindow(days([1, 0, 1, 0, 1, 0, 1]), []))).toBe(false);
    expect(eventsIndexable(countEventsWindow(days([1, 0, 1, 0, 1, 0, 2]), []))).toBe(true);
  });
  it('Nearby rows count on a window day, not after it', () => {
    const c = countEventsWindow(days([1, 0, 0, 0, 0, 0, 0]), [
      { dayKey: '2026-12-21' }, { dayKey: '2026-12-22' }, { dayKey: '2026-12-25' }, { dayKey: '2026-12-26' }, { dayKey: '2027-01-11' },
    ]);
    expect(c).toEqual({ town: 1, nearby: 4, total: 5 });
    expect(eventsIndexable(c)).toBe(true);
  });
  it('the page and the sitemap read the same verdict; Broomfield is no longer hand-quiet', () => {
    const page = readFileSync(new URL('../pages/events.astro', import.meta.url), 'utf8');
    const cfg = readFileSync(new URL('../../astro.config.mjs', import.meta.url), 'utf8');
    expect(page).toContain('noindex={!indexable}');
    expect(page).toContain('writeEventsVerdict(siteConfig.townId, indexable, windowCount)');
    expect(cfg).toContain("&& !(pathname === '/events/' && !eventsIndexable(activeCity))");
    expect(cfg).not.toMatch(/broomfield_co: \['\/events\/'\]/);
  });
});
