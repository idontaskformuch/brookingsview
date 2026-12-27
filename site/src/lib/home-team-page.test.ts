/** /sports/<team>/ in Chicago (owner 27 Dec 2026), on real rows (fixtures/chicago-gap-2026-12-23.json: two Wolves games, 6 and 9 January). */
import { describe, expect, it } from 'vitest';
import fixture from './fixtures/chicago-gap-2026-12-23.json';
import { homeGames } from './home-games';
import { homeGamesHtml } from './home-games-page';
import { arenasOf, homeTeamHtml } from './home-team-page';
import { normalizeTicketmasterRaw, type RawTicketmasterEvent } from './ticketmaster';
import { CHICAGO_HOME_TEAMS } from '../config/home-teams/chicago_il';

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
    expect(html.match(/<section class="ht-next"[^>]*>/g)!.map((s) => s.includes(' hidden'))).toEqual([false, true]);
    expect(html).toContain('January 2027</time></h2>');
    expect(html.match(/data-home-game=/g)).toHaveLength(2);
    expect(html).toContain('Allstate Arena</h2>');
  });
  it('season over: the page says so and shows no game', () => {
    const html = homeTeamHtml(team('Chicago Wolves'), [], [], 'en-US');
    expect(html).toContain('No home games are listed right now.');
    expect(html).not.toMatch(/ht-next"|data-home-game/);
  });
  it('/sports/: the lockout line stands under the Cubs only, and only teams with a page are linked', () => {
    const html = homeGamesHtml(homeGames(items, CHICAGO_HOME_TEAMS, '2026-12-23', 'Chicago'), 'x', 'en-US', '2026-12-23');
    expect(html.match(/data-team-note/g)).toHaveLength(1);
    expect(html).toMatch(/Chicago Cubs<\/h3>.{0,200}MLB has been in a lockout since December 2, 2026\. Dates may change\./s);
    expect(html).toContain('<a href="/sports/chicago-wolves/">Chicago Wolves</a>');
    expect(html).not.toContain('/sports/chicago-bears/');
  });
});
