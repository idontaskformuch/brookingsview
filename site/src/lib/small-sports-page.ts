/** /sports/bowling/, /sports/roller-derby/ and /sports/curling/ in a town with SiteConfig.smallSports, and their list on /sports/ (owner 28 Dec
 *  2026; Chicago). Rules for the rows: lib/small-sports.ts. HTML strings with their own <style>, as the other /sports/ pages.
 *
 *  Resident question: which bowling league can I join on which day, when is roller derby on, where do I learn curling, and what does it cost? */
import { siteConfig } from './site-config';
import { getSmallSports } from './db';
import { todayIn } from './city-answers';
import { buildNowMs } from './build-clock.mjs';
import { esc } from './ui/ui-html';
import { rowDate } from './public-holidays';
import { parkSportSectionIds } from './park-sports-page';
import { alleyId, bowlingAlleys, bowlingByDay, bowlingFacts, bowlingWhen, clockOf, curlingClasses, derbyListing, derbyNights, derbyTeam, fresh, type BowlingRow, type SmallSportsSource } from './small-sports';
import type { TeamGames } from './home-games';
import type { TicketmasterFeedItem } from './ticketmaster';
import type { HubPage } from './sports-hub-page';

export interface SmallSport { slug: 'bowling' | 'roller-derby' | 'curling'; name: string; h1: string; description: string }
export const SMALL_SPORTS: SmallSport[] = [
  { slug: 'bowling', name: 'Bowling leagues', h1: 'Bowling leagues in Chicago', description: 'Bowling leagues in Chicago by day of the week, with start times, bowling alleys, addresses, dates and prices.' },
  { slug: 'roller-derby', name: 'Roller derby: Windy City Rollers', h1: 'Roller derby in Chicago: dates and tickets', description: 'Windy City Rollers, roller derby in Chicago: home game dates, teams, start times, the rink and tickets.' },
  { slug: 'curling', name: 'Curling', h1: 'Curling near Chicago: classes and leagues', description: 'Learn to curl near Chicago: class dates, times, price and address, and the clubs with leagues.' },
];
const NAMES: Record<string, string> = { habetler: 'Habetler Bowl', s3: 'S3 Leagues', betteroff: 'Better Off Bowling', drbowl: 'Diversey River Bowl', 'windy-rollers': 'Windy City Rollers', ccc: 'Chicago Curling Club' };

const STYLE = `<style>
.ss-jump{display:flex;flex-wrap:wrap;gap:0 var(--ui-3);margin:0 0 var(--ui-3);padding:0;list-style:none;font-family:var(--font-ui);font-size:0.875rem}.ss-jump a,.ss-links a{display:inline-flex;align-items:center;min-height:44px}
.ss-section{margin:0 0 var(--ui-5);scroll-margin-top:var(--ui-5)}.ss-section h2{margin:0 0 var(--ui-1)}
.ss-rows{list-style:none;margin:0;padding:0}.ss{padding:0.75rem 0;border-top:1px solid var(--rule)}.ss h3{margin:0;font-size:1.0625rem}
.ss p,.ss-lines{margin:0.125rem 0 0;padding:0;list-style:none;overflow-wrap:anywhere}.ss-when,.ss-meta,.ss-links{font-family:var(--font-ui);font-variant-numeric:tabular-nums;font-size:0.9375rem}
.ss-meta,.ss-links{font-size:0.875rem}.ss-meta{color:var(--ink-soft)}.ss-links{display:flex;flex-wrap:wrap;gap:0 var(--ui-3)}.ss-links a{font-weight:600}
</style>`;

const dot = (xs: (string | null | undefined)[]) => esc(xs.filter(Boolean).join(' · '));
const where = (r: { venue: string; address: string; city?: string; zip?: string }) => dot([r.venue, [r.address, r.city, r.zip].filter(Boolean).join(', ')]);
const tel = (phone: string | undefined) => (phone ? `<a href="tel:+1${phone.replace(/\D/g, '')}">${esc(phone)}</a>` : '');
const links = (r: { phone?: string }, href: string, words: string, about: string) => `<p class="ss-links">${tel(r.phone)}`
  + `<a href="${esc(href)}" rel="noopener" aria-label="${esc(`${words}: ${about}`)}">${esc(words)}</a></p>`;
const jump = (xs: { id: string; title: string }[]) => (xs.length > 1 ? `<ul class="ss-jump" aria-label="On this page">${xs.map((x) => `<li><a href="#${x.id}">${esc(x.title)}</a></li>`).join('')}</ul>` : '');
const section = (id: string, title: string, rows: string[]) => `<section class="ss-section" id="${id}"><h2>${esc(title)}</h2><ul class="ss-rows">${rows.join('')}</ul></section>`;

const leagueHtml = (r: BowlingRow, day: string, today: string): string => {
  const facts = bowlingFacts(r, today);
  return `<li class="ss" data-small-sport><h3>${esc(r.name)}</h3><p class="ss-when">${dot(bowlingWhen(r, today))}</p>`
    + (facts.length ? `<p class="ss-meta">${dot(facts)}</p>` : '') + `<p class="ss-links"><a href="#${alleyId(r.venue)}">${esc(r.venue)}</a><a href="${esc(r.url)}" rel="noopener" aria-label="${esc(`Details: ${r.name}, ${day}`)}">Details</a></p></li>`;
};

export function bowlingHtml(sources: SmallSportsSource[], today: string, adaptive: boolean): string {
  const days = bowlingByDay(sources, today);
  const alleys = bowlingAlleys(days).map(({ id, row }) => `<li class="ss" id="${id}"><h3>${esc(row.venue)}</h3><p class="ss-meta">${esc([row.address, row.zip].filter(Boolean).join(', '))}</p>${row.phone ? `<p class="ss-links">${tel(row.phone)}</p>` : ''}</li>`);
  return jump([...days, ...(alleys.length ? [{ id: 'alleys', title: 'Bowling alleys' }] : [])]) + days.map((d) => section(d.id, d.title, d.rows.map((r) => leagueHtml(r, d.title, today)))).join('')
    + (adaptive ? '<p class="ss-links"><a href="/sports/adaptive/#bowling">Adaptive bowling</a></p>' : '')
    + (alleys.length ? section('alleys', 'Bowling alleys', alleys) : '');
}

export function derbyHtml(sources: SmallSportsSource[], today: string): string {
  return `<style>.lede{margin-bottom:var(--ui-4)}</style><ul class="ss-rows">${derbyNights(sources, today).map((r) => {
    const date = `${rowDate(r.date, 'en-US')}, ${r.date.slice(0, 4)}`;
    return `<li class="ss" data-small-sport><h2><time datetime="${r.date}">${esc(date)}</time></h2><p class="ss-links"><a href="${esc(r.url)}" rel="noopener" aria-label="${esc(`${r.name}, ${date}`)}">${esc(r.name)}</a></p><ul class="ss-lines">${r.bouts.map((b) => `<li><span class="ss-when">${clockOf(b.time)}</span> ${esc(b.teams.join(' vs. '))}</li>`).join('')}</ul>`
      + `<p class="ss-meta">${where(r)}</p>${links(r, r.tickets ?? r.url, r.tickets ? 'Tickets' : 'Details', `roller derby, ${date}`)}</li>`;
  }).join('')}</ul>`;
}

export interface CurlingLeague { name: string; place: string; href: string }
export function curlingHtml(sources: SmallSportsSource[], today: string, leagues: CurlingLeague[]): string {
  const classes = curlingClasses(sources, today);
  const parts = [
    ...(classes.length ? [{ id: 'classes', title: 'Classes', rows: classes.map((c) => `<li class="ss" data-small-sport><h3>${esc(c.name)}</h3>`
      + `<ul class="ss-lines">${c.sessions.map((s) => `<li class="ss-when"><time datetime="${s.date}">${esc(s.when)}</time></li>`).join('')}</ul>`
      + `<p class="ss-meta">${dot([c.fee ? `$${c.fee} per person` : null, c.ages ? `Ages ${c.ages}` : null])}</p><p class="ss-meta">${where(c)}</p>${links(c, c.url, 'Tickets', c.name)}</li>`) }] : []),
    { id: 'leagues', title: 'Leagues', rows: leagues.map((l) => `<li class="ss"><h3>${esc(l.name)}</h3><p class="ss-meta">${esc(l.place)}</p>${links({}, l.href, 'Details', `leagues, ${l.name}`)}</li>`) },
  ];
  return jump(parts) + parts.map((p) => section(p.id, p.title, p.rows)).join('');
}

/** The sources read well in the last 45 days; null before the first read. */
async function sourcesNow(): Promise<SmallSportsSource[] | null> {
  const all = await getSmallSports();
  return all ? fresh(all, buildNowMs()) : null;
}
export const countOf = (slug: SmallSport['slug'], s: SmallSportsSource[], today: string): number =>
  slug === 'bowling' ? bowlingByDay(s, today).reduce((n, d) => n + d.rows.length, 0) : slug === 'roller-derby' ? derbyNights(s, today).length : curlingClasses(s, today).reduce((n, c) => n + c.sessions.length, 0);

/** The paths of [team].astro; none before the first read. */
export async function smallSportPaths(): Promise<{ params: { team: string }; props: { smallSport: string } }[]> {
  return (await sourcesNow()) ? SMALL_SPORTS.map((s) => ({ params: { team: s.slug }, props: { smallSport: s.slug } })) : [];
}

export async function smallSportPage(slug: string): Promise<HubPage> {
  const sport = SMALL_SPORTS.find((s) => s.slug === slug)!;
  const sources = (await sourcesNow())!, today = todayIn(siteConfig.timezone);
  const count = countOf(sport.slug, sources, today);
  console.log(`[small-sports] ${siteConfig.townId} /sports/${slug}/: ${count}`);
  const html = slug === 'bowling' ? bowlingHtml(sources, today, (await parkSportSectionIds('adaptive')).includes('bowling'))
    : slug === 'roller-derby' ? derbyHtml(sources, today) : curlingHtml(sources, today, siteConfig.smallSports!.curlingLeagues);
  return {
    title: sport.h1, h1: sport.h1, meta: null, noindex: count === 0, description: sport.description,
    html: `${STYLE}<header class="lede"><h1>${esc(sport.h1)}</h1></header>${html}`, aboutHtml: '',
    sources: sources.filter((s) => s.rows.some((r) => r.sport === slug)).map((s) => ({ name: NAMES[s.source_id] ?? s.source_id, href: s.source_url })),
  };
}

/** The list on /sports/, under the parks' sports; '' before the first read. */
export async function smallSportsListHtml(): Promise<string> {
  const sources = await sourcesNow();
  return sources ? smallSportsList(sources, todayIn(siteConfig.timezone)) : '';
}

/** A sport with nothing left to come is not in the list; its page is noindex by the same count. */
export function smallSportsList(sources: SmallSportsSource[], today: string): string {
  const WORDS = { bowling: ['league', 'leagues'], 'roller-derby': ['night', 'nights'], curling: ['class', 'classes'] };
  const items = SMALL_SPORTS.map((s) => ({ s, n: countOf(s.slug, sources, today) })).filter((x) => x.n > 0);
  return items.length ? `<section class="hg-week" data-small-sports aria-labelledby="small-sports"><h2 class="hg-h" id="small-sports">Bowling, roller derby and curling</h2><ul class="hg-rows">`
    + items.map(({ s, n }) => `<li class="ps-link"><a href="/sports/${s.slug}/">${esc(s.name)}</a><span class="hg-meta">${n} ${WORDS[s.slug][n === 1 ? 0 : 1]}</span></li>`).join('') + '</ul></section>' : '';
}

/** The derby nights still to come, each with its listing for the event pages. */
async function derby() {
  const { smallSports, ticketmaster, cityName, timezone } = siteConfig;
  const sources = smallSports ? await sourcesNow() : null;
  if (!sources || !ticketmaster) return [];
  const town = { cityName, stateCode: smallSports!.stateCode, timezone, center: ticketmaster };
  return derbyNights(sources, todayIn(timezone)).map((row) => ({ row, item: derbyListing(row, smallSports!.points, town) }));
}
export const derbyListings = async (): Promise<TicketmasterFeedItem[]> => (await derby()).map((n) => n.item);
export const derbyGames = async (): Promise<TeamGames | null> => derbyTeam(await derby());
