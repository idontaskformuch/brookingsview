import { describe, expect, it } from 'vitest';
import { buildWeekendSections, weekendDayHidden, weekendPrinted, weekendFriday, weekendGroupOf } from './evening-weekend';
import { buildEveningEntries, groupLabel, type EveningEntry } from './evening-items';
import { normalizeTicketmasterRaw, type RawTicketmasterEvent } from './ticketmaster';
import cardsFixture from './fixtures/tm-cards-daytime-2026-12-25.json';

const TZ = 'Europe/London';
const day = (iso: string) => Math.round(Date.parse(`${iso}T00:00:00Z`) / 86_400_000);
function entry(id: string, start: string, over: Partial<EveningEntry> = {}): EveningEntry {
  return { id, title: id, start, end: null, group: 'Live music', labels: [], venue: 'V', href: null, source: 'own', distanceMiles: null, driveMinutes: null, checked: '2026-11-02', ...over };
}

describe('weekendFriday', () => {
  it('is the coming Friday Monday to Thursday and the running weekend from Friday on', () => {
    expect(weekendFriday(new Date('2026-11-02T10:00:00Z'), TZ)).toBe(day('2026-11-06')); // Monday
    expect(weekendFriday(new Date('2026-11-05T10:00:00Z'), TZ)).toBe(day('2026-11-06')); // Thursday
    expect(weekendFriday(new Date('2026-11-06T10:00:00Z'), TZ)).toBe(day('2026-11-06')); // Friday
    expect(weekendFriday(new Date('2026-11-07T10:00:00Z'), TZ)).toBe(day('2026-11-06')); // Saturday
    expect(weekendFriday(new Date('2026-11-08T22:00:00Z'), TZ)).toBe(day('2026-11-06')); // Sunday
  });
});

describe('weekendGroupOf', () => {
  it('derives the spec groups from the entry group, Free from the label', () => {
    const at = '2026-11-07T19:00:00Z';
    expect(weekendGroupOf(entry('a', at, { group: 'Clubs & late' }), TZ)).toBe('Nights out & live music');
    expect(weekendGroupOf(entry('a', at, { group: 'Sport' }), TZ)).toBe('Sport');
    expect(weekendGroupOf(entry('a', at, { group: 'Festivals & fairs' }), TZ)).toBe('Markets & food');
    expect(weekendGroupOf(entry('a', at, { group: 'Family' }), TZ)).toBe('Family');
    expect(weekendGroupOf(entry('a', at, { group: null, labels: ['Free'] }), TZ)).toBe('Free');
    expect(weekendGroupOf(entry('a', at, { group: null }), TZ)).toBe('Also on');
  });
});

describe('buildWeekendSections', () => {
  const NOW = new Date('2026-11-04T12:00:00Z');
  it('Friday from 17:00, Saturday and Sunday all day; other days left out; rows capped per group with a remainder count', () => {
    const entries = [
      entry('thu', '2026-11-05T19:00:00Z'), entry('fri-lunch', '2026-11-06T12:00:00Z'), entry('fri-eve', '2026-11-06T19:00:00Z'),
      entry('sat-morning', '2026-11-07T10:00:00Z', { group: 'Family' }), entry('sun', '2026-11-08T15:00:00Z'), entry('mon', '2026-11-09T19:00:00Z'),
      ...Array.from({ length: 12 }, (_, i) => entry(`sat-${i}`, `2026-11-07T${String(17 + (i % 6)).padStart(2, '0')}:00:00Z`, { group: 'Comedy & shows' })),
    ];
    const [fri, sat, sun] = buildWeekendSections(entries, NOW, TZ, 5);
    expect([fri.kind, sat.kind, sun.kind]).toEqual(['friday', 'saturday', 'sunday']);
    expect(fri.count).toBe(1);
    expect(sat.count).toBe(13);
    expect(sun.count).toBe(1);
    const nights = sat.groups.find((g) => g.name === 'Nights out & live music')!;
    expect(nights.entries).toHaveLength(5);
    const shownComedy = nights.entries.length + nights.more + sat.highlights.filter((h) => h.group === 'Comedy & shows').length;
    expect(shownComedy).toBe(12);
  });
  it('hides a day that is over', () => {
    const now = new Date('2026-11-08T09:00:00Z');
    expect(weekendDayHidden(day('2026-11-07'), now, TZ)).toBe(true);
    expect(weekendDayHidden(day('2026-11-08'), now, TZ)).toBe(false);
  });
});

describe('Glasgow, the weekend of 27 Dec 2026 (owner 25 Dec 2026)', () => {
  const entries = buildEveningEntries({
    feed: [], register: [], ticketmaster: normalizeTicketmasterRaw(cardsFixture.towns.glasgow as unknown as RawTicketmasterEvent[]), now: new Date('2026-12-25T17:00:00Z'),
    timezone: TZ, checked: '2026-12-25', cityName: 'Glasgow', townId: 'glasgow', ticketmasterMaxMiles: 15,
  });
  const at = (e: EveningEntry) => `${e.start.slice(5, 16)} ${e.title.split(' ')[0]}`;
  it('theatre by day has its own group, never "Nights out & live music"', () => {
    const groups = Object.fromEntries([...new Set(entries.map((e) => weekendGroupOf(e, TZ)))].map((g) => [g, entries.filter((e) => weekendGroupOf(e, TZ) === g).map(at)]));
    expect(groups).toEqual({
      'Daytime theatre': ['12-27T12:00 Scrooge', '12-27T12:00 Òran', '12-27T14:00 Òran', '12-27T16:30 Scrooge', '12-28T12:00 Òran', '12-28T14:00 Òran'],
      'Nights out & live music': ['12-28T18:00 Scrooge'],
    });
    expect([groupLabel('Daytime theatre', 'gb'), groupLabel('Daytime theatre', 'us')]).toEqual(['Daytime theatre', 'Daytime theater']);
  });
  it('the Event list: no row the page leaves out (another town), no day that is over', () => {
    // EDGE (distanceMiles changed to 13 on the 14:00 panto)
    const far = entries.map((e) => (at(e) === '12-27T14:00 Òran' ? { ...e, distanceMiles: 13 } : e));
    const printed = (now: string) => { const d = new Date(now); return weekendPrinted(buildWeekendSections(far, d, TZ, undefined, 10), d, TZ).map(at).sort(); };
    expect(printed('2026-12-25T17:00:00Z')).toEqual(['12-27T12:00 Scrooge', '12-27T12:00 Òran', '12-27T16:30 Scrooge']);
    expect(printed('2026-12-28T09:00:00Z')).toEqual([]);
  });
});
