/** /tonight/, /this-weekend/ and /whats-on/ in a big city (owner 23 Dec 2026, .claude/specs/chicago-tonight-23dec.md; QA build.city-evenings).
 *  Every Ticketmaster row is a stored row of 26 Dec 2026 (fixtures/tm-chicago-evenings-2026-12-23.json, read 23 Dec); the library program is
 *  the stored "Music at the Blackstone" of 23 Dec. A changed field is named in the test. */
import { describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import fixture from './fixtures/tm-chicago-evenings-2026-12-23.json';
import newYear from './fixtures/tm-chicago-new-year-2026-12-24.json';
import weekend from './fixtures/tm-chicago-weekend-2026-12-24.json';
import { ALL_CONFIGS } from './site-config';
import { resolvePageMeta } from './page-meta';
import { dayRange } from './evening-meta';
import { newYearFactsFor } from '../config/new-year/facts';

vi.mock('./site-config', async (orig) => {
  const real = await orig<typeof import('./site-config')>();
  return { ...real, siteConfig: real.ALL_CONFIGS.find((c) => c.townId === 'chicago_il')! };
});

const { byVenueSize, cityDay, cityNewYear, cityThresholdItems, goingOut, largestOpen, neighborhoodOf, topShow, repeatingSeries, slotsOn } = await import('./city-days');
const { cityShows } = await import('./city-shows');
const { dayRowBuilder } = await import('./new-year-days');
const { groupRepeatSlots, isClosureNoticeTitle, isNonEventListing, normalizeTicketmasterRaw, withKnownSoldOut, withoutPlaceholderPoints } = await import('./ticketmaster');
const { buildWeekDays, weekInfoForInstant } = await import('./this-week');
const { timeLabel } = await import('./week-groups');
const { withVenueShows } = await import('./venue-shows');
const { buildTownEventsView } = await import('./events-town-view');
const { categorize } = await import('./event-category');

type Raw = import('./ticketmaster').RawTicketmasterEvent;
const TZ = 'America/Chicago';
const DAY = '2026-12-26';
const now = new Date('2026-12-26T18:00:00Z'); // noon in Chicago
const raw = fixture.events as unknown as Raw[];
const chicago = ALL_CONFIGS.find((c) => c.townId === 'chicago_il')!;
const points = chicago.ticketmaster!.placeholderPoints;
const all = withoutPlaceholderPoints(normalizeTicketmasterRaw(raw, { includeSports: true }), points);
const input = { ticketmaster: goingOut(all), programs: [], rowsFor: dayRowBuilder([], now), tz: TZ };
const evening = cityDay(DAY, 17, input);

describe('a venue\'s closed night is not a show', () => {
  it('drops "Closed for Christmas Holiday" (Kingston Mines, 24 and 25 Dec), keeps the same venue\'s real night', () => {
    const closed = raw.filter((r) => r.name === 'Closed for Christmas Holiday');
    expect(closed).toHaveLength(2);
    expect(closed.every((r) => isNonEventListing(r))).toBe(true);
    expect(all.map((i) => i.ticketmasterEvent.title)).toContain('Mike Wheeler Blues Band/Nicholas Alexander Blues Band');
  });
  it('a title that only holds the word stays', () => {
    expect(isClosureNoticeTitle('Holiday of Horror 2026 Edition')).toBe(false);
    // EDGE (one word moved in the stored title): not at the start = not a notice.
    expect(isClosureNoticeTitle('Never Closed for Christmas Holiday')).toBe(false);
  });
});

describe('the city boundary decides, on the venue\'s own point', () => {
  it('Zanies in Rosemont is Nearby: its point is one that three Rosemont venues share, inside O\'Hare', () => {
    const [zanies, field] = ['Zanies Comedy Club - Rosemont', 'Impact Field'].map((v) => raw.find((r) => r._embedded!.venues![0].name === v)!._embedded!.venues![0]);
    expect(zanies.location).toEqual(field.location);
    expect(zanies.address).not.toEqual(field.address);
    expect(evening.shows.map((r) => r.title)).not.toContain('Greg Warren');
    const near = evening.nearby.find((r) => r.title === 'Greg Warren')!;
    expect(near.nearby).toEqual({ city: 'Rosemont', ticket: true });
    expect(near.place.join(' ')).toContain('16 mi away');
  });
  it('without the config the same row counted as Chicago (the fault of 23 Dec)', () => {
    const before = cityDay(DAY, 17, { ...input, ticketmaster: goingOut(normalizeTicketmasterRaw(raw, { includeSports: true })) });
    expect(before.shows.map((r) => r.title)).toContain('Greg Warren');
  });
  it('a show in the city names its neighborhood', () => {
    expect(evening.shows.find((r) => r.title.startsWith('Chicago Bulls'))!.place).toEqual(['United Center', 'Near West Side']);
    expect(neighborhoodOf(all.find((i) => i.ticketmasterEvent.venueName === 'SPACE')!)).toBeNull();
  });
});

describe('one evening', () => {
  it('repeated slots are one row at the first evening time, in the list until the last one is over', () => {
    const balloon = evening.shows.filter((r) => r.title.startsWith('Balloon Museum'));
    expect(balloon).toHaveLength(1);
    expect(balloon[0].time).toBe('5 PM'); // the 4:45 PM slot is not an evening one
    expect(balloon[0].extra).toContain('13 start times');
    expect(balloon[0].end! > '2026-12-27T02:00:00.000Z').toBe(true); // last start 8 PM = 02:00Z
  });
  it('the Second City\'s two shows are one row', () => {
    const rows = evening.shows.filter((r) => r.title.startsWith("The Second City's"));
    expect(rows.map((r) => [r.time, r.extra])).toEqual([['6:30 PM', ['2 start times']]]);
  });
  it('a show on several dates is marked as repeating, a game is not', () => {
    // EDGE (one field changed: localDate of the Second City's 9:30 PM show): the same show on another day.
    const moved = input.ticketmaster.map((i) => (i.ticketmasterEvent.id === 'Z7r9jZ1A7rep8' ? { ...i, ticketmasterEvent: { ...i.ticketmasterEvent, localDate: '2026-12-27' } } : i));
    const rep = repeatingSeries(moved);
    expect(rep.size).toBe(1);
    const day = cityDay(DAY, 17, { ...input, ticketmaster: moved });
    expect(day.shows.find((r) => r.title.startsWith("The Second City's"))!.recurring).toBe(true);
    expect(day.shows.find((r) => r.title.startsWith('Chicago Bulls'))!.recurring).toBeUndefined();
  });
  it('library and park programs are their own list, with the credit, never among the shows', () => {
    const story = {
      id: -1, title: 'Music at the Blackstone: Missing Piece feat. Kelly Quesada and Dan Galat', slug: 'portal-1-0', body: '', source_type: 'event',
      // EDGE: the date is moved from 23 to 26 Dec (6 PM) so it falls on the fixture's evening.
      occurs_at: '2026-12-27T00:00:00.000Z', ends_at: '2026-12-27T01:00:00.000Z', published_at: '2026-12-27T00:00:00.000Z',
      source_url: 'https://chipublib.bibliocommons.com/events/blackstone', generated_by: 'portal', venue_raw: 'Blackstone', is_recurring_series: false,
      meta: { venue: 'Blackstone', audience: 'Adults, Kids, Seniors, Teens' },
    } as unknown as import('./db').Story;
    const day = cityDay(DAY, 17, { ...input, programs: [story] });
    expect(day.programs).toHaveLength(1);
    expect(day.programs[0].credit).toEqual({ name: 'Chicago Public Library', url: 'https://chipublib.bibliocommons.com/events/blackstone' });
    expect(day.shows).toHaveLength(evening.shows.length);
  });
  it('slotsOn keeps to the venue\'s own date and clock', () => {
    expect(slotsOn(all, DAY, 17, TZ).some((i) => i.ticketmasterEvent.localTime === '16:45:00')).toBe(false);
    expect(slotsOn(all, DAY, 0, TZ).some((i) => i.ticketmasterEvent.localTime === '16:45:00')).toBe(true);
  });
  it('the threshold counts one item per show in the city, no slot twice and nothing from Rosemont or Evanston', () => {
    const items = cityThresholdItems(input, Date.parse(`${DAY}T00:00:00Z`) / 86_400_000, 1);
    expect(items).toHaveLength(evening.shows.length);
    expect(items.map((i) => i.venue)).not.toContain('SPACE');
  });
});

describe('the largest venues are seen first (owner 24 Dec 2026)', () => {
  const day = cityDay(DAY, 0, input);
  it('Saturday 26 Dec: the Bulls open the day and are never under "more"', () => {
    expect(topShow(day.shows)!.title).toMatch(/^Chicago Bulls/);
    // Two rows open: by time alone the Bulls (7 PM) are not among the first two.
    expect(day.shows.slice(0, 2).map((r) => r.title).join()).not.toContain('Bulls');
    const open = largestOpen(day.shows, 2);
    expect(open.slice(0, 2).map((r) => r.title).join()).toContain('Bulls');
    expect(open).toHaveLength(day.shows.length);
  });
  it('by capacity, also when the show plays on other dates too: The Nutcracker before House of Blues', () => {
    const stored = goingOut(normalizeTicketmasterRaw(weekend.events as unknown as Raw[], { includeSports: true }));
    const sun = cityDay('2026-12-27', 0, { ...input, ticketmaster: stored }).shows;
    const theaters = sun.filter((r) => ['Civic Opera House', 'Cadillac Palace', 'James M. Nederlander Theatre', 'House of Blues Chicago'].includes(r.place[0]));
    expect(byVenueSize(theaters).map((r) => r.place[0])).toEqual(['Civic Opera House', 'Cadillac Palace', 'James M. Nederlander Theatre', 'House of Blues Chicago']);
    expect(topShow(theaters)!.title).toContain('Nutcracker');
    expect(topShow(sun)!.title).toMatch(/^Chicago Blackhawks/);
  });
  it('a home game against a team that comes back later in the season still opens the day', () => {
    // EDGE (id and localDate changed on the stored Bulls-Pistons game): the same title on a second date.
    const bulls = input.ticketmaster.find((i) => i.ticketmasterEvent.title.startsWith('Chicago Bulls'))!;
    const again = { ...bulls, occurs_at: '2027-03-02T01:00:00.000Z', ticketmasterEvent: { ...bulls.ticketmasterEvent, id: 'x', localDate: '2027-03-01' } };
    expect(topShow(cityDay(DAY, 0, { ...input, ticketmaster: [...input.ticketmaster, again] }).shows)!.title).toMatch(/^Chicago Bulls/);
  });
  it('the open rows and the rest each stay in time order', () => {
    const open = largestOpen(day.shows, 5);
    for (const part of [open.slice(0, 5), open.slice(5)]) expect(part.map((r) => r.start)).toEqual([...part.map((r) => r.start)].sort());
  });
});

describe('/new-year/ (owner 24 Dec 2026)', () => {
  const stored = newYear.events as unknown as Raw[];
  const eveNow = new Date('2026-12-31T18:00:00Z');
  const center = { latitude: 41.8781, longitude: -87.6298 };
  const venuesSay = (items: ReturnType<typeof goingOut>, at = eveNow) => withVenueShows(withKnownSoldOut(items, 'chicago_il'), { townId: 'chicago_il', timezone: TZ, center }, at);
  const plain = goingOut(withoutPlaceholderPoints(normalizeTicketmasterRaw(stored, { includeSports: true }), points));
  const nyInput = { ...input, ticketmaster: venuesSay(plain) };
  const ny = cityNewYear(['2026-12-31', '2027-01-01', '2027-01-02'], nyInput);
  const titles = ny.evening.shows.map((r) => r.title);
  it('every show from 5 PM, with or without "New Year" in its title', () => {
    for (const t of ["Kingston Mines New Year's Eve Blues Bash", 'Roy Davis Jr', 'Greensky Bluegrass with Holly Bowling', 'DJ LEX', 'Ravefurrest Chicago - NYE']) {
      expect(titles.some((x) => x.startsWith(t)), t).toBe(true);
    }
    expect(ny.evening.nearby.map((r) => r.title)).toContain('Ben Kweller w. Case Oats - NYE Show');
  });
  it('a kind of ticket is not a show', () => {
    expect(stored.map((r) => r.name)).toEqual(expect.arrayContaining(['Greensky Bluegrass with Holly Bowling 2 Day Pass (Valid 12/30 - 12/31)', 'Reggies Rooftop New Years Eve Package']));
    expect(titles.filter((t) => /pass|package/i.test(t))).toEqual([]);
  });
  it('Whethan, sold on two sites, is one row, "Sold out", and not the night\'s card', () => {
    const w = ny.evening.shows.filter((r) => r.title === 'Whethan');
    expect(w).toHaveLength(1);
    expect(w[0].extra).toEqual(['Sold out']); // not "2 start times"
    expect(topShow(ny.evening.shows)!.title).toMatch(/^DeRay Davis/); // Arie Crown, the night's largest
  });
  it('the Second City\'s listings its own page contradicts are gone (24, 25, 31 Dec)', () => {
    const sc = stored.filter((r) => r.name.startsWith("The Second City's"));
    expect(sc.map((r) => r.dates!.start!.localDate).sort()).toEqual(['2026-12-24', '2026-12-25', '2026-12-31']);
    expect(sc.every((r) => isNonEventListing(r))).toBe(true);
  });
  it('Check before you go: bridges, CTA, Metra, Pace and bars, each with a source link (owner 26 and 29 Dec 2026)', () => {
    const travel = newYearFactsFor('chicago_il', 2026)!.travel;
    expect(travel.map((f) => f.label)).toEqual(['Bridges', 'CTA', 'Metra', 'Pace', 'Bars']);
    for (const f of travel) expect(f.source.url, f.label).toMatch(/^https:\/\//);
    expect(travel[2].text).toMatch(/The last SouthWest Service train leaves at 12:42 AM\. Jan 1: Sunday schedule/); // owner 26 Dec 2026
    expect(travel[1].text).toBe('Trains and buses are free from 10 PM to 4 AM. Purple and Yellow Line trains run until 2 AM. Buses 29, 65, 66 and 124 run extra trips on changed routes. Jan 1: Sunday schedule.');
    expect(travel[1].source.name).toBe('CTA, December 28, 2026');
    expect(travel[3].text).toBe('Jan 1: Sunday schedule on most routes that run. Many routes have no service.');
    expect(travel[3].text).not.toMatch(/free/i); // not on Pace's own page (owner 29 Dec 2026)
  });
  it('the Second City with the theater\'s own times, and no 8 PM from Ticketmaster (owner 24 Dec 2026)', () => {
    const shows = newYearFactsFor('chicago_il', 2026)!.shows;
    // EDGE (id changed on the stored 31 Dec 8 PM listing): Ticketmaster lists the same show again under a new id, which no exclusion knows.
    const again = goingOut(normalizeTicketmasterRaw([{ ...stored.find((r) => r.id === 'Z7r9jZ1A7rep7')!, id: 'new-id' }], { includeSports: true }));
    expect(again).toHaveLength(1);
    const day = cityNewYear(['2026-12-31'], { ...nyInput, ticketmaster: venuesSay([...plain, ...again]) });
    const rows = (d: typeof day.evening) => d.shows.filter((r) => /second city|pandemonium|reality detox/i.test([r.title, ...r.place].join(' '))).map((r) => [r.time, r.title]);
    expect(rows(day.evening)).toEqual([['7 PM & 10 PM', 'Pandemonium, Please Hold'], ['7 PM & 10 PM', 'Reality Detox: The Improv Experience']]);
    expect(rows(day.daytime)).toEqual([['3 PM', 'Best of The Second City']]);
    expect(day.evening.shows.map((r) => r.start)).toEqual([...day.evening.shows.map((r) => r.start)].sort());
    expect(day.evening.shows.find((r) => r.title === 'Pandemonium, Please Hold')).toMatchObject({ start: expect.stringMatching(/^2027-01-01T01:00:00/), href: shows[1].source.url });
  });
  it('/tonight/ has the same evening as /new-year/ from 5 PM (owner 31 Dec 2026: 26 rows against 28)', () => {
    const tonight = cityDay('2026-12-31', 17, nyInput);
    const there = ny.evening;
    expect(tonight.shows.map((r) => [r.time, r.title, r.extra])).toEqual(there.shows.map((r) => [r.time, r.title, r.extra]));
    const titles31 = tonight.shows.map((r) => r.title);
    expect(titles31).toEqual(expect.arrayContaining(['Pandemonium, Please Hold', 'Reality Detox: The Improv Experience']));
    expect(titles31).not.toContain('Best of The Second City'); // 3 PM
    expect(tonight.shows.find((r) => r.title === 'Whethan')!.extra).toContain('Sold out');
    expect(tonight.shows.find((r) => r.title === 'Pandemonium, Please Hold')!.place).toEqual(['The Second City: Mainstage', 'Lincoln Park']);
    expect(cityDay('2026-12-30', 17, nyInput).shows.map((r) => r.title)).not.toContain('Pandemonium, Please Hold');
  });
  it('/events/, /today/ and /this-week/ read the same listings; a show is gone when its last start is over, and in another town (owner 31 Dec 2026)', () => {
    const { view } = buildTownEventsView([], [], [], eveNow, plain.length ? nyInput.ticketmaster : []);
    const day = view.days.flatMap((d) => d.rows).map((r) => (r.item.sourceKind === 'ticketmaster' ? r.item.ticketmasterEvent.title : ''));
    for (const t of ['Pandemonium, Please Hold', 'Reality Detox: The Improv Experience', 'Best of The Second City']) expect(day.filter((x) => x === t), t).toHaveLength(1);
    const week = weekInfoForInstant(eveNow, TZ);
    const days = buildWeekDays(week, TZ, { eventStories: [], meetingStories: [], artsEvents: [], projectUpdates: [], games: [], regionalGames: [], ticketmaster: nyInput.ticketmaster,
      town: { cityName: chicago.cityName, townId: chicago.townId, townCenter: chicago.townCenter } } as unknown as Parameters<typeof buildWeekDays>[2]);
    const item = days.flatMap((d) => d.items).find((x) => x.title === 'Pandemonium, Please Hold')!;
    expect(timeLabel(item, TZ)).toBe('7pm & 10pm');
    expect(Date.parse(item.endsAt!)).toBeGreaterThan(Date.parse('2027-01-01T04:00:00Z')); // still listed at the 10 PM show
    const own = (at: string) => venuesSay([], new Date(at)).map((i) => i.ticketmasterEvent.title);
    expect(own('2027-01-01T03:30:00Z')).toEqual(['Pandemonium, Please Hold', 'Reality Detox: The Improv Experience']); // 9:30 PM
    expect(own('2027-01-01T12:00:00Z')).toEqual([]);
    expect(withVenueShows([], { townId: 'glasgow', timezone: 'Europe/London', center }, eveNow)).toEqual([]);
  });
  it('the White Sox park has its present name', () => {
    expect(stored.some((r) => r._embedded!.venues![0].name === 'Guaranteed Rate Field - Parking Lot A')).toBe(true);
    expect(ny.evening.shows.find((r) => r.title === 'Light Of Christmas Drive Thru')!.place[0]).toBe('Rate Field - Parking Lot A');
  });
  it('stadium tours are not in the daytime list', () => {
    expect(ny.daytime.shows.filter((r) => /stadium tour/i.test(r.title))).toEqual([]);
  });
});

describe('what is not an evening out', () => {
  // EDGE (one field changed: the title of the Bulls game) with titles stored on 23 Dec.
  const titled = (title: string, segment = 'Sports') => {
    const bulls = all.find((i) => i.ticketmasterEvent.title.startsWith('Chicago Bulls'))!;
    return goingOut([{ ...bulls, ticketmasterEvent: { ...bulls.ticketmasterEvent, title, segment } }]).length;
  };
  it('stadium tours, a game against TBD and hotel packages are left out', () => {
    expect(titled('Vip Stadium Tour')).toBe(0);
    expect(titled('Chicago Bears v TBD - NFC Championship Game')).toBe(0);
    // Gone before this step, in every town (EDGE: the name of the first stored row).
    expect(normalizeTicketmasterRaw([{ ...raw[0], name: 'Dru Hill | Official Caesars Ticket + Hotel Packages' }], { includeSports: true })).toEqual([]);
  });
  it('wrestling and monster trucks stay', () => {
    expect(titled('ALL Elite Wrestling presents Dynamite & Collision')).toBe(1);
    expect(titled('Monster Jam')).toBe(1);
  });
});

describe('2 January', () => {
  it('3BallMTY, sold with and without an age limit, is one row', () => {
    expect(raw.filter((r) => r.name.startsWith('3BallMTY'))).toHaveLength(2);
    expect(cityDay('2027-01-02', 17, input).shows.map((r) => r.title).filter((t) => t.startsWith('3BallMTY'))).toEqual(['3BallMTY']);
  });
  it('an age limit alone never drops a show', () => {
    expect(normalizeTicketmasterRaw(raw.filter((r) => r.name === '3BallMTY (18+ Event)'), { includeSports: true })).toHaveLength(1);
  });
  it('a drive-in film without a segment counts as Film', () => {
    const film = raw.find((r) => r.name === 'ChiTown Drive-In Presents - The Odyssey')!;
    const day = Date.parse(`${film.dates!.start!.localDate}T00:00:00Z`) / 86_400_000;
    expect(cityThresholdItems(input, day, 1).find((i) => i.venue === 'ChiTown Movies')!.group).toBe('Film');
  });
});

describe('/whats-on/ in the city', () => {
  const grouped = groupRepeatSlots(all.filter((i) => i.ticketmasterEvent.segment !== 'Sports'));
  const shows = cityShows(grouped);
  it('splits by the boundary and says where', () => {
    expect(shows.nearby.map((i) => i.ticketmasterEvent.venueName).sort()).toEqual(['SPACE', 'Zanies Comedy Club - Rosemont']);
    expect(shows.placeOf(shows.nearby.find((i) => i.ticketmasterEvent.venueName === 'SPACE')!)).toBe('Evanston · 14 mi');
    expect(shows.placeOf(shows.here.find((i) => i.ticketmasterEvent.venueName === 'Reggies Rock Club')!)).toBe('Near South Side');
  });
});

describe('A Christmas Carol is a play, not carol singing', () => {
  it('Goodman Theatre: Arts; a carol service stays Music', () => {
    expect(categorize({ source: ['Miscellaneous', 'Holiday'], title: 'A Christmas Carol (Children under 5 are not permitted in the theater)', venue: 'Goodman Theatre - Albert' })).toBe('arts');
    expect(categorize({ title: 'A Christmas Carol Service' })).toBe('music');
    expect(categorize({ title: 'Christmas Carols' })).toBe('music');
  });
});

describe('indexing: the owner\'s yes per page', () => {
  it('the three pages are on the launch allowlist and open for search', async () => {
    const { launchAllowed } = await import('../config/launch-allowlist.mjs');
    for (const p of ['/tonight/', '/this-weekend/', '/whats-on/']) expect(launchAllowed('chicago_il', p), p).toBe(true);
    expect(chicago.cityEvenings).toEqual({ indexApproved: true, whatsOnIndexApproved: true }); // owner 24 and 25 Dec 2026
    const page = readFileSync(new URL('../pages/whats-on/index.astro', import.meta.url), 'utf8');
    expect(page).toContain('noindex={!!siteConfig.cityEvenings && !siteConfig.cityEvenings.whatsOnIndexApproved}');
  });
});

describe('titles (owner 23 Dec 2026): one search each, Chicago only', () => {
  it('/tonight/, /this-weekend/, /events/', () => {
    expect(resolvePageMeta('tonight', chicago)).toEqual({ title: 'Things to Do in Chicago Tonight: Live Music, Comedy, Theater', h1: 'Things to Do in Chicago Tonight' });
    expect(resolvePageMeta('this-weekend', chicago, { Dates: dayRange(20812, 20814, 'us') })).toEqual({ title: 'Things to Do in Chicago This Weekend (Dec 25–27)', h1: 'Things to Do in Chicago This Weekend' });
    expect(resolvePageMeta('events', chicago)).toEqual({ title: 'Chicago Events Calendar: Shows, Library and Parks', h1: 'Events in Chicago, Day by Day' });
  });
  it('/events/ keeps its title and H1 in every other town', () => {
    for (const c of ALL_CONFIGS.filter((x) => x.townId !== 'chicago_il')) {
      expect(resolvePageMeta('events', c)).toEqual({ title: `${c.cityName} Events Today & Weekend | ${c.siteName}`, h1: `Events in ${c.cityName} Today, Tonight, Tomorrow and This Weekend` });
    }
  });
});

describe('the mirrors', () => {
  it('scripts/verify_city_evenings.mjs CITY_TOWNS = the towns with cityEvenings, each with What\'s On and no evening layer', () => {
    const src = readFileSync(new URL('../../../scripts/verify_city_evenings.mjs', import.meta.url), 'utf8');
    const listed = /CITY_TOWNS = \[([^\]]*)\]/.exec(src)![1].match(/[a-z_]+/g);
    const on = ALL_CONFIGS.filter((c) => c.cityEvenings);
    expect(on.map((c) => c.townId)).toEqual(listed);
    for (const c of on) { expect(c.hasWhatsOn).toBe(true); expect(c.eveningLayer).toBeUndefined(); }
  });
});
