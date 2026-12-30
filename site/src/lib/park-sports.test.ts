/** Chicago's park sports (owner 27 Dec 2026), on real rows of tn7v-6rnw read 27 Dec 2026 (fixtures/park-sports-2026-12-27.json). */
import { describe, expect, it } from 'vitest';
import fixture from './fixtures/park-sports-2026-12-27.json';
import { matchesAge } from './client/park-sports';
import {
  ADAPTIVE_SECTIONS, ADAPTIVE_TITLES, ADAPTIVE_WORDS, PARK_SPORTS, VETERANS_TITLES, atOpenPools, poolsOf, unreadVeterans, ageOf, baseTitle, cardsOf, parkName, parseSchedule, parkSportsInArea, sectionsOf, shownTitle, titleBeside, toRow, unreadAdaptive,
  type ParkActivity,
} from './park-sports';
import { parkSportHtml } from './park-sports-page';
import next from './fixtures/park-sports-next-2026-12-28.json';
import checked from './fixtures/park-sports-register-2026-12-28.json';
import { eventsAtRegister, withRegister } from './park-register';
import { zipPointsFor } from './zip-points';
import { areaAt } from './client/area-lookup-us';
import { chicagoAreaPolygons } from './chicago-areas';

const rows = fixture.rows.map((r) => ({ ...r, url: r.information_link.url })) as unknown as ParkActivity[];
const byId = (id: string) => rows.find((r) => r.activity_id === id)!;
const NONE = new Map<string, string>();
const TODAY = '2026-12-27';
const sport = (slug: string) => PARK_SPORTS.find((s) => s.slug === slug)!;

describe('a row', () => {
  it('days, hours, dates, canceled dates, age and price from the source (596423 Adaptive Goalball, 595506 Pickleball - Open)', () => {
    expect(toRow(byId('596423'), TODAY, NONE)).toMatchObject({ title: 'Adaptive Goalball (Blind & Visually Impaired)', park: 'Horner Park', when: 'Thu 5–8 PM; Sun 10 AM–3 PM', period: 'Jan 7 – Mar 18, 2027', off: '', age: 'All ages', fee: '$5', kind: 'class', next: '2027-01-07' });
    expect(toRow(byId('595506'), TODAY, NONE)).toMatchObject({ park: 'Avondale Park', when: 'Mon 9:30 AM–1:30 PM', off: 'Jan 18, Feb 15', kind: 'open', age: 'Adult', fee: '$11', next: '2027-01-04', last: '2027-03-08' });
  });
  it('hours that touch are one span (596462: 11 to noon and 10 to 11)', () => {
    expect(toRow(byId('596462'), TODAY, NONE)!.when).toBe('Wed 10 AM–noon');
  });
  it('a fee of 0 is no price, never "Free" (594162)', () => {
    expect(toRow(byId('594162'), TODAY, NONE)).toMatchObject({ fee: null, park: 'Offsite', address: null, lat: 41.9451 });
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
  it('the short forms of the source are written out; the word "Class" is not there, Event is', () => {
    expect(['Deaf & HOH Basketball', 'Bowling (Deaf & HOH, Blind-VI)', 'Zumba # 2 (Special Rec)', 'Special Recreation Parent & Child Swim'].map(shownTitle))
      .toEqual(['Deaf & Hard of Hearing Basketball', 'Bowling (Deaf & Hard of Hearing, Blind & Visually Impaired)', 'Zumba #2 (Special Recreation)', 'Special Recreation Parent & Child Swim']);
    const html = parkSportHtml(sport('adaptive'), sections, null);
    expect(html).toContain('Zumba #2 (Special Recreation)');
    expect(html).not.toMatch(/HOH|Blind-VI|Special Rec\b|# \d|\bClass\b/);
    expect(html).toMatch(/>Event · 13 and up</);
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
    for (const card of html.split('<li class="ps"').slice(1)) expect(card).toMatch(/aria-label="(?:Register|Details): /);
    expect(html).toContain('<h1>Pickleball in Chicago parks</h1>');
    expect(html).toContain('data-ps-zip');
    expect(html).not.toMatch(/\bfree\b|\$0/i);
  });
  it('same park, title, price and age = one row with every day; each day has its own registration; the same day and time twice is there once', () => {
    const cards = sections.flatMap((s) => cardsOf(s.rows)).filter((c) => c.park === 'McFetridge Sports Center');
    const open = cards.filter((c) => c.title === 'Pickleball - Open');
    expect(open).toHaveLength(1); // seven rows in the list, 633242-633248
    expect(open[0].lines.map((l) => l.when)).toEqual(['Sun 5–7 PM', 'Mon, Dec 28, 6–8 PM', 'Tue, Dec 29, 7–9 PM', 'Wed, Dec 30, 8–10 PM', 'Thu, Dec 31, 10 AM–noon', 'Sat, Jan 2, 2–4 PM']);
    expect(open[0].lines[0].days.map((d) => d.label)).toEqual(['Dec 27', 'Jan 3']);
    expect(new Set(open[0].lines.flatMap((l) => (l.days.length ? l.days : [l]).map((x) => x.url))).size).toBe(7);
    const pro = cards.filter((c) => c.title === 'Pickleball - 3 & a Pro');
    expect(pro).toHaveLength(1);
    expect(pro[0].last).toBe('2027-01-21');
    // Jan 7 and Jan 14, 2-3 PM, are in the list twice (633318 + 633327, 633319 + 633328)
    expect(pro[0].lines.map((l) => [l.when, l.days.map((d) => [d.label, d.url.split('/').at(-1)])])).toEqual([
      ['Tue, Jan 5, 10–11 AM', []], ['Thu 2–3 PM', [['Jan 7', '633318'], ['Jan 14', '633319'], ['Jan 21', '633320']]],
    ]);
    const html = parkSportHtml(sport('pickleball'), [{ id: 'class', title: 'Classes', rows: sections.find((s) => s.id === 'class')!.rows }], null);
    expect(html.match(/<p>3 &amp; a Pro<\/p>/g)).toHaveLength(1);
    expect(html).toContain('/633320"');
  });
  it('another price or age is a row of its own', () => {
    const [a] = sections[0].rows;
    expect(cardsOf([a, { ...a, id: 'x', fee: '$99' }, { ...a, id: 'y', age: 'Teen' }])).toHaveLength(3); // changed: price, age
  });
  it("an area's parks per sport", () => {
    expect(parkSportsInArea([{ ...byId('595506'), area: 'avondale' }], 'avondale', TODAY)).toEqual([{ slug: 'pickleball', name: 'Pickleball', parks: ['Avondale Park'] }]);
    expect(parkSportsInArea([{ ...byId('595506'), area: 'avondale' }], 'loop', TODAY)).toEqual([]);
  });
});

// Rows and register as stored on 28 Dec 2026 (fixtures/park-sports-register-2026-12-28.json), owner's corrections of that day.
describe('against the register of parks', () => {
  const stored = checked.rows as unknown as ParkActivity[], zips = zipPointsFor('chicago_il')!, polygons = chicagoAreaPolygons();
  const fixed = withRegister(stored, checked.register, (lat, lon) => areaAt(lat, lon, polygons), zips, { 'Maggie Daley Park': '60601', 'Washington (George) Park': '60637' });
  const of = (id: string) => fixed.find((r) => r.activity_id === id)!;
  it('Amundsen Park (628295), 4 miles off: the point and the area of the register', () => {
    expect(stored.find((r) => r.activity_id === '628295')!.area).toBe('logan-square');
    expect(of('628295')).toMatchObject({ latitude: '41.913788', longitude: '-87.779127', area: 'austin', zip: '60639' });
    expect(parkSportsInArea(fixed, 'logan-square', TODAY)).toEqual([]);
    expect(parkSportsInArea(fixed, 'austin', TODAY)).toEqual([{ slug: 'pickleball', name: 'Pickleball', parks: ['Amundsen Park'] }]);
  });
  it('an event of the same list (events 338389, Soccer - 3 on 3 at Amundsen) lies there too; another source is not touched', () => {
    const e = { id: 338389, source: 'chicago_park_district', title: 'Soccer - 3 on 3 at Amundsen', starts_at: '2026-12-28 18:00:00+00', ends_at: '2026-12-28 20:00:00+00', venue: 'Amundsen (Roald) Park', url: 'https://www.chicagoparkdistrict.com/events/soccer-3-3-amundsen',
      raw_data: { lat: 41.9140216, lon: -87.6976256, address: '6200 W. Bloomingdale Ave., Chicago, IL 60639' } };
    const [there] = eventsAtRegister([e], checked.register, 'chicago_park_district');
    expect(areaAt(there.raw_data!.lat, there.raw_data!.lon, polygons)).toBe('austin');
    expect(eventsAtRegister([e], checked.register, 'chicago_public_library')).toEqual([e]);
  });
  it('no ZIP code, or one far from the park: the register\'s; a point within half a mile stays', () => {
    expect(['598986', '595547'].map((id) => of(id).zip)).toEqual(['60643', '60625']); // Morgan Park Sports Center, River
    const river = { ...stored.find((r) => r.activity_id === '595547')!, zip: '60611' }; // changed: the ZIP code as the source has it
    expect(withRegister([river], checked.register, () => null, zips)[0].zip).toBe('60625');
    expect(of('595547')).toMatchObject({ latitude: '41.9739812', area: 'lincoln-square' });
  });
  it("the source's ZIP code stays when the register has another (Carver, Eckhart, Pulaski, Gage)", () => {
    const zipAt = (park: string) => [...new Set(fixed.filter((r) => r.location_facility === park).map((r) => r.zip))];
    expect(['Carver (George Washington) Park', 'Eckhart (Bernard) Park', 'Pulaski (Casimer) Park', 'Gage (George) Park'].map(zipAt)).toEqual([['60827'], ['60642'], ['60642'], ['60632']]);
  });
  it('the two fixed by hand: Washington Park, and Maggie Daley Park, which the register lacks', () => {
    const washington = (rows: ParkActivity[]) => rows.find((r) => r.location_facility === 'Washington (George) Park')!.zip;
    expect([washington(stored), washington(fixed)]).toEqual(['60615', '60637']);
    expect(of('628573').zip).toBe('60601');
    expect(of('628573').area).toBe('loop');
  });
  it('no "(ASMG)", and "East 71st" apart', () => {
    expect(['625325', '625330'].map((id) => toRow(of(id), TODAY, NONE)!.title)).toEqual(['Boxing', 'Adult Boxing']);
    expect(toRow(of('598395'), TODAY, NONE)!.address).toBe('1833 East 71st Street');
  });
  it('boxing has open sessions, not play; a title that is only the sport is not shown (596023 Table Tennis)', () => {
    expect(sectionsOf(sport('boxing'), fixed, TODAY, NONE).map((s) => s.title)).toEqual(['Open sessions', 'Classes']);
    const html = parkSportHtml(sport('table-tennis'), sectionsOf(sport('table-tennis'), fixed, TODAY, NONE), null);
    expect(html).toContain('<h3>Chopin Park</h3>');
    expect(html).not.toMatch(/<p>Table Tennis/i);
    expect(titleBeside('Table Tennis - Beginner', sport('table-tennis'))).toBe('Beginner'); // changed: 596023 with a level
  });
});

// Rows as sent on 28 Dec 2026 (fixtures/park-sports-next-2026-12-28.json): the five sports of the owner's order of that day.
describe('veterans, swims, volleyball, badminton and floor hockey', () => {
  const list = next.rows.map((r) => ({ ...r, url: (r.registration_link ?? r.information_link)?.url })) as unknown as ParkActivity[], DAY = '2026-12-28';
  const page = (slug: string) => sectionsOf(sport(slug), list, DAY, NONE);
  const titles = (slug: string) => page(slug).flatMap((s) => s.rows.map((r) => r.title));
  it("veterans: the group, never the park Veteran's Memorial; sport and exercise, each title read by hand, one section each", () => {
    expect(list.some((r) => r.title === "Bitty Basketball at Veteran's Memorial")).toBe(true);
    expect(titles('veterans').filter((t) => !/\bveterans\b/i.test(t))).toEqual([]);
    expect(titles('veterans').join()).not.toMatch(/Drawing|Games|Line Dancing|Media|Workshop/);
    expect(page('veterans').map((s) => s.title)).toEqual(['Archery', 'Boxing', 'Climbing', 'Judo', 'Padel', 'Pickleball', 'Rowing', 'Swimming and water aerobics', 'Walking', 'Yoga', 'Several sports']);
    expect(unreadVeterans(list)).toEqual([]);
    expect(Object.values(VETERANS_TITLES).every((s) => s.length <= 1)).toBe(true);
    const ids = page('veterans').flatMap((s) => s.rows.map((r) => r.id));
    expect(new Set(ids).size).toBe(ids.length);
  });
  it('swims: open swim and lap swim apart, no lessons', () => {
    expect(page('open-swim').map((s) => s.title)).toEqual(['Open swim', 'Lap swim']);
    expect(titles('open-swim').join()).not.toMatch(/Learn|Tiny Tot|Water Aerobics/);
  });
  const byId = (id: string) => list.find((r) => r.activity_id === id)!;
  it('a single day has every span the source gives it (633440 Don Nash, 633378 and 633379 Austin Town Hall)', () => {
    expect(['633440', '633378', '633379'].map((id) => toRow(byId(id), DAY, NONE)!.when)).toEqual([
      'Sat, Jan 2, 10 AM–1 PM', 'Sat, Jan 2, 12:15–1:30 PM and 2:45–4:45 PM', 'Sat, Jan 2, 11:15 AM–12:15 PM and 1:45–2:45 PM']);
  });
  it('three spans on one day (633425 Independence): a comma, then "and"', () => {
    expect(toRow(byId('633425'), DAY, NONE)!.when).toBe('Sat, Jan 2, 10–11 AM, noon–1 PM and 2–3 PM');
  });
  it('a weekday without a day between the dates is not shown (629571 Don Nash, 630216 Ridge, 617651 Gage), nor one whose every day is canceled', () => {
    expect(['629571', '630216', '617651'].map((id) => toRow(byId(id), DAY, NONE)!.when)).toEqual([
      'Tue, Thu 8–9 AM, 9:15–10:15 AM, 2–3 PM and 6–7 PM; Wed 6–7 PM; Fri 11:45 AM–12:45 PM; Sat 9–10 AM', 'Tue, Thu 3–4 PM; Fri 4–5 PM', 'Mon–Thu 9 AM–3 PM']);
    const ridge = { ...byId('630216'), date_notes: `${byId('630216').date_notes} Except the following dates: Friday, Feb 12, 2027` }; // changed: the only Friday canceled
    expect(toRow(ridge, DAY, NONE)).toMatchObject({ when: 'Tue, Thu 3–4 PM', off: '', last: '2027-02-11' });
  });
  it('each pool once, by name, its swims under it, open swim named and first, lap swim last', () => {
    const pools = poolsOf(page('open-swim'));
    expect(pools.map((p) => p.pool.park)).toEqual([...new Set(pools.map((p) => p.pool.park))].sort((a, b) => a.localeCompare(b)));
    const html = parkSportHtml(sport('open-swim'), page('open-swim'), { '60618': [41.95, -87.7] });
    expect(html.match(/<h3>Austin Town Hall Park</g)).toHaveLength(1);
    const austin = html.split('<h3>Austin Town Hall Park')[1].split('<h3>')[0];
    expect([...austin.matchAll(/<b>([^<]+)</g)].map((m) => m[1])).toEqual(['Open swim · All ages', 'Parent and Child swim · Youth', 'Lap swim · Adult · $42']);
    expect(html).toContain('data-ps-zip');
    for (const li of html.split('<li class="ps"').slice(1)) expect(li).toMatch(/data-lat=/);
  });
  it('a closed pool: no days inside the closure, those before it stay, and what goes on a week after it starts then (629238, 633222)', () => {
    const open = atOpenPools(list), of = (id: string) => open.filter((r) => r.activity_id === id);
    expect(['594169', '595402', '628616', '628777'].flatMap(of)).toEqual([]); // Independence and West Pullman, lessons too; two end a day or two after
    expect(['633424', '633442', '633475'].map((id) => of(id).length)).toEqual([1, 1, 1]); // Open and Lap Swim on Jan 2
    const lap = toRow(of('629238')[0], DAY, NONE)!, family = toRow(of('633222')[0], DAY, NONE)!;
    expect([lap.next, lap.period, lap.off]).toEqual(['2027-03-15', 'Mar 15 – Mar 27, 2027', '']);
    expect([family.next, family.period]).toEqual(['2027-03-15', 'Mar 15 – Apr 12, 2027']);
    expect(atOpenPools(open)).toEqual(open);
    const without = list.filter((r) => !/Pool Closed/.test(r.title)); // changed: no closure in the list
    expect(atOpenPools(without)).toEqual(without);
    expect(titles('adaptive')).not.toContain('Open Swim (Special Recreation)');
  });
  it('no "Open" on /sports/veterans/ and no "(ASMG)" on /sports/volleyball/', () => {
    expect(parkSportHtml(sport('veterans'), page('veterans'), null)).not.toMatch(/>Open\b/);
    expect(list.some((r) => /Volleyball.*\(ASMG\)/.test(r.title))).toBe(true);
    expect(parkSportHtml(sport('volleyball'), page('volleyball'), null)).not.toContain('ASMG');
  });
  it('hours no park is open are not shown (595454: 11:15pm to 12:15am)', () => {
    const r = list.find((x) => x.activity_id === '595454')!;
    expect(r.date_notes).toContain('from 11:15pm to 12:15am');
    expect(toRow(r, DAY, NONE)!.when).toBe('Mon–Fri 10:30–11:30 AM; Sat 11:15 AM–12:15 PM');
  });
  it("volleyball without a partner's own groups, a tournament among the events; floor hockey without ice hockey", () => {
    expect(titles('volleyball')).not.toContain('Volleyball Partnership');
    expect(page('volleyball').find((s) => s.id === 'event')!.rows.map((r) => r.id)).toContain('594994');
    expect(titles('floor-hockey').every((t) => /floor hockey/i.test(t))).toBe(true);
    expect(titles('badminton').length).toBeGreaterThan(1);
  });
});
