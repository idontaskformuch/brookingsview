/** The Chicago teams whose home games /sports/ lists (owner 23 Dec 2026), in page order. `names` = the home side as Ticketmaster writes it in
 *  the stored listings (tm_events, read 23 Dec). Two teams have no home listing there: the White Sox appear only as visitors at Wrigley
 *  Field, and the Stars not at all, so their names are the clubs' own; they show up by themselves the day a home game is listed. */
import type { HomeArena, HomeStations, HomeTeam } from '../../lib/home-games';
import cta from '../../data/cta-stations/chicago_il.json';

const pro = (name: string, sport: string, names = [name], more: Pick<HomeTeam, 'page' | 'note' | 'arena'> = {}): HomeTeam => ({ name, level: 'pro', sport, names, ...more });
/** With its own page, /sports/<team>/ (owner 27 Dec 2026). The Bears get one when at least five home games are left: next season. */
const page = (arena: HomeArena) => ({ page: true, arena });
/** Name and address as in the stored Ticketmaster listings, with the point most of them have (27 Dec 2026). A few listings place the United
 *  Center, Soldier Field and Wintrust Arena half a mile or more away, so the point is kept here. */
const UNITED_CENTER: HomeArena = { name: 'United Center', address: '1901 W Madison, Chicago, IL 60612', lat: 41.88124412, lon: -87.67427375 };
const ALLSTATE_ARENA: HomeArena = { name: 'Allstate Arena', address: '6920 North Mannheim Road, Rosemont, IL 60018', lat: 42.00499247, lon: -87.88750024 };
const SOLDIER_FIELD: HomeArena = { name: 'Soldier Field', address: '1410 S. Museum Campus Drive, Chicago, IL 60605', lat: 41.86205404, lon: -87.61682143 };
const WINTRUST_ARENA: HomeArena = { name: 'Wintrust Arena', address: '200 E Cermak Road, Chicago, IL 60616', lat: 41.853079, lon: -87.62201 };
/** Owner 27 Dec 2026: taken out by hand when the lockout ends. */
const MLB_LOCKOUT = 'MLB has been in a lockout since December 2, 2026. Dates may change.';
const college = (name: string, names: string[]): HomeTeam => ({ name, level: 'college', sport: 'Basketball', names });

export const CHICAGO_HOME_TEAMS: HomeTeam[] = [
  pro('Chicago Bears', 'Football'),
  pro('Chicago Bulls', 'Basketball', undefined, page(UNITED_CENTER)),
  pro('Chicago Blackhawks', 'Hockey', undefined, page(UNITED_CENTER)),
  pro('Chicago Cubs', 'Baseball', undefined, { note: MLB_LOCKOUT }),
  pro('Chicago White Sox', 'Baseball'),
  pro('Chicago Fire FC', 'Soccer', undefined, page(SOLDIER_FIELD)),
  pro('Chicago Sky', 'Basketball', undefined, page(WINTRUST_ARENA)),
  pro('Chicago Stars FC', 'Soccer', ['Chicago Stars FC', 'Chicago Stars']),
  pro('Chicago Wolves', 'Hockey', undefined, page(ALLSTATE_ARENA)),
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

/** The city's own list of 'L' stations (scripts/build_chicago_cta_stations.py, owner 27 Dec 2026). */
export const CHICAGO_STATIONS: HomeStations = {
  heading: 'Nearest CTA stations', source: { name: 'City of Chicago Data Portal', href: cta.source }, list: cta.stations,
};
