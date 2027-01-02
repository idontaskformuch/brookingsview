/** Builds the sports hub pages (sports-deep S6): /sports/ (pages/sports.astro, hub branch) and /sports/<team>/ (pages/sports/[team].astro).
 *  Reads the town's sport_events once per page, applies lib/sports-hub.ts, renders with lib/sports-hub-html.ts. Returns plain data +
 *  HTML strings so the route files import no component (see sports-hub-html.ts for why). */
import { getHubSportEvents } from './db';
import { siteConfig } from './site-config';
import { todayIn } from './election';
import { countryProfile } from './country-profile';
import { townSportsBlock } from './town-sports-config';
import { sportLabel } from './sports-registry.generated';
import {
  addDays, domainOf, safeHref, fill, hubGames, hubProgramIds, hubStrings, hubTeams, isSportsHub, latestResults, nextGame, registerBySport, teamForm,
  teamIndexable, teamLedeLine, weekDays, eveningSportGames, INDEX_WINDOW_DAYS, MAX_ROWS, RESULT_DAYS, WEEK_DAYS, type EveningSportGame, type HubGame,
  type HubStrings, type HubTeam,
} from './sports-hub';
import { gameRowHtml, hubBodyHtml, hubStyleHtml, ledeHtml, nextMatchHtml, sectionHtml } from './sports-hub-html';
import { weeklySportsListHtml } from './weekly-sports-page';
import { buildNowMs } from './build-clock.mjs';
import { SPORTS_FORM_MIN as FORM_MIN } from './constants';

export interface HubPage {
  title: string; description: string; h1: string; meta: string | null; html: string; aboutHtml: string;
  sources: { name: string; href?: string }[]; noindex: boolean;
}

const esc = (v: unknown): string => String(v ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

function ctxOf() {
  return { city: siteConfig.cityName, country: siteConfig.country, locale: countryProfile(siteConfig.country).locale, tz: siteConfig.timezone };
}

/** "Data: Sportmonks" when a shown row came from Sportmonks; the OpenStreetMap credit when a distance is shown (spec 1b). */
function aboutHtml(shown: HubGame[], s: HubStrings): string {
  const parts: string[] = [];
  if (shown.some((g) => g.sportmonks)) parts.push(`<p data-hub-data-credit>${esc(fill(s.data_credit, { provider: 'Sportmonks' }))}</p>`);
  if (shown.some((g) => g.distance)) {
    const [before, after] = s.osm_credit.split('{link}');
    parts.push(`<p data-osm-credit>${esc(before)}<a href="https://www.openstreetmap.org/copyright" rel="noopener">${esc(s.osm_link_label)}</a>${esc(after ?? '')}</p>`);
  }
  return parts.join('');
}

const sourcesOf = (shown: HubGame[]) =>
  [...new Set(shown.map((g) => g.sourceDomain))].sort().map((d) => ({ name: d, href: `https://${d}/` }));

/** True when this build's town builds the hub (pages/sports.astro and sections.ts ask the same thing). */
export const townIsSportsHub = (): boolean => isSportsHub(townSportsBlock(siteConfig.townId));

export async function sportsHubPage(nowMs = buildNowMs()): Promise<HubPage> {
  const block = townSportsBlock(siteConfig.townId);
  const s = hubStrings(siteConfig.country);
  const ctx = ctxOf();
  const today = todayIn(siteConfig.timezone);
  const from = new Date(Date.parse(`${addDays(today, -RESULT_DAYS - 1)}T00:00:00Z`));
  const to = new Date(Date.parse(`${addDays(today, WEEK_DAYS + 30)}T00:00:00Z`));
  const games = hubGames(await getHubSportEvents(hubProgramIds(block), from, to), block, ctx);
  const days = weekDays(games, today, ctx);
  const next = nextGame(games, nowMs, 'town') ?? nextGame(games, nowMs);
  const results = latestResults(games, today);
  const sportOf = (g: HubGame) => sportLabel(g.sport, siteConfig.country);
  const teams = hubTeams(block);
  const first = teams.slice(0, 3).map((t) => t.name).join(', ');
  const shown = [...(next ? [next] : []), ...days.flatMap((d) => [...d.town, ...d.around]), ...results];
  const html = hubStyleHtml() + hubBodyHtml({
    h1: fill(s.h1, { city: ctx.city }), s, next, nextSport: next ? sportOf(next) : '', days, aroundLabel: fill(s.around_heading, { city: ctx.city }), sportOf, results,
    register: registerBySport(block, siteConfig.country), first: weeklySportsListHtml(),
  });
  return {
    title: fill(s.title, { city: ctx.city }), description: fill(s.description, { teams: teams.length > 3 ? fill(s.teams_more, { teams: first }) : first }),
    h1: fill(s.h1, { city: ctx.city }), meta: null, html, aboutHtml: aboutHtml(shown, s), sources: sourcesOf(shown), noindex: false,
  };
}

/** The hub's games for /tonight/ and /this-weekend/ (S7): today and the next WEEK_DAYS days; [] for a town without a hub. */
export async function eveningSportGamesForTown(): Promise<EveningSportGame[]> {
  const block = townSportsBlock(siteConfig.townId);
  if (!isSportsHub(block)) return [];
  const today = todayIn(siteConfig.timezone);
  const from = new Date(Date.parse(`${addDays(today, -1)}T00:00:00Z`));
  const to = new Date(Date.parse(`${addDays(today, WEEK_DAYS + 1)}T00:00:00Z`));
  return eveningSportGames(hubGames(await getHubSportEvents(hubProgramIds(block), from, to), block, ctxOf()), block);
}

export function hubTeamPaths(): { params: { team: string }; props: { team: HubTeam } }[] {
  const block = townSportsBlock(siteConfig.townId);
  return isSportsHub(block) ? hubTeams(block).map((team) => ({ params: { team: team.id }, props: { team } })) : [];
}


/** /sports/<team>/: next match -> form (>= FORM_MIN finals) -> fixtures by month -> results -> the club's own list. noindex unless the
 *  index rule holds (lib/sports-hub.ts teamIndexable). */
export async function teamPage(team: HubTeam, nowMs = buildNowMs()): Promise<HubPage> {
  const block = townSportsBlock(siteConfig.townId);
  const s = hubStrings(siteConfig.country);
  const ctx = ctxOf();
  const today = todayIn(siteConfig.timezone);
  const from = new Date(Date.parse(`${addDays(today, -INDEX_WINDOW_DAYS - 1)}T00:00:00Z`));
  const to = new Date(Date.parse(`${addDays(today, 180)}T00:00:00Z`));
  const all = hubGames(await getHubSportEvents(hubProgramIds(block), from, to), block, ctx);
  const mine = all.filter((g) => g.teamIds.includes(team.id));
  const next = nextGame(mine, nowMs);
  const upcoming = mine.filter((g) => g.startMs >= nowMs && g !== next && g.status !== 'final');
  const results = mine.filter((g) => g.result).reverse();
  const form = teamForm(mine, team);
  const sport = sportLabel(team.sport, siteConfig.country);

  const homeCounts = new Map<string, number>();
  for (const g of mine) if (g.home === team.name && g.venue && g.venue !== s.venue_tbc) homeCounts.set(g.venue, (homeCounts.get(g.venue) ?? 0) + 1);
  const ground = team.home_venue ?? [...homeCounts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
  // Said once in the lede instead of on every row (principle 4): the ground's town and distance, and the competition when all rows share it.
  const atGround = mine.find((g) => g.venue === ground && g.place);
  const comps = new Set(mine.map((g) => g.competition));
  const oneComp = comps.size === 1 ? [...comps][0] : null;
  const rowOpts = { showDay: true, groundShown: ground, hideCompetition: oneComp !== null };

  const month = (g: HubGame) => new Intl.DateTimeFormat(ctx.locale, { timeZone: ctx.tz, month: 'long', year: 'numeric' }).format(new Date(g.startMs));
  const byMonth = (list: HubGame[]) => {
    const out: { label: string; ym: string; games: HubGame[] }[] = [];
    for (const g of list) {
      const label = month(g);
      if (out.at(-1)?.label !== label) out.push({ label, ym: g.ymd.slice(0, 7), games: [] });
      out.at(-1)!.games.push(g);
    }
    return out.map((m) => `<section class="hub-day"><h3 class="hub-day__label"><time datetime="${esc(m.ym)}">${esc(m.label)}</time></h3>`
      + `<ul class="hub-rows">${m.games.map((g) => gameRowHtml(g, rowOpts)).join('')}</ul></section>`).join('');
  };
  const more = (n: number, body: string) => (n > 0 ? `<details class="hub-more"><summary>${esc(fill(s.more, { n }))}</summary>${body}</details>` : '');
  const rows = (list: HubGame[]) => `<ul class="hub-rows">${list.map((g) => gameRowHtml(g, rowOpts)).join('')}</ul>`;
  const letter = { win: s.form_win, draw: s.form_draw, loss: s.form_loss } as const;
  const long = { win: s.form_win_long, draw: s.form_draw_long, loss: s.form_loss_long } as const;
  const formLabel = fill(s.team_form, { n: form.length });
  const formHtml = form.length >= FORM_MIN
    ? `<section class="hub-form" aria-label="${esc(formLabel)}"><p class="hub-form__label">${esc(formLabel)}</p><ol class="hub-form__row">`
      + form.map((f) => `<li class="hub-form__pill hub-form__pill--${f.result}"><span aria-hidden="true">${esc(letter[f.result])}</span>`
        + `<span class="hub-vh">${esc(`${long[f.result]}: ${f.game.title} ${f.game.result}, ${f.game.day}`)}</span></li>`).join('')
      + `</ol></section>`
    : '';
  const clubList = safeHref(team.fixtures_link) ?? safeHref(team.link);
  const meta = teamLedeLine({ sport, competition: oneComp, ground, place: atGround?.place ?? null, distance: atGround?.distance ?? null }, s);
  const html = hubStyleHtml()
    + ledeHtml(team.name, meta)
    + (next ? nextMatchHtml(next, s.next_heading, sport) : '')
    + formHtml
    + (upcoming.length ? sectionHtml(s.team_upcoming, byMonth(upcoming.slice(0, MAX_ROWS)) + more(upcoming.length - MAX_ROWS, byMonth(upcoming.slice(MAX_ROWS)))) : '')
    + (results.length ? sectionHtml(s.team_results, rows(results.slice(0, MAX_ROWS)) + more(results.length - MAX_ROWS, rows(results.slice(MAX_ROWS)))) : '')
    + (clubList ? `<p class="hub-source"><a href="${esc(clubList)}" rel="noopener">${esc(fill(s.team_source, { domain: domainOf(clubList) }))}</a></p>` : '');
  const shown = [...(next ? [next] : []), ...upcoming, ...results];
  return {
    title: fill(s.team_title, { team: team.name }), description: fill(s.team_description, { team: team.name }), h1: team.name,
    meta,
    html, aboutHtml: aboutHtml(shown, s), sources: sourcesOf(shown), noindex: !teamIndexable(all, team, today),
  };
}
