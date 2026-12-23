import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { ageLabel, driveLabel, driveMinutes, buildEveningEntries, registerEntries, registerRuleNamesDate, registerRuleSupported, settleGroup, groupForTicketmaster, groupForTitle, toThresholdItems, type RegisterRow } from './evening-items';
import { evaluateEveningThreshold } from './evening-threshold';
import { registerDatesConfirmHolidays } from './register-venues';
import type { FeedItem } from './events';
import type { Story } from './db';
import type { TicketmasterFeedItem } from './ticketmaster';

const TZ = 'Europe/London';
const NOW = new Date('2026-10-28T14:00:00Z');
const OPTS = { now: NOW, timezone: TZ, checked: '2026-10-28', cityName: 'Glasgow' };

function own(title: string, occurs_at: string | null, extra: Partial<Story> = {}): FeedItem {
  const story = { id: 1, title, slug: title.toLowerCase().replace(/\W+/g, '-'), body: '', source_type: 'event', source_url: null, occurs_at,
    published_at: '2026-10-01T00:00:00Z', generated_by: 'scraper', byline: null, image_path: null, image_alt: null, rating: null, ingredients: null, instructions: null,
    venue_raw: 'The Pub', ...extra } as Story;
  return { sourceKind: 'story', occurs_at, story };
}

function tm(id: string, title: string, occurs_at: string | null, miles: number | null, segment = 'Music', genre = 'Rock'): TicketmasterFeedItem {
  return { sourceKind: 'ticketmaster', occurs_at, ticketmasterEvent: { id, title, attractionId: null, venueId: 'v1', venueName: 'The Hydro', venueLatitude: null,
    venueLongitude: null, venueAddress: null, venueCity: null, venueStateCode: null, venuePostalCode: null, venueDistanceMiles: miles, ticketUrl: 'https://tm/x',
    imageUrl: null, imageWidth: null, imageHeight: null, priceRangeText: null, priceMin: null, priceMax: null, priceCurrency: null, segment, genre } };
}

describe('groupForTitle', () => {
  it('maps keywords to groups, quiz before comedy', () => {
    expect(groupForTitle('Tuesday Pub Quiz')).toBe('Quiz & pub nights');
    expect(groupForTitle('Comedy Quiz Night')).toBe('Quiz & pub nights');
    expect(groupForTitle('Stand-up Showcase')).toBe('Comedy & shows');
    expect(groupForTitle('Open Mic Night')).toBe('Live music');
    expect(groupForTitle('Saturday Club Night')).toBe('Clubs & late');
    expect(groupForTitle('Rovers vs Celtic')).toBe('Sport');
    expect(groupForTitle('Knitting group')).toBeNull();
  });
});

describe('groupForTicketmaster', () => {
  it('uses the source classification', () => {
    expect(groupForTicketmaster('Music', 'Rock')).toBe('Live music');
    expect(groupForTicketmaster('Music', 'Dance/Electronic')).toBe('Clubs & late');
    expect(groupForTicketmaster('Arts & Theatre', 'Comedy')).toBe('Comedy & shows');
    expect(groupForTicketmaster('Miscellaneous', null)).toBeNull();
    expect(groupForTicketmaster(null, null)).toBeNull();
  });
});

describe('ageLabel', () => {
  it('reads only the audience field', () => {
    expect(ageLabel('18+')).toBe('18+');
    expect(ageLabel('Over 18s only')).toBe('18+');
    expect(ageLabel('All ages welcome')).toBe('All ages');
    expect(ageLabel('Ages 8-12')).toBeNull();
    expect(ageLabel(null)).toBeNull();
  });
});

describe('buildEveningEntries', () => {
  it('drops ended items, undated items and away-shows; adds labels, links and checked date', () => {
    const entries = buildEveningEntries({
      ...OPTS,
      feed: [
        own('Pub Quiz', '2026-10-28T19:30:00Z', { meta: { audience: '18+' } }),
        own('Old Gig', '2026-10-28T10:00:00Z'),
        own('No time', null),
        own('Open Mic', '2026-10-29T19:00:00Z'),
      ],
      ticketmaster: [tm('a', 'Big Band', '2026-10-30T19:00:00Z', 1), tm('b', 'Away Show', '2026-10-30T19:00:00Z', 40), tm('c', 'No distance', '2026-10-30T19:00:00Z', null)],
      isFree: (i) => i.sourceKind === 'story' && i.story.title === 'Open Mic',
    });
    expect(entries.map((e) => e.title)).toEqual(['Pub Quiz', 'Open Mic', 'Big Band']);
    expect(entries[0]).toMatchObject({ group: 'Quiz & pub nights', labels: ['18+'], href: '/s/pub-quiz/', source: 'own', checked: '2026-10-28' });
    expect(entries[1].labels).toEqual(['Free']);
    expect(entries[2]).toMatchObject({ group: 'Live music', source: 'ticketmaster', href: 'https://tm/x' }); // the ticket page (SPEC Fas 13a)
  });

  it('counts the same title, venue and start once; a wider radius admits regional shows', () => {
    const dup = own('Pub Quiz', '2026-10-28T19:30:00Z');
    const entries = buildEveningEntries({ ...OPTS, feed: [dup, dup], ticketmaster: [tm('b', 'Away Show', '2026-10-30T19:00:00Z', 40)], ticketmasterMaxMiles: 50 });
    expect(entries.map((e) => e.title)).toEqual(['Pub Quiz', 'Away Show']);
  });

  it('keeps an event that has started but not ended', () => {
    const entries = buildEveningEntries({ ...OPTS, feed: [own('Late Gig', '2026-10-28T13:00:00Z', { ends_at: '2026-10-28T16:00:00Z' })] });
    expect(entries).toHaveLength(1);
  });
});

describe('toThresholdItems', () => {
  it('feeds the threshold engine; Free never makes a group', () => {
    const feed = Array.from({ length: 14 }, (_, d) => Array.from({ length: 10 }, (_, i) =>
      own(`Library talk ${d}-${i}`, new Date(Date.UTC(2026, 9, 29 + d, 19, i)).toISOString()))).flat();
    const entries = buildEveningEntries({ ...OPTS, feed, isFree: () => true });
    const v = evaluateEveningThreshold({ items: toThresholdItems(entries), now: NOW, timezone: TZ });
    expect(v.medianItems).toBe(10);
    expect(v.medianGroups).toBe(0);
    expect(v.indexable).toBe(false);
    expect(v.reason).toBe('below-groups');
  });
});

describe('Ticketmaster sport', () => {
  const sport = tm('s', 'Rovers v United', '2026-10-30T19:45:00Z', 2, 'Sports', 'Football');
  it('counts as Sport where the town has no sport source of its own', () => {
    const [e] = buildEveningEntries({ ...OPTS, feed: [], ticketmaster: [sport], includeTicketmasterSports: true });
    expect(e).toMatchObject({ title: 'Rovers v United', group: 'Sport' });
  });
  it('is left out where it would duplicate the town own sport feed (Brookings)', () => {
    expect(buildEveningEntries({ ...OPTS, feed: [], ticketmaster: [sport] })).toEqual([]);
    expect(buildEveningEntries({ ...OPTS, feed: [], ticketmaster: [sport], includeTicketmasterSports: false })).toEqual([]);
  });
});

describe('drive time outside the town', () => {
  it('is an estimate with "about", rounded to 5 minutes', () => {
    expect(driveMinutes(35) % 5).toBe(0);
    expect(driveMinutes(35)).toBeGreaterThan(driveMinutes(12));
    expect(driveLabel(driveMinutes(35))).toMatch(/^about \d+ min drive$/);
    expect(driveLabel(null)).toBeNull();
  });
  it('is set on rows beyond the town and null inside it', () => {
    const entries = buildEveningEntries({ ...OPTS, feed: [], ticketmaster: [tm('a', 'In Town', '2026-10-30T19:00:00Z', 1), tm('b', 'Out Of Town', '2026-10-30T20:00:00Z', 12)], ticketmasterMaxMiles: 15 });
    expect(entries.find((e) => e.title === 'In Town')!.driveMinutes).toBeNull();
    const out = entries.find((e) => e.title === 'Out Of Town')!;
    expect(out.distanceMiles).toBe(12);
    expect(out.driveMinutes).toBe(driveMinutes(12));
  });
  it('honours maxMiles per town (Glasgow 15 drops a 20-mile show, Broomfield 20 keeps it)', () => {
    const far = tm('c', 'Twenty Miles', '2026-10-30T19:00:00Z', 20);
    expect(buildEveningEntries({ ...OPTS, feed: [], ticketmaster: [far], ticketmasterMaxMiles: 15 })).toEqual([]);
    expect(buildEveningEntries({ ...OPTS, feed: [], ticketmaster: [far], ticketmasterMaxMiles: 20 })).toHaveLength(1);
  });
});

describe('the same show from two sources', () => {
  it('is one row: same start, one title contains the other; the shorter title wins and labels merge', () => {
    const entries = buildEveningEntries({
      ...OPTS,
      feed: [own('DF Concerts Presents: NOAHFINNCE', '2026-10-29T19:00:00Z', { meta: { audience: '18+' } })],
      ticketmaster: [tm('n', 'NOAHFINNCE', '2026-10-29T19:00:00Z', 1)],
    });
    expect(entries).toHaveLength(1);
    // Fas 2 (owner 2026-11-20, second decision): a one-word title in capitals is re-cased too ("NOAHFINNCE" -> "Noahfinnce").
    expect(entries[0]).toMatchObject({ title: 'Noahfinnce', source: 'ticketmaster', labels: ['18+'] });
  });
  it('keeps different shows at the same time apart', () => {
    const entries = buildEveningEntries({ ...OPTS, feed: [own('Pub Quiz', '2026-10-29T19:00:00Z')], ticketmaster: [tm('n', 'Big Band', '2026-10-29T19:00:00Z', 1)] });
    expect(entries).toHaveLength(2);
  });
});

describe('registerEntries (curated venue register)', () => {
  const rows = (over: Partial<import('./evening-items').RegisterRow>[]) => over.map((o) => ({
    venueName: 'The Stand', kind: 'recurring' as const, title: 'Comedy Night', weekdays: [2], onDate: null, times: ['20:00'], price: null, age: null,
    defaultGroup: 'Comedy & shows', sourceUrl: 'https://venue.example/whats-on', lastConfirmedAt: '2026-10-27T11:00:00Z', ...o,
  }));
  // 2026-10-28 is a Wednesday: the next Tuesday is 2026-11-03, then 11-10 (14-day horizon ends 11-11).
  it('expands a weekly rule to the evenings inside the horizon, in local time (GMT in November)', () => {
    const out = registerEntries(rows([{}]), { ...OPTS, feed: [] });
    expect(out.map((e: { start: string }) => e.start)).toEqual(['2026-11-03T20:00:00.000Z', '2026-11-10T20:00:00.000Z']);
    expect(out[0]).toMatchObject({ source: 'register', group: 'Comedy & shows', venue: 'The Stand', href: 'https://venue.example/whats-on', checked: '2026-10-27' });
  });
  it('local time follows daylight saving: a 20:00 show on 2026-10-22 (BST, ends 25 Oct) starts 19:00Z', () => {
    const out = registerEntries(rows([{ kind: 'dated', weekdays: [], onDate: '2026-10-22' }]), { ...OPTS, feed: [], now: new Date('2026-10-20T12:00:00Z') });
    expect(out.map((e: { start: string }) => e.start)).toEqual(['2026-10-22T19:00:00.000Z']);
  });
  it('drops stale rules: dated after 7 days, recurring after 35', () => {
    expect(registerEntries(rows([{ kind: 'dated', weekdays: [], onDate: '2026-10-28', lastConfirmedAt: '2026-10-20T11:00:00Z' }]), { ...OPTS, feed: [] })).toHaveLength(0);
    expect(registerEntries(rows([{ lastConfirmedAt: '2026-09-20T11:00:00Z' }]), { ...OPTS, feed: [] })).toHaveLength(0);
    expect(registerEntries(rows([{ lastConfirmedAt: '2026-09-25T11:00:00Z' }]), { ...OPTS, feed: [] }).length).toBeGreaterThan(0);
  });
  it('one row per film and night with every time, labels from price and age, title keyword beats the venue default', () => {
    const [e] = registerEntries(rows([{ kind: 'dated', weekdays: [], onDate: '2026-10-29', title: 'Pub Quiz', times: ['18:30', '20:45'], price: 'Free', age: '18+' }]), { ...OPTS, feed: [] });
    expect(e.start).toBe('2026-10-29T18:30:00.000Z');
    expect(e.laterStarts).toEqual(['2026-10-29T20:45:00.000Z']);
    expect(e.labels).toEqual(['Free', '18+']);
    expect(e.group).toBe('Quiz & pub nights');
  });
  it('feeds the build and dedups against Ticketmaster at the same start', () => {
    const out = buildEveningEntries({ ...OPTS, feed: [], ticketmaster: [tm('t1', 'Comedy Night', '2026-11-03T20:00:00Z', 0.5, 'Arts & Theatre', 'Comedy')],
      register: rows([{}]) });
    expect(out.filter((e) => e.start === '2026-11-03T20:00:00.000Z')).toHaveLength(1);
    expect(out).toHaveLength(2);
  });
});


describe('Ticketmaster groups from their own classification', () => {
  it('maps segment and genre, family first, unclassified events by title', () => {
    expect(groupForTicketmaster('Miscellaneous', 'Family')).toBe('Family');
    expect(groupForTicketmaster('Arts & Theatre', "Children's Theatre")).toBe('Family');
    expect(groupForTicketmaster('Arts & Theatre', 'Comedy')).toBe('Comedy & shows');
    expect(groupForTicketmaster('Film', 'Drama')).toBe('Film');
    expect(groupForTicketmaster('Miscellaneous', 'Fairs & Festivals')).toBe('Festivals & fairs');
    expect(groupForTicketmaster('Miscellaneous', 'Hobby/Special Interest Expos')).toBe('Festivals & fairs');
    expect(groupForTicketmaster('Miscellaneous', 'Undefined')).toBeNull();
    expect(groupForTicketmaster('Undefined', null, 'PCL Presents: Goldie Boutilier')).toBe('Live music');
    expect(groupForTicketmaster('Undefined', null, "Stella's Christmas Cabaret")).toBe('Comedy & shows');
    expect(groupForTicketmaster('Undefined', null, 'Hogmanay in Main Bar')).toBeNull();
    expect(groupForTicketmaster(undefined, undefined, 'Quiz Night')).toBe('Quiz & pub nights');
  });
});

describe('settleGroup: "Clubs & late" only for late starts or club words', () => {
  it('Essy Sparrow at 19:00 is Live music, at 22:30 a club night; club words keep it early', () => {
    expect(settleGroup('Clubs & late', 'Essy Sparrow', '2026-11-05T19:00:00Z', TZ)).toBe('Live music');
    expect(settleGroup('Clubs & late', 'Essy Sparrow', '2026-11-05T22:30:00Z', TZ)).toBe('Clubs & late');
    expect(settleGroup('Clubs & late', 'Friday Club Night', '2026-11-05T19:00:00Z', TZ)).toBe('Clubs & late');
    expect(settleGroup('Clubs & late', 'FLY with DJ Tommy', '2026-11-05T20:00:00Z', TZ)).toBe('Clubs & late');
    expect(settleGroup('Comedy & shows', 'Anything', '2026-11-05T19:00:00Z', TZ)).toBe('Comedy & shows');
    expect(settleGroup(null, 'Anything', '2026-11-05T23:00:00Z', TZ)).toBeNull();
  });
  it('applies to register rows (SWG3 default) and Ticketmaster dance events', () => {
    const row = { venueName: 'SWG3', kind: 'dated' as const, title: 'Essy Sparrow', weekdays: [], onDate: '2026-10-29', times: ['19:00'], price: null, age: null,
      defaultGroup: 'Clubs & late', sourceUrl: 'https://swg3.tv/', lastConfirmedAt: '2026-10-27T11:00:00Z' };
    expect(registerEntries([row], { ...OPTS, feed: [] })[0].group).toBe('Live music');
    expect(registerEntries([{ ...row, times: ['22:30'] }], { ...OPTS, feed: [] })[0].group).toBe('Clubs & late');
    const dance = buildEveningEntries({ ...OPTS, feed: [], ticketmaster: [tm('d1', 'Warehouse Project', '2026-10-29T19:30:00Z', 1, 'Music', 'Dance/Electronic')] });
    expect(dance[0].group).toBe('Live music');
  });
});

describe('display names (owner 2026-10-29)', () => {
  it('a title in capitals is re-cased and the venue gets its canonical spelling', () => {
    const e = buildEveningEntries({
      feed: [], now: new Date('2026-10-29T10:00:00Z'), timezone: 'Europe/London', checked: '2026-10-29', cityName: 'Glasgow', townId: 'glasgow',
      ticketmaster: [{
        sourceKind: 'ticketmaster', occurs_at: '2026-10-29T20:00:00Z',
        ticketmasterEvent: { id: 'o', title: 'MAMA TERRA', venueName: 'Oran Mor', venueDistanceMiles: 0.5, segment: 'Music', genre: 'Rock', imageUrl: null },
      } as never],
    });
    expect(e[0]).toMatchObject({ title: 'Mama Terra', venue: 'Òran Mór' });
  });
});

// Broomfield register rows as the job would store them from the pages fetched 2026-11-13 (.claude/evidence/venues-2026-11/broomfield,
// feeds-2026-11/broomfield): Rails End "1st & 3rd Monday from 6:00-9:00PM", 4 Noses "TRIVIA EVERY MONDAY 6:30PM-8:30PM Nov 1 to Nov 24".
describe('registerEntries: weeks of the month and an end date (migration 071, owner 2026-11-13)', () => {
  const BF = { ...OPTS, feed: [], timezone: 'America/Denver', cityName: 'Broomfield', now: new Date('2026-11-13T18:00:00Z') };
  const row = (o: Partial<import('./evening-items').RegisterRow>) => ({
    venueName: 'Rails End Beer Company', kind: 'recurring' as const, title: 'Open Jam', weekdays: [1], onDate: null, times: ['18:00'], price: null, age: null,
    defaultGroup: 'Live music', sourceUrl: 'https://railsendbeerco.com/live-music/', lastConfirmedAt: '2026-11-13T11:00:00Z', ...o,
  });
  it('1st & 3rd Monday: of the Mondays 16 and 23 Nov only the 16th (the 3rd Monday) is kept', () => {
    expect(registerEntries([row({ weeksOfMonth: [1, 3] })], BF).map((e: { start: string }) => e.start)).toEqual(['2026-11-17T01:00:00.000Z']);
    expect(registerEntries([row({})], BF)).toHaveLength(2); // every week, the rows stored before migration 071
  });
  it('no evenings after valid_until', () => {
    const trivia = row({ venueName: '4 Noses Brewing', title: 'Trivia', times: ['18:30'], validUntil: '2026-11-24' });
    expect(registerEntries([trivia], BF)).toHaveLength(2); // 16 and 23 Nov
    // the one changed field: valid_until
    expect(registerEntries([{ ...trivia, validUntil: '2026-11-20' }], BF)).toHaveLength(1);
  });
});

// Owner 4 dec p4: Farm House Collective (Riverside) gets its distance from its address (one OSM geocoder read, kept as a number in lib/own-venue-miles.ts).
// Real row: stories event-335160 (moreno_valley_ca), title, occurs_at and venue_raw ordagrant from the DB 2026-12-04.
describe('own rows at a listed out-of-town venue carry its distance', () => {
  const MV = { now: new Date('2026-12-04T22:00:00Z'), timezone: 'America/Los_Angeles', checked: '2026-12-04', cityName: 'Moreno Valley', townId: 'moreno_valley_ca' };
  const venue_raw = 'Farm House Collective, 1393 University Ave, Riverside, CA, 92507, United States';
  const yesterdays = own('Los Yesterdays & The McCharmlys', '2026-12-05T02:00:00Z', { slug: 'event-335160', venue_raw });
  it('Farm House Collective: 6.8 mi, with a drive time', () => {
    const [e] = buildEveningEntries({ ...MV, feed: [yesterdays] });
    expect(e.distanceMiles).toBe(6.8);
    expect(e.driveMinutes).toBe(driveMinutes(6.8));
  });
  it('an unlisted venue (the one changed field: venue_raw) and another town keep no distance', () => {
    const [other] = buildEveningEntries({ ...MV, feed: [{ ...yesterdays, story: { ...(yesterdays as { story: Story }).story, venue_raw: 'Moreno Valley Public Library' } } as FeedItem] });
    expect(other.distanceMiles).toBeNull();
    const [glasgow] = buildEveningEntries({ ...MV, townId: 'glasgow', feed: [yesterdays] });
    expect(glasgow.distanceMiles).toBeNull();
  });
});

describe('a weekly register rule is shown only when its evidence is the title\'s own line (owner 23 Dec 2026)', () => {
  // Rows of evening_register_entries, by id, as stored on 23 Dec 2026.
  const rec = (title: string, evidence: string) => registerRuleSupported({ kind: 'recurring', title, evidence });
  it('156 All Mouth, 158 The Saturday Show, 173 the Hogmanay ceilidh, 152 Wing Wednesday, 236 the sandwich: left out', () => {
    expect(rec('All Mouth: Queer Comedy', 'Starts:20:00 - 22:00 (listed under each day Nov 26-Jan 13)')).toBe(false);
    expect(rec('The Saturday Show', 'Starts:20:00 - 22:15 (listed under each day Nov 27-Jan 22)')).toBe(false);
    expect(rec("The Stand's Big Hogmanay Comedy Ceilidh", 'Thu 31 Dec 2026 / Starts:19:00 - 21:20')).toBe(false);
    expect(rec('Wing Wednesday', 'Happy Hour | 3-6pm & 10pm-Close (listed under each day Nov 25-Dec 1)')).toBe(false);
    expect(rec('$11 Turkey Bacon Sandwich', 'Tuesday December 1st / $2 Tuesday! $2 WELL drinks and Bud Light from 6:30p-2a')).toBe(false);
  });
  it('85 Happy Hour, 111 $2 Tuesday, 5 Trad Thursdays, 82 Open Mic Night, 176 the open mic: kept', () => {
    expect(rec('Happy Hour', 'Happy Hour | 3-6pm & 10pm-Close (listed under each day Dec 21-Dec 27)')).toBe(true);
    expect(rec('$2 Tuesday', 'Tuesday December 22nd / $2 Tuesday! $2 WELL drinks and Bud Light from 6:30p-2a')).toBe(true);
    expect(rec('Trad Thursdays', '11PM-2AM EVERY THURSDAY')).toBe(true);
    expect(rec('Open Mic Night', '3rd Thursday of every month / Thursday, Dec. 17th 6:00-10:00PM')).toBe(true);
    expect(rec("The Simply Sleazy's Open Mic", "Monday's 8-11pm")).toBe(true);
  });
  it('a dated row is not judged here (222 Poggle, confirmed on the show\'s own page)', () => {
    expect(registerRuleSupported({ kind: 'dated', title: "Poggle's Christmas Adventure", evidence: 'Mon 21 December 2026 / 5:00 pm' })).toBe(true);
  });
  it('every reader of the register goes through the filter: it sits in db.getEveningRegister', () => {
    expect(readFileSync(new URL('./db.ts', import.meta.url), 'utf8')).toMatch(/const shown = rows\.filter\(\(r\) => registerRuleSupported\(/);
  });
});

describe('a weekly register rule is not shown on the Christmas and New Year days unless its source names the date (owner 23 Dec 2026)', () => {
  // evening_register_entries rows 5 (Nice N Sleazy), 85 (The Old Man Bar) and 697 (The Stand), as stored on 23 Dec 2026.
  const base = { price: null, age: null, onDate: null, lastConfirmedAt: '2026-12-21T11:03:42Z' };
  const TRAD: RegisterRow = { ...base, venueName: 'Nice N Sleazy', kind: 'recurring', title: 'Trad Thursdays', weekdays: [4], times: ['23:00'],
    defaultGroup: 'Live music', sourceUrl: 'https://www.nicensleazy.com/events', evidence: '11PM-2AM EVERY THURSDAY' };
  const CEILIDH: RegisterRow = { ...base, lastConfirmedAt: '2026-12-23T16:34:48Z', venueName: 'The Stand Comedy Club', kind: 'dated', title: "The Stand's Big Hogmanay Comedy Ceilidh", weekdays: [], onDate: '2026-12-31',
    times: ['19:00'], defaultGroup: 'Comedy & shows', sourceUrl: 'https://www.thestand.co.uk/whats-on/glasgow', evidence: 'Thu 31 Dec 2026 / scheduleStarts:19:00 - 21:20' };
  const HAPPY: RegisterRow = { ...base, venueName: 'The Old Man Bar', kind: 'recurring', title: 'Happy Hour', weekdays: [1, 2, 3, 4, 5, 6, 7], times: ['22:00'],
    defaultGroup: 'Quiz & pub nights', sourceUrl: 'https://theoldmanbar.com/', evidence: 'Happy Hour | 3-6pm & 10pm-Close (listed under each day Dec 21-Dec 27)' };
  const days = (rows: RegisterRow[], now: string, timezone = 'Europe/London') => registerEntries(rows, { ...OPTS, feed: [], now: new Date(now), timezone }).map((e) => e.id.split('|').pop());
  it('Trad Thursdays: not on Dec 24 or Dec 31, on Jan 7 again', () => {
    expect(days([TRAD], '2026-12-24T09:00:00Z')).toEqual(['2027-01-07']);
  });
  it('a dated row on Dec 31 is still shown', () => {
    expect(days([CEILIDH, TRAD], '2026-12-24T09:00:00Z')).toEqual(['2026-12-31', '2027-01-07']);
  });
  it('a week the venue lists day by day names its dates (Dec 24-26), not the days after it (Dec 31-Jan 2)', () => {
    const out = days([HAPPY], '2026-12-23T19:00:00Z', 'America/Denver');
    expect(out).toEqual(expect.arrayContaining(['2026-12-24', '2026-12-25', '2026-12-26', '2026-12-30', '2027-01-03']));
    for (const d of ['2026-12-31', '2027-01-01', '2027-01-02']) expect(out).not.toContain(d);
  });
  it('a venue whose dates do not confirm holidays shows nothing on those days, dated or not (The Old Man Bar)', () => {
    const OLD_MAN = { datesConfirmHolidays: false };
    // The row as a run on Dec 28 would store it: the week listed day by day (only the span changed), or the day itself as a dated row.
    const read28 = { ...HAPPY, ...OLD_MAN, lastConfirmedAt: '2026-12-28T11:02:39Z', evidence: 'Happy Hour | 3-6pm & 10pm-Close (listed under each day Dec 28-Jan 3)' };
    const dated31: RegisterRow = { ...read28, kind: 'dated', weekdays: [], onDate: '2026-12-31', evidence: 'Thursday December 31st / Happy Hour | 3-6pm & 10pm-Close' };
    expect(days([dated31], '2026-12-28T19:00:00Z', 'America/Denver')).toEqual([]);
    const out = days([read28], '2026-12-28T19:00:00Z', 'America/Denver');
    for (const d of ['2026-12-31', '2027-01-01', '2027-01-02']) expect(out).not.toContain(d);
    expect(out).toEqual(expect.arrayContaining(['2026-12-30', '2027-01-03']));
    const now = days([{ ...HAPPY, ...OLD_MAN }], '2026-12-23T19:00:00Z', 'America/Denver');
    for (const d of ['2026-12-24', '2026-12-25', '2026-12-26']) expect(now).not.toContain(d);
    expect(days([CEILIDH], '2026-12-28T19:00:00Z')).toEqual(['2026-12-31']);
  });
  it('the setting: The Old Man Bar and Bambei (dates filled in by themselves), no other venue', () => {
    expect([registerDatesConfirmHolidays('broomfield_co', 'the-old-man'), registerDatesConfirmHolidays('broomfield_co', 'bambei')]).toEqual([false, false]);
    for (const v of ['four-noses', 'rails-end']) expect(registerDatesConfirmHolidays('broomfield_co', v)).toBe(true);
    for (const v of ['nice-n-sleazy', 'the-stand']) expect(registerDatesConfirmHolidays('glasgow', v)).toBe(true);
    expect(readFileSync(new URL('./db.ts', import.meta.url), 'utf8')).toContain('registerDatesConfirmHolidays(TOWN_ID, String(r.venue_id))');
  });
  it('a date in the line counts, another date does not (the Trad row, only the line changed)', () => {
    expect(registerRuleNamesDate('EVERY THURSDAY, INCLUDING 31ST DECEMBER', '2026-12-31')).toBe(true);
    expect(registerRuleNamesDate('Every Thursday, also Dec. 31', '2026-12-31')).toBe(true);
    expect(registerRuleNamesDate('Every Thursday, also Dec. 3', '2026-12-31')).toBe(false);
    expect(registerRuleNamesDate('Every Thursday from January 14th', '2027-01-01')).toBe(false);
    expect(registerRuleNamesDate('(listed under each day Dec 28-Jan 3)', '2027-01-01')).toBe(true);
  });
});
