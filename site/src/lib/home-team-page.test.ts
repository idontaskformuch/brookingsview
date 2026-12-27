/** /sports/<team>/ in Chicago (owner 27 Dec 2026), on real rows (fixtures/chicago-gap-2026-12-23.json: two Wolves games, 6 and 9 January). */
import { describe, expect, it } from 'vitest';
import fixture from './fixtures/chicago-gap-2026-12-23.json';
import { homeGames } from './home-games';
import { homeGamesHtml } from './home-games-page';
import { arenasOf, homeTeamHtml, nearestStations, stationLabel } from './home-team-page';
import { normalizeTicketmasterRaw, type RawTicketmasterEvent } from './ticketmaster';
import { CHICAGO_HOME_TEAMS, CHICAGO_STATIONS } from '../config/home-teams/chicago_il';

const items = normalizeTicketmasterRaw(fixture.events as unknown as RawTicketmasterEvent[], { includeSports: true });
const team = (name: string) => CHICAGO_HOME_TEAMS.find((t) => t.name === name)!;
const wolves = homeGames(items, [team('Chicago Wolves')], '2026-12-23', 'Chicago')[0].games;

describe('team pages', () => {
  it('the five teams of the first round; not the Bears (one home game left), the Cubs or the White Sox', () => {
    expect(CHICAGO_HOME_TEAMS.filter((t) => t.page).map((t) => t.name)).toEqual(['Chicago Bulls', 'Chicago Blackhawks', 'Chicago Fire FC', 'Chicago Sky', 'Chicago Wolves']);
  });
  it('the next game on top (one shown), then every game under its month, each with its ticket link', () => {
    const html = homeTeamHtml(team('Chicago Wolves'), wolves, arenasOf(wolves, () => null), 'en-US');
    expect(html).toContain('<h1>Chicago Wolves home games</h1>');
    expect(html.match(/<article class="ht-next"[^>]*>/g)!.map((s) => s.includes(' hidden'))).toEqual([false, true]);
    expect(html).toContain('January 2027</time></h2>');
    expect(html.match(/data-home-game=/g)).toHaveLength(2);
    expect(html).toContain('Allstate Arena</h2>');
  });
  it('a moved game says "New date" in the next-game box too (changed: the first Wolves game rescheduled)', () => {
    const moved = wolves.map((g, i) => (i === 0 ? { ...g, event: { ...g.event, moved: { from: null } } } : g));
    const html = homeTeamHtml(team('Chicago Wolves'), moved, arenasOf(moved, () => null), 'en-US');
    const boxes = html.split('<article class="ht-next"').slice(1).map((b) => b.split('</article>')[0].includes('New date'));
    expect(boxes).toEqual([true, false]);
  });
  it('season over: only the team, the arena, its stations and the link; not a word about games', () => {
    const t = team('Chicago Wolves');
    const html = homeTeamHtml(t, [], arenasOf([], () => null, t.arena, CHICAGO_STATIONS.list), 'en-US', CHICAGO_STATIONS.heading);
    expect(html).not.toMatch(/ht-next"|data-home-game|listed/);
    expect(html.replace(/<style>.*?<\/style>/gs, '').replace(/<[^>]+>/g, '|').replace(/\|+/g, '|')).toBe('|Chicago Wolves home games|Hockey · Allstate Arena|Allstate Arena|6920 North Mannheim Road, Rosemont, IL 60018 · |Map|Nearest CTA stations|Straight-line distance|Rosemont (Blue Line)|2.1 mi|All home games in Brookings|');
  });
  it('stations: at most three within a mile, else the nearest alone', () => {
    const at = (name: string) => { const a = team(name).arena!; return nearestStations(a.lat, a.lon, CHICAGO_STATIONS.list).map((s) => `${stationLabel(s)} ${s.miles.toFixed(1)}`); };
    expect(at('Chicago Blackhawks')).toEqual(['Damen (Green Line) 0.3', 'Illinois Medical District (Blue Line) 0.4', 'Ashland (Green and Pink lines) 0.5']);
    expect(at('Chicago Fire FC')).toEqual(['Roosevelt (Red, Green and Orange lines) 0.6', 'Cermak-McCormick Place (Green Line) 0.8', 'Cermak-Chinatown (Red Line) 1.0']);
    expect(at('Chicago Sky')).toEqual(['Cermak-McCormick Place (Green Line) 0.2', 'Cermak-Chinatown (Red Line) 0.5']);
    expect(at('Chicago Wolves')).toEqual(['Rosemont (Blue Line) 2.1']);
  });
  it("the arena's own point counts, not the listing's (two United Center listings are placed at -87.6877)", () => {
    const moved = wolves.map((g) => ({ ...g, event: { ...g.event, venueLatitude: 41.8804, venueLongitude: -87.687698 } }));
    const t = team('Chicago Wolves');
    expect(arenasOf(moved, () => null, t.arena, CHICAGO_STATIONS.list)[0].stations.map((s) => s.name)).toEqual(['Rosemont']);
  });
  it('/sports/: the lockout line stands under the Cubs only, and only teams with a page are linked', () => {
    const html = homeGamesHtml(homeGames(items, CHICAGO_HOME_TEAMS, '2026-12-23', 'Chicago'), 'x', 'en-US', '2026-12-23');
    expect(html.match(/data-team-note/g)).toHaveLength(1);
    expect(html).toMatch(/Chicago Cubs<\/h3>.{0,200}MLB has been in a lockout since December 2, 2026\. Dates may change\./s);
    expect(html).toContain('<a href="/sports/chicago-wolves/">Chicago Wolves</a>');
    expect(html).not.toContain('/sports/chicago-bears/');
  });
});
