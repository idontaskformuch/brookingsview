/** Chicago's club calendars on the pages (owner 26 Dec 2026). Rows: evening_register_entries as written that day; the Ticketmaster listing is Lincoln Hall's
 *  own of 31 Jan. QA data.club-calendars. */
import { describe, expect, it } from 'vitest';
import { creditedClubs, withClubShows, type ClubRow } from './club-shows';
import { slotsOn } from './city-days';
import { buildEntries } from './event-entries';
import { buildEventsView } from './event-day-view';
import { rowEnvFor, rowFromTicketmaster } from './event-row';
import { bucketOf } from './local-day';
import { clubVenues } from './register-venues';
import { buildTicketmasterEventJsonLd } from './ticketmaster-jsonld';
import { groupRepeatSlots, type TicketmasterFeedItem } from './ticketmaster';
import { dropEnded } from './whats-on';
import { featuredIndex } from './day-digest';
import { withVenuePoints } from './ticketmaster';
import { areaOfPlace } from './areas';
import { townGeo } from './place-locality';
import { ALL_CONFIGS } from './site-config';

const CHICAGO = ALL_CONFIGS.find((c) => c.townId === 'chicago_il')!;

const TZ = 'America/Chicago';
const NOW = new Date('2026-12-26T18:00:00Z');
const TOWN = { cityName: 'Chicago', stateCode: 'IL', timezone: TZ, center: { latitude: 41.8372, longitude: -87.686 } };
const ENV = rowEnvFor({ timezone: TZ, cityName: 'Chicago' }, NOW);
const row = (venueId: string, title: string, day: string, times: string[], more: Partial<ClubRow> = {}): ClubRow => (
  { id: Number(day.replaceAll('-', '')) + title.length, venueId, title, day, times, group: 'Live music', url: 'https://greenmilljazz.com/calendar/', soldOut: false, ...more });
const ROOSTER = ['2026-12-26', '2027-01-02'].map((d) => row('green-mill', 'RIGHTEOUS ROOSTER ORGAN TRIO', d, ['24:30']));
const LUCHS = row('andys-jazz-club', 'Hans Luchs', '2026-12-26', ['18:00', '20:15', '22:30']);
const RUSH = [row('buddy-guys-legends', 'BUDDY GUY WITH BOBBY RUSH', '2027-01-07', ['19:30']), row('buddy-guys-legends', 'BUDDY GUY WITH BOBBY RUSH', '2027-01-08', ['20:30'], { soldOut: true })];
const shows = (rows: ClubRow[], tm: TicketmasterFeedItem[] = [], now = NOW) => withClubShows(tm, rows, clubVenues('chicago_il'), TOWN, now);
const time = (i: TicketmasterFeedItem) => rowFromTicketmaster(i, ENV).time;

describe('a set after midnight', () => {
  const items = shows([...ROOSTER, LUCHS]);
  it('is on the evening it is listed under, at its real instant, and not in the daytime of any date', () => {
    const [late] = items;
    expect(late.occurs_at).toBe('2026-12-27T06:30:00Z'); // 12:30 AM on Sunday
    expect(slotsOn(items, '2026-12-26', 17, TZ).map((i) => [i.ticketmasterEvent.title, time(i)])).toEqual([['Righteous Rooster Organ Trio', '12:30 AM'], ['Hans Luchs', '6 PM, 8:15 PM & 10:30 PM']]);
    expect(slotsOn(items, '2026-12-26', 0, TZ, 17)).toEqual([]);
    expect(slotsOn(items, '2026-12-27', 0, TZ)).toEqual([]);
  });
  it('comes last that evening on /events/ and /tonight/, and its run names Saturdays', () => {
    const view = buildEventsView(buildEntries(groupRepeatSlots(items), TZ), { now: NOW, timezone: TZ, gb: false, facts: (i) => ({ title: (i as TicketmasterFeedItem).ticketmasterEvent.title, venue: 'x', area: null, free: false, kids: false }) });
    expect(view.days[0].rows.map((r) => r.title)).toEqual(['Hans Luchs', 'Righteous Rooster Organ Trio']);
    expect(view.days[0].rows.every((r) => r.tonight)).toBe(true);
    expect(rowFromTicketmaster(groupRepeatSlots(items)[0], ENV).extra).toEqual(['2 dates, Sat, Dec 26 – Sat, Jan 2, 2027']);
  });
  it('/today/ has it under Tonight, also just after midnight, and then no more', () => {
    const e = { start: '2026-12-27T06:30:00Z', end: '2026-12-27T09:30:00Z', evening: '2026-12-26' };
    expect(['2026-12-25T18:00:00Z', '2026-12-26T18:00:00Z', '2026-12-27T06:15:00Z', '2026-12-27T10:00:00Z'].map((n) => bucketOf(e, new Date(n), TZ))).toEqual(['tomorrow', 'tonight', 'tonight', null]);
  });
});

describe('an evening with several sets', () => {
  it('stays on every list until its last set is over', () => {
    const at9 = new Date('2026-12-27T03:00:00Z'), after = new Date('2026-12-27T08:00:00Z');
    expect(dropEnded(shows([LUCHS], [], at9), at9)).toHaveLength(1);
    expect(shows([LUCHS], [], after)).toEqual([]);
  });
});

describe('what a row says about tickets', () => {
  it('"Sold out" for the date the club says it of, and nothing about the other', () => {
    expect(groupRepeatSlots(shows(RUSH)).map((i) => [i.ticketmasterEvent.localDate, rowFromTicketmaster(i, ENV).extra])).toEqual([['2027-01-07', []], ['2027-01-08', ['Sold out']]]);
  });
  it('never an offer in JSON-LD, and the instant after midnight', () => {
    const ld = buildTicketmasterEventJsonLd(shows(ROOSTER)[0], 'https://thechicagoview.com/whats-on/')!;
    expect(ld.startDate).toBe('2026-12-27T06:30:00Z');
    expect(JSON.stringify(ld)).not.toMatch(/offers|InStock|availability/);
  });
  it("a sold-out show is never the day's card (Mr. Dave Baby Rave, 31 Dec); with no other one-off there is no card", () => {
    const rave = { href: 'https://lh-st.com/shows/12-31-2026-mr-dave-baby-rave/', extra: ['Sold out'], start: '2026-12-31T17:00:00Z', end: null };
    const second = { href: 'https://www.secondcity.com/show-finder', extra: [], start: '2026-12-31T21:00:00Z', end: null };
    const museum = { href: 'https://www.ticketmaster.com/x', extra: ['28 start times'], start: '2026-12-31T16:00:00Z', end: null, recurring: true };
    expect(featuredIndex([museum, rave, second])).toBe(2);
    expect(featuredIndex([museum, rave])).toBe(-1);
    expect(featuredIndex([museum, rave], (r) => r === rave)).toBe(-1);
  });
  it("the link is the club's page, not a ticket seller's", () => expect(rowFromTicketmaster(shows([LUCHS])[0], ENV).rel).toBe('noopener'));
});

describe('one show in both', () => {
  const minch = shows([row('lincoln-hall', 'Jake Minch', '2027-01-31', ['19:00'])])[0];
  const tm: TicketmasterFeedItem = { ...minch, ticketmasterEvent: { ...minch.ticketmasterEvent, id: 'tm', title: 'Jake Minch (18+ Event)', club: undefined, sets: undefined, ticketUrl: 'https://www.ticketmaster.com/event/x' } };
  it("is Ticketmaster's row with the ticket link", () => {
    const out = shows([row('lincoln-hall', 'Jake Minch', '2027-01-31', ['19:00'])], [tm]);
    expect(out.map((i) => [i.ticketmasterEvent.title, i.ticketmasterEvent.ticketUrl])).toEqual([['Jake Minch', 'https://www.ticketmaster.com/event/x']]);
  });
  it('another evening or another club keeps its row', () => {
    expect(shows([row('lincoln-hall', 'Jake Minch', '2027-02-01', ['19:00']), row('schubas', 'Jake Minch', '2027-01-31', ['19:00'])], [tm])).toHaveLength(3); // EDGE: date and house changed
  });
});

it("a night with a longer name is not a date of the shorter one (Rosa's, 30 Dec and 15 Jan)", () => {
  const rows = [row('rosas-lounge', 'Sheryl Youngblood Band: The Warm-Up – A Pre-NYE Blues Bash', '2026-12-30', ['21:30', '23:00']), row('rosas-lounge', 'Sheryl Youngblood Band', '2027-01-15', ['21:30', '23:00'])];
  expect(groupRepeatSlots(shows(rows)).map((i) => i.ticketmasterEvent.run)).toEqual([undefined, undefined]);
});

it('Subterranean has its own address and is in West Town, not where Lincoln Hall is', () => {
  const [sub, hall] = shows([row('subterranean', 'Gotts Street Park Presents: Somewhere Here Tour 2027 USA', '2027-04-08', ['20:00']), row('lincoln-hall', "Neptune's Core", '2026-12-29', ['20:00'])]);
  expect(sub.ticketmasterEvent.venueAddress).toBe('2011 W. North Ave.');
  expect(sub.ticketmasterEvent.venueLatitude).not.toBe(hall.ticketmasterEvent.venueLatitude);
});

it("a venue stands at its building, not in the middle of its postcode (Ticketmaster's rows of 26 Dec, the seven venues that stood wrong)", () => {
  // Ticketmaster's own address and point for each.
  const at = (venueAddress: string, venueLatitude: number, venueLongitude: number): TicketmasterFeedItem => { const i = shows([LUCHS])[0]; return { ...i, ticketmasterEvent: { ...i.ticketmasterEvent, venueAddress, venueLatitude, venueLongitude } }; };
  const points = CHICAGO.ticketmaster!.venuePoints!;
  const got = withVenuePoints([at('640 West Cermak Rd', 41.8466, -87.625999), at('3520 S. Halsted St', 41.812099, -87.654198), at('200 E Cermak Road', 41.853079, -87.62201),
    at('1032 W Sheridan Rd', 41.991001, -87.665398), at('1410 S. Museum Campus Drive', 41.8699, -87.625198), at('2011 North Ave', 41.920898, -87.702003), at('2100 W. Belmont', 41.946602, -87.702698), at('4120 W Diversey Ave', 41.919998, -87.756203)], points);
  const area = (i: TicketmasterFeedItem) => areaOfPlace({ town: 'Chicago', lat: i.ticketmasterEvent.venueLatitude, lon: i.ticketmasterEvent.venueLongitude }, CHICAGO.areas!, townGeo(CHICAGO))?.name;
  expect(got.map(area)).toEqual(['Lower West Side', 'Bridgeport', 'Near South Side', 'Rogers Park', 'Near South Side', 'West Town', 'North Center', 'Avondale']);
});

it("Ticketmaster's age note in a title does not make one show two (Portugal. The Man, Metro, 13 Jan)", () => {
  // Ticketmaster's listing Z7r9jZ1AA7tPO and Metro's own row, as read 26 Dec 2026
  const [base] = shows([row('metro', 'x', '2027-01-13', ['20:00'])]);
  const tm = { ...base, ticketmasterEvent: { ...base.ticketmasterEvent, id: 'Z7r9jZ1AA7tPO', title: 'Portugal the Man (18 and Over)', venueName: 'Metro', club: undefined, sets: undefined, ticketUrl: 'https://www.ticketmaster.com/event/Z7r9jZ1AA7tPO' } } as TicketmasterFeedItem;
  const metro = row('metro', 'Portugal. The Man: In the Mountain In The Cloud – 15 Year Anniversary Tour', '2027-01-13', ['20:00'], { soldOut: true });
  const got = shows([metro], [tm]);
  expect(got.map((i) => [i.ticketmasterEvent.title, i.ticketmasterEvent.soldOut, i.ticketmasterEvent.ticketUrl])).toEqual([['Portugal the Man', true, 'https://www.ticketmaster.com/event/Z7r9jZ1AA7tPO']]);
});

describe('the clubs named as sources (owner 30 Dec 2026)', () => {
  const venues = clubVenues('chicago_il');
  it("leaves out Rosa's Lounge while its calendar gives no rows, and names it again with one", () => {
    const rest = venues.filter((v) => v.venue_id !== 'rosas-lounge').map((v) => row(v.venue_id, 'Hans Luchs', '2026-12-26', ['18:00'])); // venue changed
    expect(creditedClubs(venues, rest)).not.toContain("Rosa's Lounge");
    expect(creditedClubs(venues, rest)).toEqual(expect.arrayContaining(['Green Mill', 'Metro'].map((n) => venues.find((v) => v.name.includes(n))!.name)));
    expect(creditedClubs(venues, [...rest, row('rosas-lounge', 'Sheryl Youngblood Band', '2027-01-15', ['21:30', '23:00'])])).toContain("Rosa's Lounge");
  });
  it('names no club when no calendar could be read, and never one read out of another venue\'s list', () => {
    expect(creditedClubs(venues, [])).toEqual([]);
    const other = venues.find((v) => v.calendar_of)!;
    expect(creditedClubs(venues, [row(other.venue_id, 'Hans Luchs', '2026-12-26', ['18:00'])])).toEqual([]);
  });
});
