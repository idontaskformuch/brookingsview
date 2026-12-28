/** /sports/ in a town with SiteConfig.homeGames: upcoming home games by team, from the stored Ticketmaster listings (Chicago, owner 23 Dec
 *  2026; Moreno Valley, 27 Dec). Rules: lib/home-games.ts. Returned as strings, as the sports hub does (lib/sports-hub-page.ts). No team
 *  logos, no scores, no prose.
 *
 *  Resident question it answers: when does my team play at home next, where, and where do I get tickets? */
import { siteConfig } from './site-config';
import { getTicketmasterEventsForTown, stateNote } from './ticketmaster';
import { ticketmasterHref, TICKET_LINK_REL } from './whats-on';
import { clockFromLocalTime } from './event-row';
import { rangeLabel, rowDate, type Locale } from './public-holidays';
import { countryProfile } from './country-profile';
import { todayIn } from './city-answers';
import { esc } from './ui/ui-html';
import { gamesBetween, homeGames, sharedVenue, type HomeGame, type TeamGames } from './home-games';
import { parkSportsListHtml } from './park-sports-page';
import { weeklySportsListHtml } from './weekly-sports-page';
import { derbyGames, smallSportsListHtml } from './small-sports-page';
import type { HubPage } from './sports-hub-page';
import { DAY_MS } from './units';
import { buildNowMs } from './build-clock.mjs';
import { responsiveSrc } from './city-face';
import { CATEGORY_IMAGES } from '../config/category-images';
import type { ImageRef } from './images';

/** Games shown per team before the rest folds (standards: at most about seven alike before "more"). */
export const GAMES_SHOWN = 5;
/** The first list: today and the six days after it, all teams, at most this many before the rest folds. */
export const WEEK_SHOWN = 7;
export const townHasHomeGames = (): boolean => (siteConfig.homeGames?.teams.length ?? 0) > 0;

export const gamesStyle = `<style>
.hg-h{margin:var(--ui-5) 0 var(--ui-3)}.hg-week{margin:var(--ui-3) 0 var(--ui-4)}.hg-week .hg-h{margin:0 0 var(--ui-2)}
.hg-meta,.hg-when,.hg-jump{font-family:var(--font-ui);font-size:0.875rem;font-variant-numeric:tabular-nums;color:var(--ink-soft)}
.hg-jump{display:flex;flex-wrap:wrap;gap:0 var(--ui-3);margin:0 0 var(--ui-4);padding:0;list-style:none}
.hg-jump a,.hg-team summary,.hg-week summary{display:inline-flex;align-items:center;min-height:44px}
.hg-team{margin:0 0 var(--ui-5);scroll-margin-top:var(--ui-5)}.hg-team h2,.hg-team h3{margin:0}.hg-team .hg-meta{margin:0.125rem 0 var(--ui-2)}
.hg-rows{list-style:none;margin:0;padding:0}
.hg-photo{margin:0 0 var(--ui-4)}.hg-photo img{display:block;width:100%;height:auto;aspect-ratio:16/9;object-fit:cover;border-radius:var(--ui-radius)}
.hg-photo figcaption{margin-top:var(--ui-1);font-family:var(--font-ui);font-size:0.8125rem;color:var(--ink-soft);text-align:right}.hg-photo a{color:inherit}
.hg-row{display:grid;grid-template-columns:7.5rem minmax(0,1fr) auto;gap:0 var(--ui-3);align-items:baseline;padding:0.625rem 0;border-top:1px solid var(--rule)}
.hg-when b{display:block;color:var(--ink);font-weight:600}.hg-opp{font-family:var(--font-head);font-size:1.0625rem;overflow-wrap:anywhere}
.hg-opp .hg-meta{display:block;margin:0}.hg-row a{font-family:var(--font-ui);font-size:0.875rem;font-weight:600}
.hg-team summary,.hg-week summary{cursor:pointer;font-family:var(--font-ui);font-size:0.875rem;font-weight:600;color:var(--navy)}
@media(max-width:30rem){.hg-row{grid-template-columns:5.75rem minmax(0,1fr) auto;gap:0 var(--ui-2)}}
</style>`;

export const teamSlug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-');
const place = (venue: string | null, city: string | null) => [venue, city].filter(Boolean).join(', ');

/** Whether the game's public sale is open: not marked off sale at the last read, and the sale's start is not ahead. */
export const saleIsOpen = (g: HomeGame, now = buildNowMs()): boolean =>
  !g.event.offSale && !(g.event.onSaleFrom && Date.parse(g.event.onSaleFrom) > now);

export function rowHtml(g: HomeGame, team: string, locale: Locale, sayVenue: boolean, sayTeam = false): string {
  const later = !saleIsOpen(g); // no "Tickets" before the sale; the time is shown whenever it is known (owner 27 Dec 2026)
  const href = later ? null : ticketmasterHref(g.event);
  const time = clockFromLocalTime(g.localTime, locale === 'en-GB');
  const date = rowDate(g.day, locale);
  const where = [sayVenue ? place(g.venue, g.city) : '', stateNote(g.event)].filter(Boolean).join(' · ');
  return `<li class="hg-row" data-home-game="${esc(g.day)}"${later ? ' data-sale-later' : ''}><span class="hg-when"><time datetime="${esc(g.day)}"><b>${esc(date)}</b></time>${esc(time)}</span>`
    + `<span class="hg-opp">${esc(sayTeam ? g.title ?? `${team} vs. ${g.opponent}` : g.opponent)}${where ? `<span class="hg-meta">${esc(where)}</span>` : ''}</span>`
    + (href ? `<a href="${esc(href)}" rel="${TICKET_LINK_REL}" aria-label="${esc(`Tickets, ${g.title ?? `${team} vs. ${g.opponent}`}, ${date}`)}">Tickets</a>` : '<span></span>') + '</li>';
}

export function teamHtml({ team, games }: TeamGames, locale: Locale, tag: 'h2' | 'h3' = 'h3'): string {
  const venue = sharedVenue(games);
  const href = team.href ?? (team.page ? `/sports/${teamSlug(team.name)}/` : null);
  const rows = games.map((g) => rowHtml(g, team.name, locale, !venue));
  const more = rows.slice(GAMES_SHOWN);
  const meta = [team.sport, venue && place(venue.venue, venue.city), `${games.length} home ${games.length === 1 ? 'game' : 'games'} listed`].filter(Boolean).join(' · ');
  return `<section class="hg-team" id="${teamSlug(team.name)}" data-home-team="${esc(team.name)}"><${tag}>${href ? `<a href="${href}">${esc(team.name)}</a>` : esc(team.name)}</${tag}><p class="hg-meta">${esc(meta)}</p>`
    + (team.note ? `<p class="hg-meta" data-team-note>${esc(team.note)}</p>` : '')
    + `<ul class="hg-rows">${rows.slice(0, GAMES_SHOWN).join('')}</ul>`
    + (more.length ? `<details><summary>${more.length} more ${more.length === 1 ? 'game' : 'games'}</summary><ul class="hg-rows">${more.join('')}</ul></details>` : '') + '</section>';
}

/** The town's own approved sports photo with its credit line (the licence asks for it); '' without one, or without a credit. */
export function photoHtml(image: ImageRef | null | undefined): string {
  if (!image?.attributionText || !image.attributionUrl) return '';
  const r = responsiveSrc(image.path);
  return `<figure class="hg-photo"><img src="${esc(r.src)}"${r.srcset ? ` srcset="${esc(r.srcset)}" sizes="(min-width: 62rem) 44rem, 100vw"` : ''} alt="${esc(image.alt)}" width="${image.width}" height="${image.height}" loading="lazy" decoding="async">`
    + `<figcaption data-photo-credit><a href="${esc(image.attributionUrl)}" rel="noopener nofollow">${esc(image.attributionText)}</a></figcaption></figure>`;
}

export function homeGamesHtml(list: TeamGames[], h1: string, locale: Locale, today: string, photo = '', parkSports = ''): string {
  const listed = list.filter((t) => t.games.length > 0);
  const weekEnd = new Date(Date.parse(`${today}T00:00:00Z`) + 6 * DAY_MS).toISOString().slice(0, 10);
  const week = gamesBetween(list, today, weekEnd).map(({ team, game }) => rowHtml(game, team.name, locale, true, true));
  const weekMore = week.slice(WEEK_SHOWN);
  const levels = ([['club', 'Roller derby'], ['pro', 'Professional and junior teams'], ['college', 'College basketball']] as const)
    .map(([id, label]) => ({ label, teams: listed.filter((t) => t.team.level === id) })).filter((l) => l.teams.length > 0);
  return `${gamesStyle}<header class="lede"><h1>${esc(h1)}</h1></header>${parkSports}`
    + (week.length ? `<section class="hg-week" aria-labelledby="hg-week"><h2 class="hg-h" id="hg-week">Home games, ${esc(rangeLabel(today, weekEnd, locale))}</h2>`
      + `<ul class="hg-rows">${week.slice(0, WEEK_SHOWN).join('')}</ul>`
      + (weekMore.length ? `<details><summary>${weekMore.length} more ${weekMore.length === 1 ? 'game' : 'games'}</summary><ul class="hg-rows">${weekMore.join('')}</ul></details>` : '') + '</section>' : '')
    + photo
    + (listed.length > 2 ? `<ul class="hg-jump" aria-label="Teams">${listed.map((t) => `<li><a href="#${teamSlug(t.team.name)}">${esc(t.team.name)}</a></li>`).join('')}</ul>` : '')
    // Teams of one level only: no level heading, each team is its own.
    + (levels.length === 1 ? levels[0].teams.map((t) => teamHtml(t, locale, 'h2')).join('')
      : levels.map((l) => `<h2 class="hg-h">${esc(l.label)}</h2>${l.teams.map((t) => teamHtml(t, locale)).join('')}`).join(''));
}

export async function homeGamesPage(): Promise<HubPage> {
  const city = siteConfig.cityName;
  const locale: Locale = countryProfile(siteConfig.country).locale === 'en-GB' ? 'en-GB' : 'en-US';
  // perSlot: two games against the same visitor share a title and a venue, and groupRepeats would fold them into one.
  const items = await getTicketmasterEventsForTown(siteConfig, { includeSports: true, perSlot: true });
  const today = todayIn(siteConfig.timezone);
  const list = homeGames(items, siteConfig.homeGames!.teams, today, city);
  console.log(`[home-games] ${siteConfig.townId}: ${list.map((t) => `${t.team.name} ${t.games.length}`).join(', ')}`);
  const listed = list.filter((t) => t.games.length > 0);
  const missing = list.filter((t) => t.games.length === 0).map((t) => t.team.name);
  const { title: ownTitle, photo } = siteConfig.homeGames!;
  const parkSports = await parkSportsListHtml() + await smallSportsListHtml() + weeklySportsListHtml();
  const derby = await derbyGames();
  const title = ownTitle ?? `${city} sports: ${parkSports ? 'where to play, ' : ''}home games and tickets`;
  return {
    title, h1: title, meta: null, noindex: listed.length === 0,
    description: listed.length ? `Upcoming home games for the ${listed.slice(0, 3).map((t) => t.team.name).join(', ')}${listed.length > 3 ? ` and ${listed.length - 3} more teams` : ''}, with dates, times, venues and tickets.` : title,
    html: homeGamesHtml(derby ? [derby, ...list] : list, title, locale, today, photo ? photoHtml(CATEGORY_IMAGES[siteConfig.townId as keyof typeof CATEGORY_IMAGES]?.sports?.[0]) : '', parkSports),
    aboutHtml: ownTitle ? '<p>Home games as Ticketmaster lists them, read twice a day.</p>' : `<p>Home games as Ticketmaster lists them, read twice a day. Times are local; a game without a time has none announced in the listing. Playoff games are added when the opponent is known. Check the ticket page before you go.</p>${derby ? "<p>Roller derby from the Windy City Rollers' own page, read once a week.</p>" : ''}`
      + (missing.length ? `<p data-home-games-missing>Teams without a home game in these listings: ${esc(missing.join(', '))}. Their tickets may be sold elsewhere.</p>` : '')
      + `<p>${esc(siteConfig.siteName)} is not affiliated with the teams or their leagues.</p>`,
    sources: [{ name: 'Ticketmaster', href: 'https://www.ticketmaster.com/' }, ...(derby ? [{ name: 'Windy City Rollers', href: 'https://www.windycityrollers.com/events' }] : [])],
  };
}
