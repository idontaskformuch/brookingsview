/** /live-music/ (owner 26 Dec 2026), and games, times and "Sold out" on every page. Titles, venues, dates, genres: Ticketmaster's listings and the clubs' rows of
 *  that day; ids and links are short forms. QA build.live-music. */
import { describe, expect, it } from 'vitest';
import { slotsOn } from './city-days';
import { buildEntries } from './event-entries';
import { rowEnvFor, rowFromTicketmaster } from './event-row';
import { bucketOf } from './local-day';
import { musicGroup } from './live-music';
import { itemEnd } from './events';
import { groupRepeatSlots, withKnownSoldOut, type TicketmasterEvent, type TicketmasterFeedItem } from './ticketmaster';
import { ALL_CONFIGS } from './site-config';
import { liveMusicTitle } from './evening-meta';

const TZ = 'America/Chicago';
const ENV = rowEnvFor({ timezone: TZ, cityName: 'Chicago' }, new Date('2026-12-26T18:00:00Z'));
const item = (title: string, venueName: string, localDate: string, localTime: string, segment: string | null = 'Music', genre: string | null = null, more: Partial<TicketmasterEvent> = {}): TicketmasterFeedItem => ({
  sourceKind: 'ticketmaster', occurs_at: new Date(`${localDate}T${localTime}-06:00`).toISOString().replace('.000Z', 'Z'),
  ticketmasterEvent: { id: `${title}${localDate}${localTime}`, title, venueName, venueId: venueName, localDate, localTime, segment, genre, ticketUrl: 'https://www.ticketmaster.com/x', ...more } as TicketmasterEvent,
});
const row = (i: TicketmasterFeedItem) => { const r = rowFromTicketmaster(i, ENV); return [r.time, r.extra]; };

describe('what is a concert', () => {
  const group = (i: TicketmasterFeedItem) => musicGroup(i, TZ);
  it("as on /gigs/: a DJ night by its title, and dance music from late evening, is a club night; earlier it is a concert", () => {
    expect(group(item('Mindchatter (DJ Set)', 'Outset', '2026-12-30', '22:00:00'))).toBe('Clubs & late');
    expect(group(item('Green Velvet (18+ Event)', 'Radius - Chicago', '2026-12-26', '22:00:00', 'Music', 'Dance/Electronic'))).toBe('Clubs & late');
    expect(group(item('R&B ONLY LIVE - Chicago, IL', 'House of Blues Chicago', '2026-12-31', '20:00:00', 'Music', 'Dance/Electronic'))).toBe('Live music'); // EDGE: the genre
  });
  it("a club's own calendar has said it: records at 7:30 PM are no concert; no theater, comedy, game or drive-in film", () => {
    expect(group(item('Both Sides Now: A CHIRP Vinyl Listening Bar', 'Schubas', '2027-01-06', '19:30:00', 'Music', 'Dance/Electronic', { club: true }))).toBe('Clubs & late');
    expect(group(item('Righteous Rooster Organ Trio', 'Green Mill', '2026-12-27', '00:30:00', 'Music', null, { club: true }))).toBe('Live music');
    for (const [i, g] of [[item('The Sound of Music (Chicago)', 'Cadillac Palace', '2026-12-26', '19:30:00', 'Arts & Theatre', 'Theatre'), 'Theatre'], [item('Chicago Bulls vs. Detroit Pistons', 'United Center', '2026-12-26', '19:00:00', 'Sports', 'Basketball'), 'Sport'],
      [item('ChiTown Drive-In Presents - The Odyssey', 'ChiTown Movies', '2026-12-26', '19:45:00', null), 'Film']] as const) expect(group(i)).toBe(g);
  });
  it("Chicago's own rules: Radius from 10 PM is a club night; no genre at City Winery is a concert, elsewhere it is not; \"DJs\" is \"DJ\"", () => {
    const rules = ALL_CONFIGS.find((c) => c.townId === 'chicago_il')!.liveMusicPage;
    const g = (...a: Parameters<typeof item>) => musicGroup(item(...a), TZ, rules);
    expect(g('Green Velvet (18+ Event)', 'Radius - Chicago', '2026-12-26', '22:00:00')).toBe('Clubs & late');
    expect(g('D.O.D. (Ages 18 & Over w/ Valid Government ID)', 'Radius - Chicago', '2026-12-31', '21:00:00')).toBe('Live music');
    expect(g('PureSoul', 'City Winery - Chicago', '2026-12-27', '19:00:00', 'Undefined')).toBe('Live music');
    expect(g('Jason Ladanye', 'City Winery - Chicago', '2027-06-03', '19:30:00', 'Arts & Theatre', 'Magic & Illusion')).toBe('Comedy & shows');
    expect(g('Stand-up Comedy Night', 'City Winery - Chicago', '2026-12-27', '19:00:00', 'Undefined')).toBe('Comedy & shows'); // EDGE: only the title changed
    expect(g('Roy Davis Jr - Ages 21+', 'Ramova Theatre', '2026-12-31', '20:00:00', 'Undefined')).toBeNull();
    expect(g('Old Gold presents: The Glamorous Life III feat. Good Girls DJs (30+)', 'Three Top Lounge', '2026-12-27', '19:00:00', 'Music', 'Dance/Electronic')).toBe('Clubs & late');
  });
  it("the title is the owner's", () => expect(liveMusicTitle('Chicago')).toBe('Live Music in Chicago Tonight & This Week'));
});

describe('games on /today/ and /events/', () => {
  const games = [item('Chicago Wolves V Rockford Icehogs', 'Allstate Arena', '2027-01-06', '19:00:00', 'Sports'), item('Chicago Wolves V Rockford Icehogs', 'Allstate Arena', '2027-01-09', '19:00:00', 'Sports')];
  it('two dates are two rows with their times, and neither is a series', () => {
    const g = groupRepeatSlots(games);
    expect(g.map(row)).toEqual([['7 PM', []], ['7 PM', []]]);
    expect(buildEntries(g, TZ).map((e) => e.occ.length)).toEqual([1, 1]);
  });
  it('the same game sold twice for one day is one row', () => {
    const twice = [item('Chicago Bulls vs. Detroit Pistons', 'United Center', '2026-12-26', '19:00:00', 'Sports'), item('Chicago Bulls vs. Detroit Pistons', 'United Center', '2026-12-26', '19:00:00', 'Sports', 'Basketball', { id: 'b' })]; // EDGE: a second id
    expect(buildEntries(groupRepeatSlots(twice), TZ)).toHaveLength(1);
  });
});

describe('a show on several dates', () => {
  const nutcracker = ['2026-12-26T14:00:00', '2026-12-26T19:00:00', '2026-12-27T13:00:00'].map((t) => item('Joffrey Ballet w/ The Nutcracker', 'Civic Opera House', t.slice(0, 10), t.slice(11), 'Arts & Theatre', 'Dance'));
  it('says the times of the day; before and after 5 PM is one row, under Today until the evening show is over', () => {
    const [run] = groupRepeatSlots(nutcracker);
    expect(row(run)).toEqual(['2 PM & 7 PM', ['2 dates, Sat, Dec 26 – Sun, Dec 27']]);
    const e = { start: run.occurs_at!, end: itemEnd(run) };
    expect(['2026-12-26T18:00:00Z', '2026-12-27T00:30:00Z', '2026-12-27T04:30:00Z'].map((n) => bucketOf(e, new Date(n), TZ))).toEqual(['today', 'today', null]);
  });
  it('two shows on one day are just their times', () => {
    const brunch = ['10:00:00', '12:30:00'].map((t) => item('World Famous Gospel Brunch at House of Blues (CHI)', 'House of Blues Chicago', '2026-12-27', t));
    expect(groupRepeatSlots(brunch).map(row)).toEqual([['10 AM & 12:30 PM', []]]);
  });
});

it('Whethan at Navy Pier is sold out on the listing itself, on that night only', () => {
  const [eve, other] = withKnownSoldOut([item('Whethan', 'Navy Pier', '2026-12-31', '19:00:00'), item('Whethan', 'Navy Pier', '2027-01-01', '19:00:00')], 'chicago_il'); // EDGE: the second date
  expect([row(eve)[1], row(other)[1]]).toEqual([['Sold out'], []]);
  expect(slotsOn([eve], '2026-12-31', 17, TZ)).toHaveLength(1);
});
