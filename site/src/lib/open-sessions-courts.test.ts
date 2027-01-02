/** Manchester's pools, courts and netball (owner 2 Jan 2027, .claude/specs/manchester-svar-2jan.md). Netball: fixtures/netball-2027-01-02.json, real rows of
 *  England Netball's feed; the other sessions: fixtures/open-sessions-2027-01-01.json. */
import { readFileSync, readdirSync } from 'node:fs';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import netball from './fixtures/netball-2027-01-02.json';
import fixture from './fixtures/open-sessions-2027-01-01.json';
import { GREATER_MANCHESTER_SESSIONS as CONFIG } from '../config/open-sessions/greater_manchester.gb';
import { OPEN_SPORTS, courtsOf, openSports, sessionRows, sportRows, type SessionSource } from './open-sessions';

/** Wigan's own row of the session, as stored; the sentence with a person's telephone number left out. */
const OWN = {"id": "RPL2CWN11001026", "name": "Walking Netball", "text": "(16yrs+) A Be Well Sports session. A fun, social session suitable for all abilities.  Rediscover the joys of playing walking netball in a friendly, slow-paced and non-competitive way.", "times": [{"to": "12:00", "days": [2], "from": "11:00", "start": "2026-10-27"}], "venue": "Robin Park Leisure Centre", "prices": [["Adult", 4.5], ["Concession", 4.5], ["Senior", 4.5]], "category": "Sports Session"};
/** Leigh's Thursdays: Wigan's row, as stored without its sentence on contact, and England Netball's first three dates. */
const LEIGH_OWN = {"id": "LLC4WN10000126", "name": "Walking Netball", "text": "(16yrs+) A Be Well Sports session, ideal for anyone looking to return to a sport or looking to try something new!", "times": [{"to": "11:00", "days": [4], "from": "10:00", "start": "2027-01-07"}], "venue": "Leigh Leisure Centre", "prices": [["Adult", 4.5], ["Concession", 4.5], ["Senior", 4.5]], "category": "Sports Session"};
const LEIGH_NETBALL = [{"id": "261839", "name": "Walking Netball", "venue": "Leigh Sports Village", "postcode": "WN7 4JY", "start": "2027-01-07T11:00", "to": "12:00", "url": "https://engage.englandnetball.co.uk//SessionFinder/CourseDetails?qs=EaLtq%2b9fnlozC3lOvrnZFmWk5WH%2fC8pWkUK19w"}, {"id": "261840", "name": "Walking Netball", "venue": "Leigh Sports Village", "postcode": "WN7 4JY", "start": "2027-01-14T11:00", "to": "12:00", "url": "https://engage.englandnetball.co.uk//SessionFinder/CourseDetails?qs=EaLtq%2b9fnlozC3lOvrnZFmWk5WH%2fC8pWkUK19w"}, {"id": "261841", "name": "Walking Netball", "venue": "Leigh Sports Village", "postcode": "WN7 4JY", "start": "2027-01-21T11:00", "to": "12:00", "url": "https://engage.englandnetball.co.uk//SessionFinder/CourseDetails?qs=EaLtq%2b9fnlozC3lOvrnZFmWk5WH%2fC8pWkUK19w"}];
const TODAY = '2027-01-02';
const sources = [...fixture, ...netball] as unknown as SessionSource[];
const rows = sessionRows(sources, CONFIG, TODAY);
const sport = (slug: string) => OPEN_SPORTS.find((s) => s.slug === slug)!;
let page: typeof import('./open-sessions-page.gb');
beforeAll(async () => {
  vi.stubEnv('SITE_CITY', 'greater_manchester');
  vi.stubEnv('DATABASE_URL', 'postgresql://none:none@localhost/none');
  vi.resetModules();
  page = await import('./open-sessions-page.gb');
});
const text = (html: string) => html.replace(/<style>.*?<\/style>/s, '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
const section = (html: string, id: string) => html.split(`id="${id}"`)[1]?.split('</section>')[0] ?? '';

describe('netball', () => {
  const net = sportRows(rows, 'netball');
  it('is a session per weekday and hour, in the town its postcode says', () => {
    expect(net.map((r) => [r.venue.name, r.title, r.weekday, r.from, r.to, r.period]).sort()).toEqual([
      ['BeActive Urmston', 'Back to Netball', 3, '20:00', '21:00', 'until 31 Mar'],
      ['BeActive Urmston', 'Back to Netball', 4, '19:00', '20:00', 'until 25 Mar'],
      ['Denmark Road Sports Centre', 'Back to Netball', 1, '19:00', '20:30', 'until 15 Mar'],
      ['National Cycling Centre', 'Walking netball', 5, '10:00', '11:00', 'until 26 Mar'],
      ['Robin Park Leisure Centre', 'Walking netball', 2, '11:00', '11:00', 'until 23 Mar'],
      ['Woodhouse Park Lifestyle Centre', 'Back to Netball', 3, '20:00', '21:00', 'until 31 Mar'],
    ]);
  });
  it('has no price and never says free: the feed says £0, the text that one pays there', () => {
    expect(net.every((r) => r.price === null)).toBe(true);
    const html = page.openSportHtml(sport('netball'), net);
    expect(text(html)).not.toMatch(/£|\bfree\b/i);
    expect(page.openSportMeta(sport('netball'), net).title).toBe('Netball in Greater Manchester: days and times');
  });
  it('a session the feed gives no length has its start alone: Robin Park, 11:00 to 11:00', () => {
    const html = text(page.openSportHtml(sport('netball'), net));
    expect(html).toContain('Tue 11am · until 23 Mar');
    expect(html).not.toContain('11–11');
  });
  it('a session the centre lists itself is there once, with the centre\'s end and price', () => {
    const own = { source_id: 'wigan', confirmed_at: '2027-01-02T08:00:00Z', rows: [OWN] } as unknown as SessionSource;
    const at = sportRows(sessionRows([...(netball as unknown as SessionSource[]), own], CONFIG, TODAY), 'netball').filter((r) => r.venue.name === 'Robin Park Leisure Centre');
    expect(at.map((r) => [r.operator, r.from, r.to, r.price])).toEqual([['wigan', '11:00', '12:00', '£4.50']]);
  });
  it('the same place, day and sport from two sources: the centre’s own, by the postcode where the names differ (Leigh, Thu)', () => {
    const at = (x: SessionSource[]) => sportRows(sessionRows(x, CONFIG, TODAY), 'netball').filter((r) => r.venue.name.startsWith('Leigh')).map((r) => [r.operator, r.weekday, r.from]);
    const theirs = { source_id: 'netball', confirmed_at: '2027-01-02T08:00:00Z', rows: LEIGH_NETBALL } as unknown as SessionSource, own = { source_id: 'wigan', confirmed_at: '2027-01-02T08:00:00Z', rows: [LEIGH_OWN] } as unknown as SessionSource;
    expect(at([theirs])).toEqual([['netball', 4, '11:00']]);
    expect(at([theirs, own])).toEqual([['wigan', 4, '10:00']]);
  });
  it('links to the session at England Netball', () => expect(net.every((r) => r.venue.href?.startsWith('https://engage.englandnetball.co.uk/'))).toBe(true));
  it('a date that is off is named', () => {
    const off = (netball as unknown as { rows: { venue: string; start: string }[] }[]).map((s) => ({ ...s, rows: s.rows.filter((r) => !(r.venue === 'National Cycling Centre' && r.start === '2027-01-15T10:00')) })); // changed: 15 Jan is off
    expect(sessionRows(off as unknown as SessionSource[], CONFIG, TODAY).find((r) => r.venue.name === 'National Cycling Centre')!.off).toEqual(['2027-01-15']);
  });
});

describe('courts to book', () => {
  it('only the sports the owner has seen on the council’s page of the centre', () => {
    const names = (slug: string) => courtsOf(CONFIG, slug).map((v) => v.name);
    expect(names('squash')).toEqual(['Abraham Moss Leisure Centre', 'Hough End Leisure Centre', 'Moss Side Leisure Centre', 'National Squash Centre', 'Sugden Sports Centre']);
    const halls = ['Abraham Moss Leisure Centre', 'Ardwick Sports Hall', 'Belle Vue Sports Village', 'Denmark Road Sports Centre', 'Moss Side Leisure Centre', 'National Cycling Centre', 'Sugden Sports Centre'];
    for (const slug of ['basketball', 'badminton', 'netball']) expect(names(slug)).toEqual(halls);
    expect(names('pickleball')).toEqual(['Sugden Sports Centre']);
    expect(names('table-tennis')).toEqual([]);
  });
  it('a page with courts alone: the title says where to play, no days, times or prices', () => {
    const p = page.openSportMeta(sport('squash'), []);
    expect(p.title).toBe('Squash courts in Manchester: where to play');
    expect(p.noindex).toBe(false);
    expect(text(p.html)).not.toMatch(/\d(?:am|pm)|£|sessions?\b|Monday|days, times/i);
    expect(openSports([], CONFIG).map((s) => s.sport.slug)).toEqual(['basketball', 'squash']);
  });
  it('link to the council’s page; Denmark Road and Sugden have none there and stand without a link', () => {
    const s = section(page.openSportHtml(sport('badminton'), sportRows(rows, 'badminton')), 'courts');
    expect(s.match(/>Council page</g)).toHaveLength(5);
    expect(s).toContain('/basketball-baseball-or-softball/national-cycling-centre"');
    expect(text(s)).toMatch(/120 Denmark Road, M15 6FG\s+Moss Side/);
  });
  it('the sources: the council under its licence, Better’s feed by name', () => {
    const squash = text(page.openSportHtml(sport('squash'), [])), pickle = text(page.openSportHtml(sport('pickleball'), sportRows(rows, 'pickleball')));
    expect(squash).toContain('Manchester City Council, Open Government Licence v3.0');
    expect(squash).toContain('Better (OpenActive), CC BY 4.0');
    expect(pickle).not.toContain('Manchester City Council'); // Sugden alone, from the feed
    expect(page.openSportMeta(sport('squash'), []).sources.map((s) => s.name)).toEqual(['Manchester City Council', 'Better']);
  });
  it('stand apart from the sessions', () => {
    const html = page.openSportHtml(sport('badminton'), sportRows(rows, 'badminton'));
    expect(html.indexOf('id="courts"')).toBeGreaterThan(html.lastIndexOf('data-open-session'));
    expect(text(section(html, 'courts'))).not.toMatch(/\d(?:am|pm)|£/);
    expect(html).toContain('Where to play: courts to book in Manchester');
  });
});

describe('no link to GLL (owner 2 Jan 2027)', () => {
  const GLL = /\b(?:better\.org\.uk|gll\.org|nationalcyclingcentre\.com)\b/i;
  it('in the source of any town', () => {
    const root = new URL('../', import.meta.url), dirs = [root, new URL('../../../configs/', import.meta.url)];
    const hits = dirs.flatMap((d) => readdirSync(d, { recursive: true, encoding: 'utf8' }).filter((f) => /\.(ts|astro|json|mjs)$/.test(f) && !f.includes('open-sessions-courts.test'))
      .filter((f) => GLL.test(readFileSync(new URL(f.replace(/\\/g, '/'), d), 'utf8'))));
    expect(hits).toEqual([]);
  });
  it('on the pages', () => {
    for (const s of OPEN_SPORTS) expect(page.openSportHtml(s, sportRows(rows, s.slug))).not.toMatch(GLL);
    expect(page.openSportsListHtml(rows)).not.toMatch(GLL);
  });
});

describe('the pools of the city', () => {
  const html = () => page.openSportHtml(sport('open-swim'), sportRows(rows, 'open-swim'));
  it('are first on the page, eight with address and the council’s page, without times', () => {
    const s = section(html(), 'city-pools');
    expect(s.match(/data-place=/g)).toHaveLength(8);
    expect(s.match(/>Council page</g)).toHaveLength(8);
    expect(text(s)).not.toMatch(/\d(?:am|pm)|\d[:.]\d\d/);
    expect(html().indexOf('id="city-pools"')).toBeLessThan(html().indexOf('data-open-session'));
    expect(s).toContain('/wythenshawe-forum-leisure-centre"');
    expect(text(s)).toContain('Manchester City Council, Open Government Licence v3.0');
  });
  it('free swimming is for residents only, with what to bring', () => {
    const s = text(section(html(), 'city-pools'));
    expect(s).toContain('Only for people who live in the city of Manchester: Aged 60 and over: all year Aged 16 and under: in the school holidays');
    expect(s).toContain('Register at the pool with proof of age and address.');
    expect(section(html(), 'city-pools')).toContain('https://www.manchester.gov.uk/parks-leisure-and-the-arts/sport-activities-and-fitness/swimming-in-manchester"');
  });
});
