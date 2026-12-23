import { describe, expect, it } from 'vitest';
import { holidayPageFor } from '../config/holiday-pages/registry';
import { HOLIDAY_THEMES } from '../config/holiday-themes';
import { closureGrid, seasonClosureGrid } from './holiday-view';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { adventStrip, clock, dateHeading, dayBlocks, dayName, digestLine, featuredOf, earlyFinish, footnoteCells, holidayMatrix, keyDays, MAX_CELL, MIN_STRIP_EVENT_DAYS, seasonRuns, stripRange, weekGroups } from './holiday-festive';
import { localToday, type ConfirmedEvent, type HolidayPageData } from './holiday-page';

// Real data: the towns' own Christmas pages (config/holiday-pages/christmas*.ts), as the build reads them.
const page = (town: string) => holidayPageFor('christmas', town)!.page;
const grid = (p: HolidayPageData) => (p.season ? seasonClosureGrid(p) : closureGrid(p));
const confirmed = (p: HolidayPageData) => p.events.filter((e): e is ConfirmedEvent => e.status === 'confirmed');
const TODAY = '2026-11-26';

describe('the strip and the key days', () => {
  it('runs 20 Dec to 2 Jan; the matrix keys are 24, 25, 26, 31 Dec and 1 Jan', () => {
    expect(stripRange(2026)).toEqual({ first: '2026-12-20', last: '2027-01-02' });
    expect(keyDays(2026)).toEqual(['2026-12-24', '2026-12-25', '2026-12-26', '2026-12-31', '2027-01-01']);
  });

  // Glasgow's config has one-day events on 2 strip days; the build adds its calendar and Ticketmaster rows (Hogmanay, the panto ...).
  // A third day for the tests: the real Toyland row (config, 24 Dec) with one changed field, date 2026-12-27.
  const gp = page('glasgow');
  const toyland = confirmed(gp).find((e) => e.name === 'The McDougalls: Christmas in Toyland')!;
  const evDays = (list: ConfirmedEvent[]) => new Set(list.filter((e) => e.date >= '2026-12-20' && e.date <= '2027-01-02' && (!e.endDate || e.endDate === e.date)).map((e) => e.date)).size;
  const glasgowEvents = [...confirmed(gp), { ...toyland, date: '2026-12-27' }];

  it('Glasgow: 14 tiles; 25 Dec has a closure and no trains (ScotRail), and links to its day', () => {
    const p = gp;
    const g = grid(p);
    const blocks = dayBlocks(p, glasgowEvents, g, TODAY);
    const strip = adventStrip(p, glasgowEvents, g, new Set(blocks.map((b) => b.iso)), TODAY)!;
    expect(strip).toHaveLength(14);
    const xmas = strip.find((d) => d.iso === '2026-12-25')!;
    expect([xmas.closed, xmas.noTransit, xmas.href]).toEqual([true, true, '#dec-25']);
    expect(strip[0].month).toBe('Dec');
    expect(strip.find((d) => d.iso === '2027-01-01')!.month).toBe('Jan');
  });

  it('empty-state rule (owner 2026-11-26 (6)): fewer than 3 days with events -> no strip (Broomfield has none 20 Dec – 2 Jan)', () => {
    const p = page('broomfield_co');
    const g = grid(p);
    expect(adventStrip(p, confirmed(p), g, new Set(), TODAY)).toBeNull();
    // Glasgow's config rows alone: events on 2 strip days -> no strip; with the moved Toyland row, 3 days -> a strip.
    expect(evDays(confirmed(gp))).toBe(MIN_STRIP_EVENT_DAYS - 1);
    expect(adventStrip(gp, confirmed(gp), grid(gp), new Set(), TODAY)).toBeNull();
    expect(evDays(glasgowEvents)).toBe(MIN_STRIP_EVENT_DAYS);
    expect(adventStrip(gp, glasgowEvents, grid(gp), new Set(), TODAY)).toHaveLength(14);
  });

  // QA build.holiday-season (owner 22 Dec 2026): from 21 Dec the strip still began on 20 Dec, and every Glasgow deploy was blocked.
  // Every town with a Christmas page, every day from 20 Dec to 3 Jan, at the first and the last minute of the town's own day.
  // The rows are the town's own; where they reach fewer than 3 strip days (every town here), the Toyland row on 24, 27 and 31 Dec
  // (one changed field, the date) gives the strip something to show.
  const XMAS_TOWNS = [['glasgow', 'Europe/London', 0], ['brookings_sd', 'America/Chicago', 6], ['moreno_valley_ca', 'America/Los_Angeles', 8], ['broomfield_co', 'America/Denver', 7]] as const;
  const seasonDates = Array.from({ length: 15 }, (_, i) => new Date(Date.UTC(2026, 11, 20 + i)).toISOString().slice(0, 10));
  it.each(XMAS_TOWNS)('%s: 20 Dec to 3 Jan, the strip and the day blocks start today and end 2 Jan; on 3 Jan there is neither', (town, tz, utcOffset) => {
    const p = page(town);
    const events = [...confirmed(p), ...['2026-12-24', '2026-12-27', '2026-12-31'].map((date) => ({ ...toyland, date }))];
    for (const [i, date] of seasonDates.entries()) {
      const midnight = Date.parse(`${date}T00:00:00Z`) + utcOffset * 3_600_000;
      for (const now of [midnight, midnight + 86_340_000]) {
        const today = localToday(now, tz);
        expect(today, `${town} ${new Date(now).toISOString()}`).toBe(date);
        const blocks = dayBlocks(p, events, grid(p), today);
        const strip = adventStrip(p, events, grid(p), new Set(blocks.map((b) => b.iso)), today);
        expect(blocks.every((b) => b.iso >= date)).toBe(true);
        if (date === '2027-01-03') { expect(strip).toBeNull(); expect(blocks).toEqual([]); continue; }
        expect(strip!.map((d) => d.iso)).toEqual(seasonDates.slice(i, 14));
        expect(strip![0].month).toBe(date < '2027' ? 'Dec' : 'Jan');
      }
    }
  });
});

describe('the matrix', () => {
  it('Broomfield: the FISH food bank closed 24, 25 Dec and 1 Jan, not a regular open day on Thu 31 Dec and the Saturdays (owner 23 Dec 2026); Tree Branch adds 23, 26 Dec and 2 Jan', () => {
    const p = page('broomfield_co');
    const m = holidayMatrix(p, grid(p))!;
    // Tree Branch Recycling Facility (read 2026-12-05): "Dec. 23, Dec. 26, Jan. 2, 2027" closures -> 23 Dec and 2 Jan become columns.
    expect(m.days.map((d) => d.iso)).toEqual([...keyDays(2026), '2026-12-23', '2027-01-02'].sort());
    const fish = m.rows.find((r) => /FISH/.test(r.name))!;
    expect(fish.cells.map((c) => c.kind)).toEqual(['normal', 'closed', 'closed', 'off', 'off', 'closed', 'off']);
    const tree = m.rows.find((r) => r.name === 'Tree Branch Recycling Facility')!;
    expect(tree.cells.map((c) => c.kind)).toEqual(['closed', 'off', 'off', 'closed', 'off', 'off', 'closed']);
  });

  it('Glasgow: ScotRail says "No trains" on 25 Dec (its own word, marked); a day a place changes outside the keys is a column too', () => {
    const p = page('glasgow');
    const m = holidayMatrix(p, grid(p))!;
    const i = m.days.findIndex((d) => d.iso === '2026-12-25');
    const rail = m.rows.find((r) => r.name === 'ScotRail')!;
    expect(rail.cells[i]).toEqual({ kind: 'closed', text: 'No trains' });
    for (const k of keyDays(2026)) expect(m.days.map((d) => d.iso)).toContain(k);
  });

  it('cells hold at most MAX_CELL characters; ScotRail "Last trains leave earlier than normal" is footnote 1, once for both days', () => {
    const p = page('glasgow');
    const m = holidayMatrix(p, grid(p))!;
    for (const r of m.rows) for (const c of r.cells) expect(c.text.length, `${r.name}: ${c.text}`).toBeLessThanOrEqual(MAX_CELL);
    expect(m.notes).toEqual(['Last trains leave earlier than normal']);
    const rail = m.rows.find((r) => r.name === 'ScotRail')!;
    const at = (iso: string) => rail.cells[m.days.findIndex((d) => d.iso === iso)];
    // "Last trains leave earlier than normal" says the service ends earlier: "Early finish" (owner 2026-11-26 (7)).
    expect(at('2026-12-24')).toEqual({ kind: 'hours', text: 'Early finish', note: 1 });
    expect(at('2026-12-31')).toEqual({ kind: 'hours', text: 'Early finish', note: 1 });
    expect(at('2026-12-25')).toEqual({ kind: 'closed', text: 'No trains' });
  });

  it('footnotes: a long closed text keeps "Closed"; two different texts are 1 and 2 (the real ScotRail cell, text changed in the second)', () => {
    const long = 'Last trains leave earlier than normal';
    const { rows, notes } = footnoteCells([{ name: 'ScotRail', cells: [
      { kind: 'hours', text: long }, { kind: 'closed', text: `${long} (closed)` }, { kind: 'hours', text: long }, { kind: 'normal', text: 'Normal' },
    ] }]);
    expect(notes).toEqual([long, `${long} (closed)`]);
    expect(rows[0].cells.map((c) => [c.text, c.note])).toEqual([['Early finish', 1], ['Closed', 2], ['Early finish', 1], ['Normal', undefined]]);
  });

  it('"Changed" stays the word when the source does not say which way (the ScotRail cell, text changed to have no direction)', () => {
    const { rows } = footnoteCells([{ name: 'ScotRail', cells: [{ kind: 'hours', text: 'Trains run to a different timetable' }] }]);
    expect(rows[0].cells[0]).toEqual({ kind: 'hours', text: 'Changed', note: 1 });
    expect(earlyFinish('Last trains leave earlier than normal')).toBe(true);
    // "earlier" without an end word is not a finish (the ScotRail text with one word changed: "Last" -> "First", "leave" -> "run").
    expect(earlyFinish('First trains run earlier than normal')).toBe(false);
  });

  it('no grid, no matrix', () => {
    expect(holidayMatrix(page('broomfield_co'), null)).toBeNull();
  });
});

describe('day blocks', () => {
  it('digest line: the count, then what is shut, at most three then "+N more closed"', () => {
    expect(digestLine(3, ['St Enoch closed', 'No trains'])).toBe('3 events · St Enoch closed · No trains');
    expect(digestLine(0, ['Broomfield FISH food bank closed'])).toBe('Broomfield FISH food bank closed');
    expect(digestLine(1, ['a', 'b', 'c', 'd', 'e'])).toBe('1 event · a · b · c · +2 more closed');
  });

  it('Broomfield: Christmas Eve, Christmas Day and New Year\'s Day get a block from the closures alone, with their names', () => {
    const p = page('broomfield_co');
    const blocks = dayBlocks(p, confirmed(p), grid(p), TODAY);
    expect(blocks.filter((b) => b.name).map((b) => [b.iso, b.name])).toEqual([
      ['2026-12-24', 'Christmas Eve'], ['2026-12-25', 'Christmas Day'], ['2027-01-01', "New Year's Day"],
    ]);
    expect(blocks.find((b) => b.iso === '2026-12-24')!.digest).toMatch(/^City offices and courts closed · .*more closed$/);
    // Tree Branch Recycling Facility closures (read 2026-12-05) give 23 Dec, 26 Dec and 2 Jan a block of their own.
    expect(blocks.filter((b) => !b.name).map((b) => b.iso)).toEqual(['2026-12-23', '2026-12-26', '2027-01-02']);
    expect(blocks.find((b) => b.iso === '2026-12-26')!.digest).toMatch(/Tree Branch Recycling Facility closed$/);
  });

  it('owner 11 dec: every block is headed by its name or else its date, never by its closures; no US name for 26 Dec', () => {
    // Broomfield /christmas/ on a phone: 23 Dec and 2 Jan showed "Tree Branch Recycling Facility closed" as a sans heading, the named
    // days showed it as the grey line; 26 Dec was "Day after Christmas", our own words, no US holiday.
    const blocks = dayBlocks(page('broomfield_co'), confirmed(page('broomfield_co')), grid(page('broomfield_co')), TODAY);
    const by = (iso: string) => blocks.find((b) => b.iso === iso)!;
    expect(by('2026-12-23').heading).toBe('Wednesday, December 23');
    expect(by('2026-12-26').heading).toBe('Saturday, December 26');
    expect(by('2027-01-02').heading).toBe('Saturday, January 2');
    expect(by('2026-12-25').heading).toBe('Christmas Day');
    for (const b of blocks) expect(b.heading).not.toBe(b.digest);
    expect(dayName(page('glasgow'), '2026-12-26')).toMatch(/^Boxing Day/);
    for (const town of ['brookings_sd', 'moreno_valley_ca', 'broomfield_co']) expect(dayName(page(town), '2026-12-26')).toBeNull();
    expect(dateHeading('2026-12-23', 'en-GB')).toBe('Wednesday 23 December');
  });

  it('the day block renders one heading style: no digest-as-heading variant in FestiveDay.astro', () => {
    const src = readFileSync(fileURLToPath(new URL('../components/holiday/FestiveDay.astro', import.meta.url)), 'utf-8');
    expect(src).not.toContain('fd__h--digest');
    expect(src).toContain('{day.heading}');
  });

  it('Glasgow 25 Dec: the digest names what is shut in the words of the source, short names (owner 2026-11-21 rule, now the digest)', () => {
    const p = page('glasgow');
    const xmas = dayBlocks(p, confirmed(p), grid(p), TODAY).find((b) => b.iso === '2026-12-25')!;
    // Glasgow Life's rows (2026-12-05) come after ScotRail in the data, so "No trains" stays in the first three.
    expect(xmas.digest).toMatch(/St Enoch closed · Glasgow Green closed · No trains · \+2 more closed$/);
  });

  it('Glasgow: the featured event is the one on the fewest days of the season, not the daily panto', () => {
    const p = page('glasgow');
    const all = confirmed(p);
    for (const b of dayBlocks(p, all, grid(p), TODAY)) {
      if (!b.featured) continue;
      const days = (e: ConfirmedEvent) => new Set(all.filter((x) => x.name === e.name && x.venue.name === e.venue.name).map((x) => x.date)).size;
      for (const r of b.rows) expect(days(b.featured)).toBeLessThanOrEqual(days(r));
    }
    expect(featuredOf([], all)).toBeNull();
  });

  it('runs over several days are the season carousel, not a day\'s events; other weeks are grouped by week', () => {
    const p = page('broomfield_co');
    expect(seasonRuns(confirmed(p), TODAY).map((e) => e.name)).toEqual(['Mile High Drone Shows', 'Denver Christkindlmarket']);
    const w = weekGroups(p, confirmed(p), TODAY);
    expect(w[0].heading).toBe('Week of Nov 30');
    expect(w[0].rows.map((r) => r.e.name)).toContain('Holiday Tree Lighting Ceremony');
  });
});

describe('times', () => {
  it('12:00 is "Noon", never 12 PM', () => {
    expect(clock('12:00', 'en-GB')).toBe('Noon');
    expect(clock('12:00', 'en-US')).toBe('Noon');
    expect(clock('19:30', 'en-GB')).toBe('7:30pm');
  });
});

describe('holiday themes (config/holiday-themes.ts)', () => {
  const lum = (hex: string) => {
    const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
    return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
  };
  const ratio = (a: string, b: string) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
  it('text on the date tile is AA in both schemes', () => {
    for (const t of Object.values(HOLIDAY_THEMES)) {
      expect(ratio(t!.light.ink, t!.light.on)).toBeGreaterThanOrEqual(4.5);
      expect(ratio(t!.dark.ink, t!.dark.on)).toBeGreaterThanOrEqual(4.5);
    }
  });
});
