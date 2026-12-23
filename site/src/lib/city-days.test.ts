/** /tonight/, /this-weekend/ and /whats-on/ in a big city (owner 23 Dec 2026, .claude/specs/chicago-tonight-23dec.md; QA build.city-evenings).
 *  Every Ticketmaster row is a stored row of 26 Dec 2026 (fixtures/tm-chicago-evenings-2026-12-23.json, read 23 Dec); the library program is
 *  the stored "Music at the Blackstone" of 23 Dec. A changed field is named in the test. */
import { describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import fixture from './fixtures/tm-chicago-evenings-2026-12-23.json';
import { ALL_CONFIGS } from './site-config';
import { resolvePageMeta } from './page-meta';
import { dayRange } from './evening-meta';

vi.mock('./site-config', async (orig) => {
  const real = await orig<typeof import('./site-config')>();
  return { ...real, siteConfig: real.ALL_CONFIGS.find((c) => c.townId === 'chicago_il')! };
});

const { cityDay, cityThresholdItems, goingOut, neighborhoodOf, repeatingSeries, slotsOn } = await import('./city-days');
const { cityShows } = await import('./city-shows');
const { dayRowBuilder } = await import('./new-year-days');
const { groupRepeatSlots, isClosureNoticeTitle, isNonEventListing, normalizeTicketmasterRaw, withoutPlaceholderPoints } = await import('./ticketmaster');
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

describe('what is not an evening out', () => {
  // EDGE (one field changed: the title of the Bulls game) with titles stored on 23 Dec.
  const titled = (title: string, segment = 'Sports') => {
    const bulls = all.find((i) => i.ticketmasterEvent.title.startsWith('Chicago Bulls'))!;
    return goingOut([{ ...bulls, ticketmasterEvent: { ...bulls.ticketmasterEvent, title, segment } }]).length;
  };
  it('stadium tours, a game against TBD and hotel packages are left out', () => {
    expect(titled('Vip Stadium Tour')).toBe(0);
    expect(titled('Chicago Bears v TBD - NFC Championship Game')).toBe(0);
    expect(titled('Dru Hill | Official Caesars Ticket + Hotel Packages', 'Music')).toBe(0);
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
    expect(goingOut(all.filter((i) => i.ticketmasterEvent.title === '3BallMTY (18+ Event)'))).toHaveLength(1);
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

describe('indexing waits for the owner (23 Dec 2026)', () => {
  it('the three pages are on the launch allowlist, and still held by their own switches', async () => {
    const { launchAllowed } = await import('../config/launch-allowlist.mjs');
    for (const p of ['/tonight/', '/this-weekend/', '/whats-on/']) expect(launchAllowed('chicago_il', p), p).toBe(true);
    expect(chicago.cityEvenings).toEqual({});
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
