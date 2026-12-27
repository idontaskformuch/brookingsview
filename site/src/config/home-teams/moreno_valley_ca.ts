/** The teams near Moreno Valley whose home games /sports/ lists (owner 27 Dec 2026), in page order: the two in season first. All play within
 *  25 miles and are in the stored Ticketmaster listings (35 miles around the town). Not the Angels, Ducks or Thunder (owner). `names` = the
 *  home side as Ticketmaster writes it. */
import type { HomeTeam } from '../../lib/home-games';

const team = (name: string, sport: string): HomeTeam => ({ name, level: 'pro', sport, names: [name] });

export const MORENO_VALLEY_HOME_TEAMS: HomeTeam[] = [
  team('Ontario Reign', 'Hockey'),
  team('Empire Strykers', 'Indoor soccer'),
  team('Inland Empire 66ers', 'Baseball'),
  team('Lake Elsinore Storm', 'Baseball'),
  team('Ontario Tower Buzzers', 'Baseball'),
  team('Rancho Cucamonga Quakes', 'Baseball'),
];
