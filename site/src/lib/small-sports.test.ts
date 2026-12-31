/** Rows: fixtures/small-sports-2026-12-28.json, what scrapers/chicago_small_sports.py read from the five sources on 28 Dec 2026. */
import { describe, expect, it } from 'vitest';
import fixture from './fixtures/small-sports-2026-12-28.json';
import { bowlingByDay, bowlingFacts, bowlingWhen, curlingClasses, derbyListing, derbyNights, derbyTeam, fresh, type BowlingRow, type SmallSportsSource } from './small-sports';
import { bowlingHtml, curlingHtml, derbyHtml } from './small-sports-page';
import { homeGamesHtml } from './home-games-page';
import { CHICAGO_SMALL_SPORTS } from '../config/small-sports/chicago_il';
import { groupRepeatSlots } from './ticketmaster';

const sources = fixture as unknown as SmallSportsSource[];
const TODAY = '2026-12-28';
const town = { cityName: 'Chicago', stateCode: 'IL', timezone: 'America/Chicago', center: { latitude: 41.8781, longitude: -87.6298 } };
const nights = derbyNights(sources, TODAY).map((row) => ({ row, item: derbyListing(row, CHICAGO_SMALL_SPORTS.points, town) }));

describe('bowling', () => {
  const days = bowlingByDay(sources, TODAY);
  it('27 leagues under their weekday, Monday first, by start time', () => {
    expect(days.map((d) => [d.title, d.rows.length])).toEqual([['Monday', 2], ['Tuesday', 3], ['Wednesday', 4], ['Thursday', 2], ['Friday', 3], ['Saturday', 8], ['Sunday', 5]]);
    for (const d of days) expect(d.rows.map((r) => r.times[0])).toEqual(d.rows.map((r) => r.times[0]).sort());
  });
  it('dates, the day without games, price, age and the last day to register', () => {
    const [early, better, , s3] = [0, 1, 2, 3].map((i) => days.at(-1)!.rows[i]);
    expect(bowlingWhen(early, TODAY)).toEqual(['9:30 AM']); // BGS Trios
    expect(bowlingWhen(better, TODAY)).toEqual(['About 12:30 PM or 2:10 PM', 'Jan 24 – Mar 7, 2027', 'Not on Feb 14']);
    expect(bowlingFacts(better, TODAY)).toEqual(['$74 per person until Jan 1, then $89', 'Ages 21 and up', 'Register by Jan 20']);
    expect(bowlingFacts(better, '2027-01-21')).toEqual(['$89 per person', 'Ages 21 and up']);
    expect(bowlingWhen(s3, TODAY)).toEqual(['5:30 PM', 'Feb 7 – Mar 21, 2027', 'Not on Feb 14']);
    expect(bowlingFacts(s3, TODAY)).toEqual(['$95 per person', 'Ages 21 to 42 if you join without a full team']);
  });
  it('Youth and Senior, monthly leagues, phone and link on the row; never that a league has room', () => {
    const html = bowlingHtml(sources, TODAY, true);
    expect(html.match(/>Youth</g)).toHaveLength(3);
    expect(html.match(/>Senior</g)).toHaveLength(1);
    expect(html).toContain('7 PM · 1st Saturday of the month');
    expect(days[2].rows.filter((r) => r.name === 'S3 Leagues').map((r) => r.team_fee)).toEqual([675]);
    // Address and phone once for each alley, last on the page; the row's alley links there (owner 28 Dec 2026).
    expect(html.match(/tel:\+17737740500/g)).toHaveLength(1);
    expect(html.match(/5250 North Northwest Highway/g)).toHaveLength(1);
    expect(html.match(/href="#alley-habetler-bowl"/g)).toHaveLength(22);
    expect([...html.matchAll(/<li class="ss" id="alley-[^"]+"><h3>([^<]+)/g)].map((m) => m[1])).toEqual(['Habetler Bowl', 'Lucky Strike Streeterville', 'Waveland Bowl', 'WhirlyBall Chicago']);
    expect(html.lastIndexOf('<h2>')).toBe(html.indexOf('<h2>Bowling alleys</h2>'));
    expect(html).toContain('href="/sports/adaptive/#bowling"');
    expect(html).not.toMatch(/spots?\b|sold out|available|availability|\bspace\b|still open/i);
    expect(bowlingHtml(sources, TODAY, false)).not.toContain('/sports/adaptive/');
  });
  it('Diversey River Bowl: start date, price a week and team size; the day the season is over is not shown (written yes 28 Dec 2026)', () => {
    // As drbowl() reads it from tests/fixtures/small_sports_2026-12-28/drbowl-leagues-2026-12-31.html.
    const row: BowlingRow = { sport: 'bowling', name: 'Thursday Trios', weekday: 4, times: ['22:00'], start: '2027-01-07', over: '2027-04-29', team_size: 3, week_fee: 30,
      venue: 'Diversey River Bowl', address: '2211 W. Diversey Pkwy', zip: '60647', url: 'https://www.drbowl.com/bowling-leagues/' };
    const source: SmallSportsSource[] = [{ source_id: 'drbowl', source_url: row.url, confirmed_at: '2026-12-31T20:00:00Z', rows: [row] }];
    expect(bowlingWhen(row, '2026-12-31')).toEqual(['10 PM', 'Starts Jan 7, 2027']);
    expect(bowlingWhen(row, '2027-01-08')).toEqual(['10 PM', 'Started Jan 7, 2027']);
    expect(bowlingFacts(row, '2026-12-31')).toEqual(['$30 per person a week', 'Teams of 3']);
    expect(bowlingHtml(source, '2026-12-31', false)).not.toMatch(/Apr|2027-04/);
    expect([bowlingByDay(source, '2027-04-29').length, bowlingByDay(source, '2027-04-30').length]).toEqual([1, 0]);
  });
  it('a league that is over is gone', () => {
    expect(bowlingByDay(sources, '2027-03-22').flatMap((d) => d.rows).every((r) => r.venue === 'Habetler Bowl')).toBe(true);
  });
});

describe('a source without a good reading', () => {
  it('is hidden after 45 days, as on /help/', () => {
    const at = Date.parse(sources[0].confirmed_at), day = 86_400_000;
    expect([fresh(sources, at + 45 * day).length, fresh(sources, at + 45 * day + 1).length]).toEqual([5, 0]);
  });
});

describe('roller derby', () => {
  it('three nights with teams, times, rink and tickets', () => {
    const html = derbyHtml(sources, TODAY);
    expect(html.match(/data-small-sport/g)).toHaveLength(3);
    expect(html).toContain('Sat, Jan 16, 2027');
    expect([...html.matchAll(/<a href="([^"]+)"[^>]*>Windy City Rollers</g)].map((m) => m[1])).toEqual(['jan', 'feb', 'mar'].map((m) => `https://www.windycityrollers.com/events/home-teams-${m}-2027`));
    expect(html).toContain(`<span class="ss-when">6:30 PM</span> Hell's Bells vs. Double Crossers`);
    expect(html).toContain('The Rink · 1122 East 87th Street, 60619');
    expect(html).toContain('href="https://www.zeffy.com/en-US/ticketing/home-team-season-game-3-january"');
  });
  it('is an event with both start times, over at 10 PM, in the city', () => {
    const [{ item }] = nights, e = item.ticketmasterEvent;
    expect([item.occurs_at, e.sets]).toEqual(['2027-01-17T00:30:00Z', { times: ['18:30:00', '20:30:00'], endsAt: '2027-01-17T04:00:00.000Z' }]);
    expect(e).toMatchObject({ title: "Roller derby: Hell's Bells vs. Double Crossers, The Fury vs. Local Legends", segment: 'Sports', localDate: '2027-01-16', venueName: 'The Rink' });
    expect(e.venueDistanceMiles).toBeGreaterThan(5);
    expect(groupRepeatSlots(nights.map((n) => n.item))).toHaveLength(3);
  });
  it('is in the match lists on /sports/, the week by its own title', () => {
    const team = derbyTeam(nights)!;
    const html = homeGamesHtml([team], 'Chicago sports', 'en-US', '2027-01-11');
    expect(html).toContain("<h2 class=\"hg-h\" id=\"hg-week\">Home games, Jan 11 – Jan 17, 2027</h2>");
    expect(html).toContain(`Roller derby: Hell's Bells vs. Double Crossers, The Fury vs. Local Legends<span class="hg-meta">The Rink</span>`);
    expect(html).toContain('<a href="/sports/roller-derby/">Windy City Rollers</a>');
    expect(html).not.toContain('Windy City Rollers vs.');
  });
});

describe('curling', () => {
  it('one card with the five dates and their hours, then the clubs with leagues; the club that refused us is a link only', () => {
    expect(curlingClasses(sources, TODAY).map((c) => c.sessions.map((s) => s.when))).toEqual([['Sat, Jan 9, 6–8 PM', 'Sat, Jan 23, 1–3 PM', 'Sat, Feb 6, 1–3 PM', 'Sat, Feb 13, 6–8 PM', 'Sat, Mar 13, 1–3 PM']]);
    const noHours = sources.map((s) => ({ ...s, rows: s.rows.map((r) => (r.sport === 'curling' ? { ...r, times: undefined, ends: undefined } : r)) })); // changed: no hours
    expect(curlingClasses(noHours, TODAY)[0].sessions[0].when).toBe('Sat, Jan 9');
    const html = curlingHtml(sources, TODAY, CHICAGO_SMALL_SPORTS.curlingLeagues);
    expect(html).toContain('$75 per person · Ages 18 and up');
    expect(html).toContain('555 Dundee Road, Northbrook, 60062');
    expect(html).toContain('href="https://windycitycurling.com/"');
    expect(html).toContain('<h3>Windy City Curling</h3>');
    expect(html).not.toContain('Rookie');
  });
});
