/** Moreno Valley's /sports/ (owner 27 Dec 2026), on real rows (fixtures/moreno-home-games-2026-12-27.json). */
import { describe, expect, it } from 'vitest';
import fixture from './fixtures/moreno-home-games-2026-12-27.json';
import { homeGames } from './home-games';
import { homeGamesHtml, saleIsOpen } from './home-games-page';
import { arenasOf, homeTeamHtml } from './home-team-page';
import { normalizeTicketmasterRaw, type RawTicketmasterEvent } from './ticketmaster';
import { ALL_CONFIGS } from './site-config';
import { MORENO_VALLEY_HOME_TEAMS } from '../config/home-teams/moreno_valley_ca';
import { CHICAGO_HOME_TEAMS } from '../config/home-teams/chicago_il';

const items = normalizeTicketmasterRaw(fixture.events as unknown as RawTicketmasterEvent[], { includeSports: true });
const list = homeGames(items, MORENO_VALLEY_HOME_TEAMS, '2026-12-28', 'Moreno Valley');
const TITLE = ALL_CONFIGS.find((c) => c.townId === 'moreno_valley_ca')!.homeGames!.title!;
const html = homeGamesHtml(list, TITLE, 'en-US', '2026-12-28');
const words = (s: string) => s.replace(/<style>.*?<\/style>/gs, '').replace(/<[^>]+>/g, '|').replace(/\|+/g, '|');

describe("Moreno Valley's home games", () => {
  it('the title and the H1 name open play too: "Where to play" stands on the page (owner 28 Dec 2026)', () => {
    expect(TITLE).toBe('Moreno Valley sports: open play, home games and tickets');
    expect(html).toContain(`<h1>${TITLE}</h1>`);
  });
  it('six teams within 25 miles; not the Angels, Ducks or Thunder', () => {
    expect(MORENO_VALLEY_HOME_TEAMS.map((t) => t.name)).toEqual(['Ontario Reign', 'Empire Strykers', 'Inland Empire 66ers', 'Lake Elsinore Storm', 'Ontario Tower Buzzers', 'Rancho Cucamonga Quakes']);
  });
  it('on sale: time and "Tickets"; not on sale yet: no link, and the time when it is known', () => {
    expect(words(html)).toContain('|Thu, Dec 31|5 PM|San Jose Barracuda|Tickets|');
    expect(words(html)).toContain('|Inland Empire 66ers|Baseball · San Manuel Stadium, San Bernardino · 1 home game listed|Fri, Apr 2|Rancho Cucamonga Quakes|');
    // This listing has a time (6:45 PM) and a sale that opens on 11 February.
    expect(words(html)).toContain('|Lake Elsinore Storm|Baseball · Lake Elsinore Diamond Stadium, Lake Elsinore · 1 home game listed|Fri, Apr 2|6:45 PM|Ontario Tower Buzzers|');
    expect(html.match(/>Tickets<\/a>/g)).toHaveLength(5); // the Reign's 31 Dec and 3 Jan, both also in the week list; the Strykers' 14 Jan
  });
  it('the sale opens at its own time, and not while the listing is off sale', () => {
    const storm = list.find((t) => t.team.name === 'Lake Elsinore Storm')!.games[0];
    const open = { ...storm, event: { ...storm.event, offSale: undefined } }; // changed: on sale
    expect(saleIsOpen(open, Date.parse('2027-02-11T17:00:00Z'))).toBe(false);
    expect(saleIsOpen(open, Date.parse('2027-02-12T00:00:00Z'))).toBe(true);
    expect(saleIsOpen(storm, Date.parse('2027-02-12T00:00:00Z'))).toBe(false);
  });
  it('the week first, then each team as its own heading; no level heading', () => {
    expect(html.match(/<h2[^>]*>(?:<a[^>]*>)?[^<]+/g)!.map((h) => h.replace(/<[^>]+>/g, ''))).toEqual(['Home games, Dec 28 – Jan 3, 2027', 'Ontario Reign', 'Empire Strykers', 'Inland Empire 66ers', 'Lake Elsinore Storm']);
  });
  it("Chicago follows the same rule: a game before its sale keeps its time and has no link, on /sports/ and on the team's page (changed: the Wolves' first game off sale)", () => {
    const team = CHICAGO_HOME_TEAMS.find((t) => t.name === 'Chicago Wolves')!;
    const [first, ...rest] = homeGames(items, [team], '2026-12-28', 'Chicago')[0].games;
    const games = [{ ...first, event: { ...first.event, offSale: true as const } }, ...rest];
    for (const page of [homeGamesHtml([{ team, games }], 'x', 'en-US', '2026-12-28'), homeTeamHtml(team, games, arenasOf(games, () => null), 'en-US')]) {
      const row = /<li class="hg-row" data-home-game="2027-01-31" data-sale-later>.*?<\/li>/s.exec(page)![0];
      expect(words(row)).toBe('|Sun, Jan 31|3 PM|Hartford Wolf Pack|');
    }
    const box = homeTeamHtml(team, games, arenasOf(games, () => null), 'en-US').split('<article class="ht-next"')[1].split('</article>')[0];
    expect(box).toContain('3 PM');
    expect(box).not.toContain('Tickets');
  });
});

describe("Chicago Wolves' visitors by their own names", () => {
  it('Wilkes-Barre/Scranton Penguins and Hartford Wolf Pack', () => {
    const wolves = CHICAGO_HOME_TEAMS.filter((t) => t.name === 'Chicago Wolves');
    expect(homeGames(items, wolves, '2026-12-28', 'Chicago')[0].games.map((g) => g.opponent).sort()).toEqual(['Hartford Wolf Pack', 'Wilkes-Barre/Scranton Penguins']);
  });
});
