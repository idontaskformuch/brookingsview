/** Manchester's pools, courts and netball (owner 2 Jan 2027, .claude/specs/manchester-svar-2jan.md). Netball: fixtures/netball-2027-01-02.json, real rows of
 *  England Netball's feed; the other sessions: fixtures/open-sessions-2027-01-01.json. */
import { beforeAll, describe, expect, it, vi } from 'vitest';
import netball from './fixtures/netball-2027-01-02.json';
import fixture from './fixtures/open-sessions-2027-01-01.json';
import { GREATER_MANCHESTER_SESSIONS as CONFIG } from '../config/open-sessions/greater_manchester.gb';
import { OPEN_SPORTS, courtsOf, openSports, sessionRows, sportRows, type SessionSource } from './open-sessions';

/** Wigan's own row of the session, as stored; the sentence with a person's telephone number left out. */
const OWN = {"id": "RPL2CWN11001026", "name": "Walking Netball", "text": "(16yrs+) A Be Well Sports session. A fun, social session suitable for all abilities.  Rediscover the joys of playing walking netball in a friendly, slow-paced and non-competitive way.", "times": [{"to": "12:00", "days": [2], "from": "11:00", "start": "2026-10-27"}], "venue": "Robin Park Leisure Centre", "prices": [["Adult", 4.5], ["Concession", 4.5], ["Senior", 4.5]], "category": "Sports Session"};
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
  it('links to the session at England Netball', () => expect(net.every((r) => r.venue.href.startsWith('https://engage.englandnetball.co.uk/'))).toBe(true));
  it('a date that is off is named', () => {
    const off = (netball as unknown as { rows: { venue: string; start: string }[] }[]).map((s) => ({ ...s, rows: s.rows.filter((r) => !(r.venue === 'National Cycling Centre' && r.start === '2027-01-15T10:00')) })); // changed: 15 Jan is off
    expect(sessionRows(off as unknown as SessionSource[], CONFIG, TODAY).find((r) => r.venue.name === 'National Cycling Centre')!.off).toEqual(['2027-01-15']);
  });
});

describe('courts to book', () => {
  it('only the sports the owner has seen on the centre’s own page', () => {
    const names = (slug: string) => courtsOf(CONFIG, slug).map((v) => v.name);
    expect(names('squash')).toEqual(['Abraham Moss Leisure Centre', 'Hough End Leisure Centre', 'Moss Side Leisure Centre', 'National Squash Centre', 'Sugden Sports Centre']);
    expect(names('basketball')).toEqual(['Belle Vue Sports Village', 'Denmark Road Sports Centre', 'Sugden Sports Centre']);
    expect(names('badminton')).toEqual(['Denmark Road Sports Centre', 'Sugden Sports Centre']);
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
  it('stand apart from the sessions', () => {
    const html = page.openSportHtml(sport('badminton'), sportRows(rows, 'badminton'));
    expect(html.indexOf('id="courts"')).toBeGreaterThan(html.lastIndexOf('data-open-session'));
    expect(text(section(html, 'courts'))).not.toMatch(/\d(?:am|pm)|£/);
    expect(html).toContain('Where to play: courts to book in Manchester');
  });
});

describe('the pools of the city', () => {
  const html = () => page.openSportHtml(sport('open-swim'), sportRows(rows, 'open-swim'));
  it('are first on the page, eight with address and timetable, without times', () => {
    const s = section(html(), 'city-pools');
    expect(s.match(/data-place=/g)).toHaveLength(8);
    expect(s.match(/>Timetable</g)).toHaveLength(8);
    expect(text(s)).not.toMatch(/\d(?:am|pm)|\d[:.]\d\d/);
    expect(html().indexOf('id="city-pools"')).toBeLessThan(html().indexOf('data-open-session'));
    expect(s).toContain('https://www.everyoneactive.com/centre/wythenshawe-forum/');
  });
  it('free swimming is for residents only, and the weekend hours are a link', () => {
    const s = text(section(html(), 'city-pools'));
    expect(s).toContain('Only for people who live in the city of Manchester: Aged 60 and over: all year Aged 16 and under: in the school holidays');
    expect(section(html(), 'city-pools')).toContain('/leisure-centre/manchester/community/free-swimming');
  });
});
