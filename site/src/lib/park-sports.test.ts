/** Chicago's park sports (owner 27 Dec 2026), on real rows of tn7v-6rnw read 27 Dec 2026 (fixtures/park-sports-2026-12-27.json). */
import { describe, expect, it } from 'vitest';
import fixture from './fixtures/park-sports-2026-12-27.json';
import { matchesAge } from './client/park-sports';
import {
  ADAPTIVE_SECTIONS, ADAPTIVE_TITLES, ADAPTIVE_WORDS, PARK_SPORTS, ageOf, baseTitle, parkName, parseSchedule, parkSportsInArea, sectionsOf, titleBeside, toRow, unreadAdaptive,
  type ParkActivity,
} from './park-sports';
import { parkSportHtml } from './park-sports-page';

const rows = fixture.rows.map((r) => ({ ...r, url: r.information_link.url })) as unknown as ParkActivity[];
const byId = (id: string) => rows.find((r) => r.activity_id === id)!;
const NONE = new Map<string, string>();
const TODAY = '2026-12-27';
const sport = (slug: string) => PARK_SPORTS.find((s) => s.slug === slug)!;

describe('a row', () => {
  it('days, hours, dates, canceled dates, age and price from the source (596423 Adaptive Goalball, 595506 Pickleball - Open)', () => {
    expect(toRow(byId('596423'), TODAY, NONE)).toMatchObject({ title: 'Adaptive Goalball (Blind-VI)', park: 'Horner Park', when: 'Thu 5–8 PM; Sun 10 AM–3 PM', period: 'Jan 7 – Mar 18, 2027', off: '', age: 'All ages', fee: '$5', kind: 'class', next: '2027-01-07' });
    expect(toRow(byId('595506'), TODAY, NONE)).toMatchObject({ park: 'Avondale Park', when: 'Mon 9:30 AM–1:30 PM', off: 'Jan 18, Feb 15', kind: 'open', age: 'Adult', fee: '$11', next: '2027-01-04', last: '2027-03-08' });
  });
  it('hours that touch are one span (596462: 11 to noon and 10 to 11)', () => {
    expect(toRow(byId('596462'), TODAY, NONE)!.when).toBe('Wed 10 AM–noon');
  });
  it('a fee of 0 is no price, never "Free" (594162)', () => {
    expect(toRow(byId('594162'), TODAY, NONE)).toMatchObject({ fee: null, park: 'Offsite', address: null, lat: null });
  });
  it('one day (633274 Adaptive Pickleball) says its date', () => {
    expect(toRow(byId('633274'), TODAY, NONE)).toMatchObject({ when: 'Tue, Dec 29, 1–3 PM', period: '', kind: 'event', age: '13 and up' });
  });
  it('over after its last session that is not canceled; the next session skips a canceled day', () => {
    const r = byId('595506'); // Mondays to 8 March, not 15 February
    expect(toRow(r, '2027-02-09', NONE)!.next).toBe('2027-02-22');
    expect(toRow(r, '2027-03-08', NONE)!.last).toBe('2027-03-08');
    expect(toRow(r, '2027-03-09', NONE)).toBeNull();
    const cut = { ...r, date_notes: `${r.date_notes} Monday, Mar 8, 2027` }; // changed: the last Monday canceled too
    expect(toRow(cut, '2027-03-02', NONE)).toBeNull();
  });
  it('a year package is left out (586133); a sentence of another form is shown as it stands', () => {
    expect(toRow(byId('586133'), TODAY, NONE)).toBeNull();
    const odd = rows.find((r) => /weeks of each month/.test(r.date_notes ?? ''))!;
    expect(parseSchedule(odd.date_notes)).toBeNull();
    expect(toRow(odd, TODAY, NONE)!.when).toMatch(/^\w+day from .* weeks of each month/);
  });
  it('park names as people say them', () => {
    expect(['Horner (Henry)  Park', 'White (Jesse) Park', 'Wilson (Frank J.) Park', 'Tom (Ping) Memorial Park', 'Armour (Philip) Square Park', 'Morgan Park Sports Center Park (Park No. 577)', 'McFetridge Sports Center'].map(parkName))
      .toEqual(['Horner Park', 'Jesse White Park', 'Frank J. Wilson Park', 'Ping Tom Memorial Park', 'Armour Square Park', 'Morgan Park Sports Center', 'McFetridge Sports Center']);
  });
  it('ages and the choice they are under; "All ages" rows are for every choice', () => {
    expect([ageOf('Teen').ages, ageOf('18 and up').ages, ageOf('13 and up').ages, ageOf('60 and up').ages]).toEqual([['youth'], ['adult', 'senior'], ['youth', 'adult', 'senior'], ['senior']]);
    expect(ageOf('At least 11 but less than 13')).toEqual({ age: 'Ages 11 to 12', ages: ['youth'] });
    expect([matchesAge('all', 'senior'), matchesAge('adult', 'senior'), matchesAge('adult', null)]).toEqual([true, false, true]);
  });
});

describe('/sports/adaptive/', () => {
  const sections = sectionsOf(sport('adaptive'), rows, TODAY, NONE);
  const at = (id: string) => sections.find((s) => s.id === id)?.rows.map((r) => r.id) ?? [];
  it('each title under its own sport; one with two sports under both', () => {
    expect(at('wheelchair-basketball').sort()).toEqual(['586679', '590197']);
    expect([at('sled-hockey'), at('goalball'), at('pickleball')]).toEqual([['589193'], ['596423'], ['633274']]);
    expect(at('snowshoeing')).toContain('598971');
    expect(at('archery')).toContain('598971');
  });
  it('what is not a sport is not there (629810 Winter Break Extravaganza)', () => {
    expect(sections.flatMap((s) => s.rows.map((r) => r.id))).not.toContain('629810');
  });
  it('every reviewed title is one for people with disabilities and names sections that exist; a new title is reported, not guessed', () => {
    const ids = ADAPTIVE_SECTIONS.map((s) => s.id);
    for (const [t, to] of Object.entries(ADAPTIVE_TITLES)) { expect(t, t).toMatch(ADAPTIVE_WORDS); for (const id of to) expect(ids).toContain(id); }
    expect(unreadAdaptive(rows)).toEqual([]);
    const fresh = { ...byId('596423'), title: 'Adaptive Curling at Horner' }; // changed: the title
    expect(unreadAdaptive([fresh])).toEqual(['Adaptive Curling']);
    expect(sectionsOf(sport('adaptive'), [fresh], TODAY, NONE)).toEqual([]);
  });
});

describe("a sport's page", () => {
  const sections = sectionsOf(sport('pickleball'), rows, TODAY, new Map([['avondale', 'Avondale']]));
  it('open play and classes apart; a holiday game is open play (630448)', () => {
    expect(sections[0]).toMatchObject({ id: 'open', title: 'Open play' });
    expect(sections[0].rows.map((r) => r.id)).toEqual(expect.arrayContaining(['595506', '630448']));
    expect(sections.find((s) => s.id === 'class')!.rows.map((r) => r.id)).toContain('594327');
  });
  it('the title only where it says more than the sport and the section', () => {
    const p = sport('pickleball');
    expect(['Pickleball', 'Pickleball - Open', 'Pickleball - Drills and Skills - Int. 1', 'Holiday Pickleball - Open', 'Pickleball (Deaf & HOH)'].map((t) => titleBeside(t, p)))
      .toEqual(['', '', 'Drills and Skills - Int. 1', 'Holiday Pickleball', 'Pickleball (Deaf & HOH)']);
    expect(baseTitle('Adaptive Archery (Blind-VI) at Horner')).toBe('Adaptive Archery (Blind-VI)');
  });
  it('the HTML: a registration link on every row, the ZIP box, no "Free" and no word about a missing price', () => {
    const html = parkSportHtml(sport('pickleball'), sections, { '60618': [41.95, -87.7] });
    expect(html.match(/>Register<\/a>/g)).toHaveLength(html.match(/<li class="ps"/g)!.length);
    expect(html).toContain('<h1>Pickleball in Chicago parks</h1>');
    expect(html).toContain('data-ps-zip');
    expect(html).not.toMatch(/\bfree\b|\$0/i);
  });
  it("an area's parks per sport", () => {
    expect(parkSportsInArea([{ ...byId('595506'), area: 'avondale' }], 'avondale', TODAY)).toEqual([{ slug: 'pickleball', name: 'Pickleball', parks: ['Avondale Park'] }]);
    expect(parkSportsInArea([{ ...byId('595506'), area: 'avondale' }], 'loop', TODAY)).toEqual([]);
  });
});
