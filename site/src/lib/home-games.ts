/** Upcoming HOME games from the stored Ticketmaster listings, grouped by team (Chicago gap, owner 23 Dec 2026). Pure functions; the page
 *  is /sports/ (pages/sports.astro through lib/home-games-page.ts) in a town with SiteConfig.homeGames.
 *
 *  Resident question it answers: when does my team play at home next, where, and where do I get tickets?
 *
 *  - Ticketmaster titles a game "<home side> vs. <visitor>" ("Chicago Wolves V Iowa Wild"). A listing is a team's home game when the side
 *    BEFORE the "vs" is one of the team's own names (HomeTeam.names, copied from stored listings). Nothing is read from the visitor's side:
 *    "Chicago Cubs vs. Chicago White Sox" is a Cubs home game and never a White Sox one, and a watch party ("BEARS vs. LIONS in the
 *    Nightclub WATCH PARTY!") names no team this way.
 *  - Left out: a conditional game ("Chicago Bears v TBD - NFC Championship Game"):
 *    the visitor is not known, so nobody knows it will be played.
 *  - Day and time are Ticketmaster's own localDate/localTime; no time in the listing = no time shown. */
import type { TicketmasterEvent, TicketmasterFeedItem } from './ticketmaster';

export interface HomeTeam {
  /** The name shown. */
  name: string;
  /** 'club': not from Ticketmaster (roller derby, lib/small-sports.ts). */
  level: 'pro' | 'college' | 'club';
  sport: string;
  /** The home side as Ticketmaster writes it, any of these (case, apostrophes and full stops do not matter). */
  names: string[];
  /** The team has its own page, /sports/<team>/ (lib/home-team-page.ts). */
  page?: boolean;
  /** Its page, when that is not /sports/<team>/. */
  href?: string;
  /** One line under the team's name while games are listed (a lockout). */
  note?: string;
  /** The home arena, for the team page: its reviewed point (the listings hold two points for some arenas) and what stays when the season is over. */
  arena?: HomeArena;
}
export interface HomeArena { name: string; address: string; lat: number; lon: number }

/** A town's rail stations for the team pages (Chicago: the CTA 'L'). */
export interface HomeStations {
  heading: string;
  source: { name: string; href: string };
  list: { name: string; lines: string[]; points: number[][] }[];
}

export interface HomeGame {
  /** "2026-12-25" */
  day: string;
  /** "12:00:00" or null (not announced). */
  localTime: string | null;
  start: string | null;
  opponent: string;
  /** Said instead of "<team> vs. <opponent>" where teams stand together: a derby night is two games between the league's own teams. */
  title?: string;
  venue: string | null;
  /** The venue's city when it is not the town itself ("Rosemont"). */
  city: string | null;
  event: TicketmasterEvent;
}
export interface TeamGames { team: HomeTeam; games: HomeGame[] }

const key = (s: string): string => s.toLowerCase().replace(/['’.]/g, '').replace(/\s+/g, ' ').trim();

/** ["Chicago Bears", "Green Bay Packers"], or null when the title is not "<side> vs <side>". */
export function sidesOf(title: string): [string, string] | null {
  const m = /^(.+?)\s+vs?\.?\s+(.+)$/i.exec(title.trim());
  return m ? [m[1].trim(), m[2].trim()] : null;
}

/** The visitor's name without what the team heading already says ("Seton Hall Pirates Mens Basketball" -> "Seton Hall Pirates"). */
export function visitorName(raw: string, sport: string): string {
  const s = raw.replace(/\s+/g, ' ').trim();
  const cut = s.replace(new RegExp(`\\s+(?:(?:wo)?m[ae]n['’]?s\\s+)?${sport}$`, 'i'), '').trim();
  return cut || s;
}

const UNDECIDED = /\b(?:tbd|tba|to be (?:determined|announced)|if necessary)\b/i;

/** Every team in config order, each with its home games from `today` on, soonest first; a team without one has an empty list. */
export function homeGames(items: TicketmasterFeedItem[], teams: HomeTeam[], today: string, townCity: string): TeamGames[] {
  const byName = new Map(teams.flatMap((t) => t.names.map((n) => [key(n), t] as const)));
  const games = new Map<HomeTeam, HomeGame[]>(teams.map((t) => [t, []]));
  for (const { ticketmasterEvent: e, occurs_at } of items) {
    const sides = sidesOf(e.title);
    const team = sides && byName.get(key(sides[0]));
    if (!sides || !team || !e.localDate || e.localDate < today || UNDECIDED.test(e.title)) continue;
    const list = games.get(team)!;
    const localTime = e.localTime && !e.localTime.startsWith('00:00') ? e.localTime : null;
    // The same game listed twice; a doubleheader has two times and stays two games.
    if (list.some((g) => g.day === e.localDate && g.localTime === localTime)) continue;
    const city = e.venueCity?.trim() || null;
    list.push({
      day: e.localDate, localTime, start: occurs_at, opponent: visitorName(sides[1], team.sport), venue: e.venueName,
      city: city && city.toLowerCase() !== townCity.toLowerCase() ? city : null, event: e,
    });
  }
  const at = (g: HomeGame) => `${g.day}T${g.localTime ?? '99'}`;
  return teams.map((team) => ({ team, games: games.get(team)!.sort((a, b) => at(a).localeCompare(at(b))) }));
}

/** Every team's games from `from` to `to` (both included) in time order: the page's first list. Dates only, so it stays true between
 *  two builds, where "next game" would not. */
export function gamesBetween(list: TeamGames[], from: string, to: string): { team: HomeTeam; game: HomeGame }[] {
  const at = (g: HomeGame) => `${g.day}T${g.localTime ?? '99'}`;
  return list.flatMap(({ team, games }) => games.filter((g) => g.day >= from && g.day <= to).map((game) => ({ team, game })))
    .sort((x, y) => at(x.game).localeCompare(at(y.game)));
}

/** The value every game shares, or null: the venue is then said once under the team, not on every row (standards, principle 4). */
export function sharedVenue(games: HomeGame[]): { venue: string; city: string | null } | null {
  const v = games[0]?.venue;
  return v && games.every((g) => g.venue === v) ? { venue: v, city: games[0].city } : null;
}
