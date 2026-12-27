/** /sports/<team>/ in a town with SiteConfig.homeGames: one team's home games (owner 27 Dec 2026; Chicago's Blackhawks, Bulls, Wolves, Fire and
 *  Sky). The teams with `page` in the town's home-teams config; the same stored Ticketmaster listings and rules as /sports/ (lib/home-games.ts).
 *  Home games only: no league allows its schedule or results to be read by a program for a site like this (.claude/specs/chicago-team-pages.md).
 *
 *  Resident question it answers: when does this team play at home, where, how do I get there and where are the tickets?
 *
 *  Season over = no home game listed: the page keeps its address with the team, the arena, its stations and the link to all home games, says
 *  nothing about games (owner 27 Dec 2026), and is noindex and unlinked until the next games are listed. */
import { siteConfig } from './site-config';
import { getTicketmasterEventsForTown } from './ticketmaster';
import { countryProfile } from './country-profile';
import { todayIn } from './city-answers';
import { areaOfPlace } from './areas';
import { esc } from './ui/ui-html';
import { homeGames, type HomeGame, type HomeStations, type HomeTeam } from './home-games';
import { haversineMiles } from './town-boundary';
import { gamesStyle, rowHtml, teamSlug } from './home-games-page';
import { ticketmasterHref, TICKET_LINK_REL } from './whats-on';
import { clockFromLocalTime } from './event-row';
import { facilityMapLink } from './facility-lede';
import type { Locale } from './public-holidays';
import type { HubPage } from './sports-hub-page';

/** The next game's block is written for this many games; the browser shows the first that is not over (the page is built a few times a day). */
const NEXT_WRITTEN = 3;
/** A game counts as over this long after its start. */
const GAME_HOURS = 3;
/** Stations this near the arena are listed, at most this many; with none that near, the nearest one alone (owner 27 Dec 2026). */
const STATION_MILES = 1;
const STATIONS_SHOWN = 3;

export function homeTeamPaths(): { params: { team: string }; props: { homeTeam: HomeTeam } }[] {
  return (siteConfig.homeGames?.teams ?? []).filter((t) => t.page).map((homeTeam) => ({ params: { team: teamSlug(homeTeam.name) }, props: { homeTeam } }));
}

const STYLE = `<style>
.ht-next{margin:0 0 var(--ui-5);padding:var(--ui-3);border-radius:var(--ui-radius);background:var(--ui-surface-1)}.ht-next p{margin:0}.ht-next h2{margin:0.125rem 0}
.ht-next a{display:inline-flex;align-items:center;min-height:44px;font-family:var(--font-ui);font-weight:600}.ht-next[hidden]{display:none}
.ht-month{margin:0 0 var(--ui-4)}.ht-month h2{margin:0 0 var(--ui-1);font-size:1.125rem}.ht-arena{margin:var(--ui-5) 0}.ht-arena p{margin:0 0 var(--ui-1)}
.ht-station{display:flex;justify-content:space-between;gap:var(--ui-3);padding:0.625rem 0;border-top:1px solid var(--rule)}
</style>`;

const longDay = (ymd: string, locale: Locale) =>
  new Intl.DateTimeFormat(locale, { weekday: 'long', month: 'long', day: 'numeric', timeZone: 'UTC' }).format(new Date(`${ymd}T00:00:00Z`));
const monthName = (ymd: string, locale: Locale) =>
  new Intl.DateTimeFormat(locale, { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${ymd}T00:00:00Z`));

function nextHtml(g: HomeGame, team: string, locale: Locale, hidden: boolean): string {
  const href = ticketmasterHref(g.event);
  const over = g.start ? new Date(Date.parse(g.start) + GAME_HOURS * 3_600_000).toISOString() : '';
  const time = clockFromLocalTime(g.localTime, locale === 'en-GB');
  return `<section class="ht-next" data-ht-next data-over="${esc(over)}"${hidden ? ' hidden' : ''}><p class="hg-meta">Next home game</p>`
    + `<h2>${esc(`${team} vs. ${g.opponent}`)}</h2><p><time datetime="${esc(g.day)}">${esc(longDay(g.day, locale))}</time>${time ? `, ${esc(time)}` : ''}</p>`
    + (g.venue ? `<p class="hg-meta">${esc([g.venue, g.city].filter(Boolean).join(', '))}</p>` : '')
    + (href ? `<a href="${esc(href)}" rel="${TICKET_LINK_REL}">Tickets</a>` : '') + '</section>';
}

/** Shows the first written game that is not over; with none left, none. */
const NEXT_SCRIPT = `<script>(function(){var s=[].slice.call(document.querySelectorAll('[data-ht-next]')),n=Date.now(),f=false;s.forEach(function(e){var o=e.getAttribute('data-over');var on=!f&&(!o||Date.parse(o)>n);e.hidden=!on;if(on)f=true;});})();</script>`;

export interface NearStation { name: string; lines: string[]; miles: number }
export interface Arena { name: string; address: string | null; mapHref: string | null; area: { name: string; href: string } | null; stations: NearStation[] }

/** The stations nearest a point, by straight-line distance to the closest platform. */
export function nearestStations(lat: number, lon: number, list: HomeStations['list']): NearStation[] {
  const all = list.map((s) => ({ name: s.name, lines: s.lines, miles: Math.min(...s.points.map(([la, lo]) => haversineMiles(lat, lon, la, lo))) }))
    .sort((a, b) => a.miles - b.miles);
  const near = all.filter((s) => s.miles <= STATION_MILES).slice(0, STATIONS_SHOWN);
  return near.length ? near : all.slice(0, 1);
}

/** Each arena the games are at, most games first; the team's own arena from the config, also when no game is listed. */
export function arenasOf(games: HomeGame[], areaOf: (lat: number | null, lon: number | null) => Arena['area'], home?: HomeTeam['arena'], stations: HomeStations['list'] = []): Arena[] {
  const arena = (name: string, address: string | null, lat: number | null, lon: number | null): Arena => ({
    name, address, mapHref: facilityMapLink(null, null, address && `${name}, ${address}`), area: areaOf(lat, lon),
    stations: lat != null && lon != null && stations.length ? nearestStations(lat, lon, stations) : [],
  });
  const by = new Map<string, HomeGame[]>();
  for (const g of games) if (g.venue) by.set(g.venue, [...(by.get(g.venue) ?? []), g]);
  if (by.size === 0) return home ? [arena(home.name, home.address, home.lat, home.lon)] : [];
  return [...by.values()].sort((a, b) => b.length - a.length).map(([g]) => {
    if (home && g.venue === home.name) return arena(home.name, home.address, home.lat, home.lon);
    const e = g.event;
    const address = e.venueAddress ? [e.venueAddress, e.venueCity, [e.venueStateCode, e.venuePostalCode].filter(Boolean).join(' ')].filter(Boolean).join(', ') : null;
    return arena(g.venue!, address, e.venueLatitude, e.venueLongitude);
  });
}

/** "Damen (Green Line)", "Ashland (Green and Pink lines)" */
export function stationLabel(s: NearStation): string {
  const lines = s.lines.length < 2 ? `${s.lines.join('')} Line` : `${s.lines.slice(0, -1).join(', ')} and ${s.lines.at(-1)} lines`;
  return `${s.name} (${lines})`;
}

/** The stations of each arena; the arena is named only when there are two. "Straight-line distance" is said once, under the heading. */
function stationsHtml(arenas: Arena[], heading: string): string {
  const withStations = arenas.filter((a) => a.stations.length > 0);
  if (withStations.length === 0) return '';
  return `<section class="ht-arena" data-stations><h2>${esc(heading)}</h2><p class="hg-meta">Straight-line distance</p>`
    + withStations.map((a) => (withStations.length > 1 ? `<h3>${esc(a.name)}</h3>` : '')
      + `<ul class="hg-rows">${a.stations.map((s) => `<li class="ht-station"><span>${esc(stationLabel(s))}</span><span class="hg-meta">${s.miles.toFixed(1)} mi</span></li>`).join('')}</ul>`).join('') + '</section>';
}

export function homeTeamHtml(team: HomeTeam, games: HomeGame[], arenas: Arena[], locale: Locale, stationsHeading = ''): string {
  const h1 = `${team.name} home games`;
  const meta = [team.sport, arenas.length === 1 ? arenas[0].name : null].filter(Boolean).join(' · ');
  const months = new Map<string, HomeGame[]>();
  for (const g of games) months.set(g.day.slice(0, 7), [...(months.get(g.day.slice(0, 7)) ?? []), g]);
  return `${gamesStyle}${STYLE}<header class="lede"><h1>${esc(h1)}</h1><p class="hg-meta">${esc(meta)}</p></header>`
    + (team.note && games.length ? `<p data-team-note>${esc(team.note)}</p>` : '')
    + (games.length ? games.slice(0, NEXT_WRITTEN).map((g, i) => nextHtml(g, team.name, locale, i > 0)).join('') + NEXT_SCRIPT
      + `<p class="hg-meta">${games.length} home ${games.length === 1 ? 'game' : 'games'} listed</p>` : '')
    + [...months].map(([ym, list]) => `<section class="ht-month"><h2><time datetime="${esc(ym)}">${esc(monthName(list[0].day, locale))}</time></h2>`
      + `<ul class="hg-rows">${list.map((g) => rowHtml(g, team.name, locale, arenas.length > 1)).join('')}</ul></section>`).join('')
    + arenas.map((a) => `<section class="ht-arena"><h2>${esc(a.name)}</h2>`
      + (a.address ? `<p>${esc(a.address)}${a.mapHref ? ` · <a href="${esc(a.mapHref)}" rel="noopener">Map</a>` : ''}</p>` : '')
      + (a.area ? `<p>Neighborhood: <a href="${esc(a.area.href)}">${esc(a.area.name)}</a></p>` : '') + '</section>').join('')
    + stationsHtml(arenas, stationsHeading)
    + `<p><a href="/sports/">All home games in ${esc(siteConfig.cityName)}</a></p>`;
}

export async function homeTeamPage(team: HomeTeam): Promise<HubPage> {
  const locale: Locale = countryProfile(siteConfig.country).locale === 'en-GB' ? 'en-GB' : 'en-US';
  const items = await getTicketmasterEventsForTown(siteConfig, { includeSports: true, perSlot: true });
  const [{ games }] = homeGames(items, [team], todayIn(siteConfig.timezone), siteConfig.cityName);
  const areaOf = (lat: number | null, lon: number | null) => {
    const a = siteConfig.areas ? areaOfPlace({ lat, lon }, siteConfig.areas, siteConfig) : null;
    return a ? { name: a.name, href: `/area/${a.slug}/` } : null;
  };
  const stations = siteConfig.homeGames?.stations;
  const arenas = arenasOf(games, areaOf, team.arena, stations?.list);
  const hasStations = arenas.some((a) => a.stations.length > 0);
  const h1 = `${team.name} home games`;
  return {
    title: `${h1}: dates, times and tickets`, h1, meta: null, noindex: games.length === 0,
    description: games.length === 0 ? `${team.name}: the home arena${hasStations ? ' and the stations near it' : ''}.` : `Every ${team.name} home game listed${arenas.length === 1 ? ` at ${arenas[0].name}` : ''}, month by month, with the date, start time, opponent and a ticket link.`,
    html: homeTeamHtml(team, games, arenas, locale, stations?.heading),
    aboutHtml: `<p>Home games as Ticketmaster lists them, read twice a day. Times are local; a game without a time has none announced in the listing. Playoff games are added when the opponent is known. Check the ticket page before you go.</p>`
      + `<p>${esc(siteConfig.siteName)} is not affiliated with the ${esc(team.name)} or the league.</p>`,
    sources: [{ name: 'Ticketmaster', href: 'https://www.ticketmaster.com/' }, ...(stations && hasStations ? [stations.source] : [])],
  };
}
