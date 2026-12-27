/** The Chicago teams whose home games /sports/ lists (owner 23 Dec 2026), in page order. `names` = the home side as Ticketmaster writes it in
 *  the stored listings (tm_events, read 23 Dec). Two teams have no home listing there: the White Sox appear only as visitors at Wrigley
 *  Field, and the Stars not at all, so their names are the clubs' own; they show up by themselves the day a home game is listed. */
import type { HomeTeam } from '../../lib/home-games';

const pro = (name: string, sport: string, names = [name], more: Pick<HomeTeam, 'page' | 'note'> = {}): HomeTeam => ({ name, level: 'pro', sport, names, ...more });
/** With its own page, /sports/<team>/ (owner 27 Dec 2026). The Bears get one when at least five home games are left: next season. */
const PAGE = { page: true };
/** Owner 27 Dec 2026: taken out by hand when the lockout ends. */
const MLB_LOCKOUT = 'MLB has been in a lockout since December 2, 2026. Dates may change.';
const college = (name: string, names: string[]): HomeTeam => ({ name, level: 'college', sport: 'Basketball', names });

export const CHICAGO_HOME_TEAMS: HomeTeam[] = [
  pro('Chicago Bears', 'Football'),
  pro('Chicago Bulls', 'Basketball', undefined, PAGE),
  pro('Chicago Blackhawks', 'Hockey', undefined, PAGE),
  pro('Chicago Cubs', 'Baseball', undefined, { note: MLB_LOCKOUT }),
  pro('Chicago White Sox', 'Baseball'),
  pro('Chicago Fire FC', 'Soccer', undefined, PAGE),
  pro('Chicago Sky', 'Basketball', undefined, PAGE),
  pro('Chicago Stars FC', 'Soccer', ['Chicago Stars FC', 'Chicago Stars']),
  pro('Chicago Wolves', 'Hockey', undefined, PAGE),
  pro('Chicago Dogs', 'Baseball'),
  pro('Chicago Steel', 'Hockey'),
  college('DePaul men', ['DePaul Blue Demons Mens Basketball']),
  college('DePaul women', ['DePaul Blue Demons Womens Basketball']),
  college('Loyola men', ['Loyola Ramblers Mens Basketball']),
  college('Loyola women', ['Loyola Ramblers Womens Basketball']),
  college('Northwestern men', ["Northwestern Wildcats Men's Basketball"]),
  college('Northwestern women', ["Northwestern Wildcats Women's Basketball"]),
  college('UIC men', ["UIC Flames Men's Basketball"]),
  college('UIC women', ["UIC Flames Women's Basketball"]),
];
