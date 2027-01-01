/** lib/new-year.ts (/new-year/, search-fixes Phase 2, owner 2026-12-10) against the real Christmas data (config/holiday-pages) and the
 *  official holiday lists. */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import {
  closedNamesOnDay, daysBetween, deckDays, fillNewYear, newYearMatrix, newYearSeason, newYearSources, officialLinks, seasonEntry, seasonOf, seasonOver, tableHeading, toCheck,
} from './new-year';
import { newYearHeading, newYearDateLabel } from './new-year-events';
import { holidayPageFor, holidayPagesForTown } from '../config/holiday-pages/registry';
import { offDayCell, closureGrid, seasonClosureGrid } from './holiday-view';
import type { ConfirmedFact } from './holiday-page';
import { holidayMatrix } from './holiday-festive';
import { newYearProfile } from './country-profile';
import { DATASETS, newYearChanges, nextPublicHoliday, publicHolidayRows } from './public-holidays';
import { frontPageHolidays } from './front-page-holidays';
import { postVisible } from './front-page';
import { FRONT_PAGE_BY_TOWN } from '../config/front-page';

const S = seasonOf(2026);
const xmas = (town: string) => holidayPageFor('christmas', town)!;
const matrixFor = (town: string) => {
  const page = xmas(town).page;
  return newYearMatrix(holidayMatrix(page, page.season ? seasonClosureGrid(page) : closureGrid(page)), S.closures);
};

describe('season and words', () => {
  it('title and H1 keep 2026/27 to Jan 31, and the table keeps its place under its own season (owner 1 Jan 2027; before: both rolled on Jan 5)', () => {
    for (const d of ['2027-01-05', '2027-01-31']) expect(fillNewYear(newYearProfile('gb', 'scotland').h1, 'Glasgow', newYearSeason(d))).toBe('Hogmanay & New Year in Glasgow 2026/27');
    expect(fillNewYear(newYearProfile('gb', 'scotland').h1, 'Glasgow', newYearSeason('2027-02-01'))).toBe('Hogmanay & New Year in Glasgow 2027/28');
    expect(tableHeading(S, '2027-01-04', '24 Dec – 4 Jan')).toBe('Open and closed, 24 Dec – 4 Jan');
    expect(tableHeading(S, '2027-01-05', '24 Dec – 4 Jan')).toBe('New Year 2026/27: open and closed, 24 Dec – 4 Jan');
    expect([seasonOver(S, '2027-01-04'), seasonOver(S, '2027-01-05'), seasonOver(seasonOf(2027), '2027-02-01')]).toEqual([false, true, false]);
  });
  it('the season: to Jan 31 the one that started the December before', () => {
    expect(newYearSeason('2026-12-10').year).toBe(2026);
    expect(newYearSeason('2027-01-04').year).toBe(2026);
    expect(newYearSeason('2027-01-31').year).toBe(2026);
    expect(newYearSeason('2027-02-01').year).toBe(2027);
    expect(S).toEqual({
      year: 2026, events: { from: '2026-12-31', to: '2027-01-02' }, closures: { from: '2026-12-24', to: '2027-01-04' },
      lead: { from: '2026-12-26', to: '2027-01-04' },
    });
    expect(daysBetween(S.events.from, S.events.to)).toEqual(['2026-12-31', '2027-01-01', '2027-01-02']);
  });
  it('Glasgow: Hogmanay H1 (spec), US towns: New Year’s Eve', () => {
    expect(fillNewYear(newYearProfile('gb', 'scotland').h1, 'Glasgow', S)).toBe('Hogmanay & New Year in Glasgow 2026/27');
    expect(fillNewYear(newYearProfile('us').h1, 'Broomfield', S)).toBe('New Year’s Eve 2026 & New Year’s Day 2027 in Broomfield');
    for (const city of ['Brookings', 'Moreno Valley', 'Broomfield']) expect(fillNewYear(newYearProfile('us').title, city, S).length).toBeLessThanOrEqual(60);
    expect(fillNewYear(newYearProfile('gb', 'scotland').title, 'Glasgow', S).length).toBeLessThanOrEqual(60);
  });
  it('day headings', () => {
    expect(newYearHeading('2026-12-31', 'Hogmanay')).toBe('Hogmanay');
    expect(newYearHeading('2027-01-01', 'Hogmanay')).toBe('New Year’s Day');
    expect(newYearHeading('2027-01-02', 'Hogmanay')).toBe('Saturday');
    expect(newYearDateLabel('2026-12-31', 'en-GB')).toBe('Thursday 31 December');
    expect(newYearDateLabel('2026-12-31', 'en-US')).toBe('Thursday, December 31');
    // Under a weekday heading the date drops its weekday (the build showed "Saturday Saturday 2 January").
    expect(newYearDateLabel('2027-01-02', 'en-GB', false)).toBe('2 January');
  });
});

describe('closures Dec 24 - Jan 4 are the Christmas page rows, cut to the window', () => {
  it('every town has a Christmas page for this season', () => {
    for (const t of ['glasgow', 'brookings_sd', 'moreno_valley_ca', 'broomfield_co']) expect(seasonEntry(holidayPageFor('christmas', t), S)).not.toBeNull();
    expect(seasonEntry(holidayPageFor('christmas', 'glasgow'), seasonOf(2027))).toBeNull();
  });
  it('the matrix keeps only days inside the window and places that change on one of them', () => {
    for (const t of ['glasgow', 'brookings_sd', 'moreno_valley_ca', 'broomfield_co']) {
      const m = matrixFor(t)!;
      expect(m.days.every((d) => d.iso >= S.closures.from && d.iso <= S.closures.to)).toBe(true);
      expect(m.rows.every((r) => r.cells.some((c) => c.kind !== 'normal'))).toBe(true);
    }
    // Broomfield's Tree Branch Recycling Facility closes Wed Dec 23 (before the window) and Sat Dec 26 (inside it).
    const bf = matrixFor('broomfield_co')!;
    expect(bf.days.some((d) => d.iso === '2026-12-23')).toBe(false);
    expect(bf.rows.some((r) => r.name === 'Tree Branch Recycling Facility')).toBe(true);
  });
  it('closed names per day, from the confirmed rows (Glasgow Life libraries and sport centres on 1 Jan; no ScotRail)', () => {
    const gl = xmas('glasgow').page;
    expect(closedNamesOnDay(gl, '2027-01-01')).toEqual(expect.arrayContaining(['Libraries', 'Sport centres and pools']));
    expect(closedNamesOnDay(gl, '2027-01-01')).not.toContain('ScotRail');
    expect(closedNamesOnDay(xmas('brookings_sd').page, '2026-12-25')).toEqual(['City offices', 'Landfill', 'McCrory Gardens']);
    expect(closedNamesOnDay(xmas('broomfield_co').page, '2026-12-25')).toContain('Broomfield FISH food bank');
  });
  it('unconfirmed rows are listed with the page to check; official timetable links come along', () => {
    expect(toCheck(xmas('glasgow').page).map((f) => f.label)).toEqual(expect.arrayContaining(['Recycling centres', 'Bin collection days']));
    expect(toCheck(xmas('broomfield_co').page).map((f) => f.label)).toEqual(['Trash and recycling pickup (Waste Connections)']);
    expect(officialLinks(xmas('glasgow').page).map((l) => l.label)).toContain('ScotRail');
  });
});

describe('a day a place never opens is not "Normal" (owner 23 Dec 2026)', () => {
  const cell = (town: string, place: string, iso: string) => {
    const m = matrixFor(town)!;
    return m.rows.find((r) => r.name === place)!.cells[m.days.findIndex((d) => d.iso === iso)];
  };
  it('Broomfield: the Tree Branch facility (Wed, Sat) and the FISH food bank (no Thursdays or weekends)', () => {
    for (const iso of ['2026-12-24', '2026-12-25', '2026-12-31', '2027-01-01']) expect(cell('broomfield_co', 'Tree Branch Recycling Facility', iso)).toEqual({ kind: 'off', text: 'Not a regular open day' });
    expect(cell('broomfield_co', 'Tree Branch Recycling Facility', '2027-01-02').kind).toBe('closed');
    expect(cell('broomfield_co', 'Broomfield FISH food bank', '2026-12-31').kind).toBe('off');
    expect(cell('broomfield_co', 'Broomfield Community Center', '2027-01-02').kind).toBe('normal');
  });
  it('Broomfield: the two recreation centers link to /1452 and keep its Jan 1 hours (owner 23 Dec 2026)', () => {
    const rows = matrixFor('broomfield_co')!.rows;
    for (const [name, jan1] of [['Paul Derda Recreation Center', '11–4'], ['Broomfield Community Center', '8–1']]) {
      expect(rows.find((r) => r.name === name)!.href).toBe('https://www.broomfield.org/1452/Recreation-Facilities-Hours');
      expect(cell('broomfield_co', name, '2027-01-01').text).toBe(jan1);
    }
  });
  it('Brookings: McCrory Gardens shows Garden Glow (nightly 5-9 p.m.), closed Dec 24, Dec 25 and Jan 1', () => {
    const texts = ['2026-12-24', '2026-12-25', '2026-12-26', '2026-12-31', '2027-01-01'].map((iso) => cell('brookings_sd', 'McCrory Gardens', iso).text);
    expect(texts).toEqual(['Closed', 'Closed', 'Glow 5–9pm', 'Glow 5–9pm', 'Closed']);
  });
  it('Brookings: offices and landfill on Sat Dec 26, and on Sat Jan 2 should that day get a column; Thu Dec 31 stays Normal', () => {
    for (const p of ['City offices', 'Landfill']) {
      const f = xmas('brookings_sd').page.facts.find((x) => x.label === p) as ConfirmedFact;
      expect(offDayCell(f, '2027-01-02')?.text).toBe('Not a regular open day');
      expect(cell('brookings_sd', p, '2026-12-26').kind).toBe('off');
      expect(cell('brookings_sd', p, '2026-12-31').kind).toBe('normal');
    }
  });
  it('Glasgow: the Winter Wonderland sites are Closed after their last day', () => {
    expect(cell('glasgow', 'Winter Wonderland, St Enoch Square', '2026-12-31')).toEqual({ kind: 'off', text: 'Closed' });
    expect(cell('glasgow', 'Winter Wonderland, Glasgow Green', '2027-01-03').kind).toBe('normal');
    expect(cell('glasgow', 'Winter Wonderland, Glasgow Green', '2027-01-04')).toEqual({ kind: 'off', text: 'Closed' });
  });
});

describe('sources: only what /new-year/ shows', () => {
  it('Glasgow: Glasgow Life and the council pages, no food banks or event pages from /christmas/', () => {
    const names = newYearSources(xmas('glasgow').page, S.closures).map((s) => s.name);
    expect(names).toEqual(expect.arrayContaining(['Glasgow Life: libraries and community venues festive opening hours', 'Glasgow Life: sport festive opening hours']));
    expect(names.some((n) => /Foodbank|Muppet|Snowman|Samaritans/.test(n))).toBe(false);
  });
});

describe('/holidays/ rows Dec 24 - Jan 4 take their closures from /new-year/ (owner 2026-12-10, gap 2)', () => {
  it('Glasgow Christmas Day: the Christmas link holds its count, the New Year link names what is closed', () => {
    const rows = publicHolidayRows(DATASETS['gb-scotland'], [2026, 2027], '2026-12-10', 'glasgow', holidayPagesForTown('glasgow'), { newYearLabel: 'Hogmanay and New Year' });
    const xm = rows.find((r) => r.date === '2026-12-25')!;
    expect(xm.changes.find((c) => c.href === '/christmas/')?.line).toBeNull();
    expect(xm.changes.find((c) => c.href === '/new-year/')).toMatchObject({ label: 'Hogmanay and New Year page' });
    expect(xm.changes.find((c) => c.href === '/new-year/')?.line).toMatch(/^Closed: .*Libraries/);
    // St Andrew's Day is outside the window: no link.
    expect(rows.find((r) => r.date === '2026-11-30')!.changes.some((c) => c.href === '/new-year/')).toBe(false);
  });
  it('Glasgow Jan 1 and Jan 4, 2027: the New Year page only, with what is closed; Dec 28 keeps both links (owner 31 Dec 2026)', () => {
    const rows = publicHolidayRows(DATASETS['gb-scotland'], [2026, 2027], '2026-12-31', 'glasgow', holidayPagesForTown('glasgow'), { newYearLabel: 'Hogmanay and New Year', newYearOnly: true });
    const links = (iso: string) => rows.find((r) => r.date === iso)!.changes.map((c) => c.href);
    expect(links('2027-01-01')).toEqual(['/new-year/']);
    expect(links('2027-01-04')).toEqual(['/new-year/']);
    expect(rows.find((r) => r.date === '2027-01-01')!.changes[0].line).toMatch(/^Closed: /);
    expect(links('2026-12-28')).toEqual(['/christmas/', '/new-year/']);
  });
  it('Martin Luther King Jr. Day, Jan 18, 2027, is next from Jan 2, with what each city has published (owner 31 Dec 2026)', () => {
    const rowsOf = (t: string) => publicHolidayRows(DATASETS['us-federal'], [2027, 2028], '2027-01-03', t, holidayPagesForTown(t), { newYearLabel: 'New Year' });
    for (const t of ['brookings_sd', 'broomfield_co', 'moreno_valley_ca', 'chicago_il']) expect(nextPublicHoliday(rowsOf(t), '2027-01-03')!.date).toBe('2027-01-18');
    const mlk = (t: string) => nextPublicHoliday(rowsOf(t), '2027-01-03')!.changes.map((c) => [c.line, c.label]);
    expect(mlk('brookings_sd')).toEqual([[null, 'Trash pickup moves'], ['City offices are usually closed.', 'City offices']]);
    expect(mlk('moreno_valley_ca')).toEqual([['Trash is picked up on the usual day.', 'Waste holiday schedule']]);
    const mv = (iso: string) => rowsOf('moreno_valley_ca').find((r) => r.date === iso)!.changes.map((c) => c.line);
    expect(mv('2027-05-31')).toEqual(['No trash pickup; the rest of the week is one day later.']);
    expect(mv('2027-07-05')).toEqual(['Trash is picked up on the usual day.']); // July 4 is a Sunday
  });
  it('Brookings Christmas Day already says what is closed on the Christmas link: the New Year link adds no second line', () => {
    const entries = holidayPagesForTown('brookings_sd');
    const others = [{ label: 'Christmas page', href: '/christmas/', line: 'Closed: City offices, Landfill and McCrory Gardens.' }];
    expect(newYearChanges(entries, '2026-12-25', 'New Year', others)).toEqual([{ label: 'New Year page', href: '/new-year/', line: null }]);
    expect(newYearChanges(entries, '2027-01-01', 'New Year', [])[0].line).toBe('Closed: City offices, Landfill and McCrory Gardens.');
  });
  it('a later season without data: the link only', () => {
    expect(newYearChanges(holidayPagesForTown('brookings_sd'), '2027-12-24', 'New Year', [])).toEqual([{ label: 'New Year page', href: '/new-year/', line: null }]);
  });
});

describe('front page: /new-year/ leads from Dec 26 (owner 2026-12-10)', () => {
  const DAY = 86_400_000;
  const dn = (iso: string) => Date.parse(`${iso}T00:00:00Z`) / DAY;
  it('US towns get the post, counting down to New Year’s Eve, then OPM’s New Year’s Day', () => {
    for (const t of ['brookings_sd', 'moreno_valley_ca', 'broomfield_co']) {
      const post = frontPageHolidays(t, 2026).find((p) => p.url === '/new-year/')!;
      const w = FRONT_PAGE_BY_TOWN[t].holiday;
      expect(post.label).toBe('New Year');
      expect(post.deckDays).toEqual([{ label: 'New Year’s Eve', day: dn('2026-12-31') }, { label: 'New Year’s Day', day: dn('2027-01-01') }]);
      expect(postVisible(dn('2026-12-25'), post, w)).toBe(false);
      expect(postVisible(dn('2026-12-26'), post, w)).toBe(true);
      expect(postVisible(dn('2027-01-04'), post, w)).toBe(true);
      expect(postVisible(dn('2027-01-05'), post, w)).toBe(false);
    }
  });
  it('Glasgow’s deck days from GOV.UK: 2nd January’s substitute day 4 Jan 2027', () => {
    const official = DATASETS['gb-scotland'].rows;
    expect(deckDays(S, 'Hogmanay', official)).toEqual([
      { label: 'Hogmanay', date: '2026-12-31' }, { label: 'New Year’s Day', date: '2027-01-01' }, { label: '2nd January', date: '2027-01-04' },
    ]);
  });
});

describe('/christmas/ gets one link to /new-year/, nothing else changes there', () => {
  it('the route passes one seeAlso to both templates', () => {
    const route = readFileSync(new URL('../pages/[holiday].astro', import.meta.url), 'utf8');
    expect(route.match(/href: '\/new-year\/'/g)).toHaveLength(1);
    expect(route.match(/seeAlso=\{seeAlso\}/g)).toHaveLength(2);
  });
  it('the page is never noindex and has no town or country branch', () => {
    const page = readFileSync(new URL('../pages/[newyear].astro', import.meta.url), 'utf8');
    expect(page).not.toMatch(/noindex\s*=/);
    expect(page).not.toMatch(/\b(townId|country)\s*(===|!==)/);
  });
});

describe('/new-year/ links /christmas/ only where the town has one (Chicago C2, 2026-12-17)', () => {
  it('Chicago has no Christmas page, and the page gates its Christmas link on one', async () => {
    const { readFileSync } = await import('node:fs');
    const { holidayPageFor } = await import('../config/holiday-pages/registry');
    expect(holidayPageFor('christmas', 'chicago_il') ?? null).toBeNull();
    const src = readFileSync(new URL('../pages/[newyear].astro', import.meta.url), 'utf8');
    // before the fix: `· <a href="/christmas/">` written for every town (verify_internal_links: /christmas/ missing on the Chicago build)
    expect(src).not.toMatch(/\)\} · <a href="\/christmas\/">/);
    expect(src).toMatch(/\{hasChristmasPage && <> · <a href="\/christmas\/">/);
  });
});
