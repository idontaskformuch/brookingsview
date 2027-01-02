/** /sports/ and /sports/<sport>/ in a town with SiteConfig.openSessions (Greater Manchester, owner 1 Jan 2027). Rules for a row: lib/open-sessions.ts.
 *  The look and the browser part are Chicago's park sports' (lib/park-sports-page.ts, lib/client/park-sports.ts): a section per borough, a row per
 *  centre, its sessions under it.
 *
 *  Resident question: where near me can I swim or play this sport, on which day, at what time and for what price? */
import { siteConfig } from './site-config';
import { getOpenSessions } from './db';
import { todayIn } from './city-answers';
import { buildNowMs } from './build-clock.mjs';
import { esc } from './ui/ui-html';
import { rowDate } from './public-holidays';
import { daysCompact } from './answer-facility';
import { slotWords } from './park-sports';
import { PARK_SPORTS_STYLE, SPORT_LIST_STYLE } from './park-sports-page';
import { OPEN_SPORTS, courtsOf, joinRuns, openSports, sessionRows, sportRows, type OpenSport, type SessionRow, type SessionVenue } from './open-sessions';
import type { HubPage } from './sports-hub-page';

const OGL = 'https://www.nationalarchives.gov.uk/doc/open-government-licence/version/3/';
const LICENCE = 'https://creativecommons.org/licenses/by/4.0/';
const listed = (xs: string[]): string => (xs.length < 2 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs.at(-1)}`);
const groupBy = <T>(xs: T[], key: (x: T) => string): T[][] => {
  const m = new Map<string, T[]>();
  for (const x of xs) m.set(key(x), [...(m.get(key(x)) ?? []), x]);
  return [...m.values()];
};
const boroughName = (slug: string): string => siteConfig.areas!.list.find((a) => a.slug === slug)!.name;
const boroughsOf = (rows: SessionRow[]): string[] => [...new Set(rows.map((r) => r.venue.borough))].sort((a, b) => boroughName(a).localeCompare(boroughName(b)));

/** "Pickleball in Wigan" while one borough has it, else "in Greater Manchester"; the address stays (owner 1 Jan 2027). */
const headingOf = (sport: OpenSport, rows: SessionRow[]): string => {
  const c = siteConfig.openSessions!, courts = courtsOf(c, sport.slug), pools = sport.slug === 'open-swim' ? c.pools?.list ?? [] : [];
  if (rows.length === 0 && courts.length) return `${sport.name} courts in ${boroughName(c.courts!.borough)}`;
  const boroughs = [...new Set([...rows.map((r) => r.venue), ...courts, ...pools].map((v) => v.borough))];
  return `${sport.heading ?? sport.name} in ${boroughs.length === 1 ? boroughName(boroughs[0]) : 'Greater Manchester'}`;
};
const venueId = (name: string): string => name.toLowerCase().replace(/'/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

/** The sessions with the same title, price and age: a line per set of days with the same hours. */
function sessionsHtml(rows: SessionRow[], sport: OpenSport): string {
  const { title, age, price, venue } = rows[0];
  const head = [title, age, price].filter(Boolean).join(' · ');
  const lines = groupBy([...rows].sort((a, b) => Number(a.dated) - Number(b.dated) || a.next.localeCompare(b.next)), (r) => `${r.dated}|${r.period}|${r.off.join()}|${r.vary}`).flatMap((g) => (g[0].vary ? [`${daysCompact([...new Set(g.map((r) => r.weekday))].sort((a, b) => (a + 6) % 7 - (b + 6) % 7))} · Times vary, see Details`] : slotWords(g, 'gb').split('; ')).map((when) => {
    const off = g[0].off.length ? ` · <span class="ps-meta" data-ps-off>Not on ${esc(listed(g[0].off.map((d) => rowDate(d, 'en-GB').split(' ').slice(1).join(' '))))}</span>` : '';
    return `<li data-last="${g.map((r) => r.last).sort().at(-1)}"><span class="ps-when">${esc([when, g[0].period].filter(Boolean).join(' · '))}</span>${off}</li>`;
  }));
  return `<div class="ps-swim" data-ps-group data-last="${rows.map((r) => r.last).sort().at(-1)}" data-ages="all" data-open-session="${esc(venue.name)}">${head ? `<p><b>${esc(head)}</b></p>` : ''}<ul class="ps-lines" aria-label="${esc(title || sport.name)}">${lines.join('')}</ul></div>`;
}

function venueHtml(all: SessionRow[], sport: OpenSport): string {
  const { venue } = all[0], holiday = all.find((r) => r.holiday), rows = all.filter((r) => !r.holiday);
  const groups = groupBy(rows, (r) => JSON.stringify([r.title, r.age, r.price])).sort((a, b) => b.length - a.length || a[0].title.localeCompare(b[0].title));
  return `<li class="ps" id="${venueId(venue.name)}" data-ps data-last="${rows.map((r) => r.last).sort().at(-1)}" data-ages="all"><h3>${esc(venue.name)}</h3>`
    + `<p class="ps-meta">${[venue.address && `<span data-ps-place>${esc(venue.address)}</span>`, venue.href && `<a href="${esc(venue.href)}" rel="noopener" aria-label="${esc(`Details: ${sport.name}, ${venue.name}`)}">Details</a>`].filter(Boolean).join(' · ')}</p>`
    + (holiday ? `<p class="ps-when" data-last="${holiday.last}" data-ps-holiday>School holiday times until ${esc(rowDate(holiday.last, 'en-GB').split(' ').slice(1).join(' '))}: see Details</p>` : '')
    + groups.map((g) => sessionsHtml(g, sport)).join('') + '</li>';
}

/** Who published the times, and the licence: on the page itself, as CC BY asks. */
function creditHtml(rows: SessionRow[]): string {
  const ops = [...new Set(rows.map((r) => r.operator))].map((o) => siteConfig.openSessions!.operators[o]);
  return `<p class="ps-meta" data-openactive-credit>Session times and prices: ${listed(ops.map(nameHtml))} (OpenActive), <a href="${LICENCE}" rel="license noopener">CC BY 4.0</a></p>`;
}

/** Better's name has no link: GLL's terms (owner 2 Jan 2027). */
const nameHtml = (o: { name: string; href?: string }): string => (o.href ? `<a href="${esc(o.href)}" rel="noopener">${esc(o.name)}</a>` : esc(o.name));

/** Whose facts the places without times are: the council's page (only where one is linked) and the feed with the addresses. */
const placeSources = (list: SessionVenue[], operator: string) => {
  const c = siteConfig.openSessions!, council = list.some((v) => v.href) ? { name: `${boroughName(list[0].borough)} City Council` } : null;
  return { council, feed: c.operators[operator], all: [...(council ? [council] : []), c.operators[operator]] };
};
function placesCredit(what: string, list: SessionVenue[], operator: string): string {
  const { council, feed } = placeSources(list, operator);
  const open = `${nameHtml(feed)} (OpenActive), <a href="${LICENCE}" rel="license noopener">CC BY 4.0</a>`;
  return council ? `<p class="ps-meta" data-council-credit>${what}: ${esc(council.name)}, <a href="${OGL}" rel="license noopener">Open Government Licence v3.0</a></p><p class="ps-meta" data-openactive-credit>Addresses${list.some((v) => !v.href) ? ', and centres without a council page' : ''}: ${open}</p>`
    : `<p class="ps-meta" data-openactive-credit>${what}: ${open}</p>`;
}
const courtsCredit = (slug: string): string => { const c = siteConfig.openSessions!; return placesCredit('Courts', courtsOf(c, slug), c.courts!.operator); };

/** The swimming page: a link to every centre, by borough (owner 1 Jan 2027). */
function centresHtml(boroughs: string[], rows: SessionRow[]): string {
  return `<nav data-ps-places aria-label="Centres">${boroughs.map((b) => `<div data-ps-jump="${b}"><p class="ps-meta"><a href="#${b}">${esc(boroughName(b))}</a></p><ul class="ps-jump">`
    + venuesOf(rows, b).map(([r]) => `<li><a href="#${venueId(r.venue.name)}" data-ps-to="${venueId(r.venue.name)}">${esc(r.venue.name)}</a></li>`).join('') + '</ul></div>').join('')}</nav>`;
}
const venuesOf = (rows: SessionRow[], borough: string): SessionRow[][] =>
  groupBy(rows.filter((r) => r.venue.borough === borough), (r) => r.venue.name).sort((x, y) => x[0].venue.name.localeCompare(y[0].venue.name));

const placeHtml = (v: SessionVenue, label: string): string =>
  `<li class="ps" data-place="${venueId(v.name)}"><h3>${esc(v.name)}</h3><p class="ps-meta">${esc(v.address!)}${v.href ? ` · <a href="${esc(v.href)}" rel="noopener" aria-label="${esc(`Council page: ${label}`)}">Council page</a>` : ''}</p></li>`;

/** Courts one books: no days and no times, in a section of their own (owner 2 Jan 2027). */
function courtsHtml(sport: OpenSport, alone: boolean): string {
  const courts = courtsOf(siteConfig.openSessions, sport.slug), c = siteConfig.openSessions!.courts!;
  if (!courts.length) return '';
  return `<section class="ps-section" id="courts" data-courts>${alone ? '<h2>Where to play</h2>' : `<h2>Where to play: courts to book in ${esc(boroughName(c.borough))}</h2>`}`
    + `<ul class="ps-rows">${courts.map((v) => placeHtml(v, `${sport.name}, ${v.name}`)).join('')}</ul></section>`;
}

/** The city's pools, first on the swimming page: a link to the council's page of each, no times (owner 2 Jan 2027). */
function poolsHtml(): string {
  const p = siteConfig.openSessions!.pools;
  if (!p) return '';
  const city = esc(boroughName(p.borough));
  return `<section class="ps-section" id="city-pools" data-city-pools><h2>Pools in ${city}</h2><ul class="ps-rows">${p.list.map((v) => placeHtml(v, v.name)).join('')}</ul>`
    + `<h3 id="free-swimming">Free swimming</h3><p>Only for people who live in the city of ${city}:</p><ul data-free-swimming><li>Aged 60 and over: all year</li><li>Aged 16 and under: in the school holidays</li></ul><p>Register at the pool with proof of age and address.</p>`
    + `<p class="ps-meta"><a href="${esc(p.councilHref)}" rel="noopener">Who can swim free, ${city} City Council</a></p>${placesCredit('Pools and free swimming', p.list, p.operator)}</section>`;
}

export function openSportHtml(sport: OpenSport, all: SessionRow[]): string {
  const swim = sport.slug === 'open-swim', rows = swim ? groupBy(all, (r) => JSON.stringify([r.venue.name, r.title, r.age, r.price])).flatMap(joinRuns) : all;
  const boroughs = boroughsOf(rows), courts = courtsHtml(sport, rows.length === 0);
  if (!rows.length && courts) return `${PARK_SPORTS_STYLE}<header class="lede"><h1>${esc(headingOf(sport, rows))}</h1></header>${courts}${courtsCredit(sport.slug)}`;
  const jumps = [...boroughs.map((b) => `<li data-ps-jump="${b}"><a href="#${b}">${esc(boroughName(b))}</a></li>`), ...(courts ? ['<li><a href="#courts">Courts to book</a></li>'] : [])];
  const pools = swim ? poolsHtml() : '';
  return `${PARK_SPORTS_STYLE}<header class="lede"><h1>${esc(headingOf(sport, rows))}</h1></header><div data-park-sport="${sport.slug}">`
    + pools + (swim ? `${pools ? '<h2>Times in the other boroughs</h2>' : ''}${centresHtml(boroughs, rows)}` : jumps.length > 1 ? `<ul class="ps-jump" aria-label="Boroughs">${jumps.join('')}</ul>` : '')
    + boroughs.map((b) => `<section class="ps-section" id="${b}" data-ps-section><h2>${esc(boroughName(b))}</h2><ul class="ps-rows">`
      + venuesOf(rows, b).map((g) => venueHtml(g, sport)).join('')
      + '</ul><button type="button" class="ps-more" data-ps-more hidden></button></section>').join('')
    + `</div>${courts}${creditHtml(rows)}${courts ? courtsCredit(sport.slug) : ''}`;
}

const COURTS_ABOUT = '<p>Courts you book yourself. The centre says when they are free and what they cost.</p>';
const ABOUT = '<p>Weekly times as the centres publish them, read once a day. Check the centre before you go on a bank holiday.</p>';

async function rowsNow(): Promise<SessionRow[]> {
  const sources = siteConfig.openSessions ? await getOpenSessions() : null;
  return sources ? sessionRows(sources, siteConfig.openSessions!, todayIn(siteConfig.timezone), buildNowMs()) : [];
}
const sourcesOf = (rows: SessionRow[]) => [...new Set(rows.map((r) => r.operator))].map((o) => siteConfig.openSessions!.operators[o]);

/** The paths of [team].astro: only the sports with MIN_SESSIONS a week now. */
export async function openSportPaths(): Promise<{ params: { team: string }; props: { openSport: string } }[]> {
  const rows = await rowsNow();
  if (rows.length) console.log(`[open-sessions] ${siteConfig.townId}: ${OPEN_SPORTS.map((s) => `${s.slug} ${sportRows(rows, s.slug).length}`).join(', ')}`);
  return openSports(rows, siteConfig.openSessions).map(({ sport }) => ({ params: { team: sport.slug }, props: { openSport: sport.slug } }));
}

const places = (rows: SessionRow[]): string => { const n = new Set(rows.map((r) => r.venue.name)).size; return n === 1 ? rows[0].venue.name : `${n} places`; };

export async function openSportPage(slug: string): Promise<HubPage> {
  const sport = OPEN_SPORTS.find((s) => s.slug === slug)!;
  return openSportMeta(sport, sportRows(await rowsNow(), slug));
}

const uniqueSources = <T extends { name: string }>(xs: T[]): T[] => [...new Map(xs.map((x) => [x.name, x])).values()];

export function openSportMeta(sport: OpenSport, rows: SessionRow[]): HubPage {
  const c = siteConfig.openSessions!, courts = courtsOf(c, sport.slug);
  if (rows.length === 0 && courts.length) {
    const h1 = headingOf(sport, rows);
    return { title: `${h1}: where to play`, h1, meta: null, noindex: false, html: openSportHtml(sport, rows), aboutHtml: COURTS_ABOUT, sources: placeSources(courts, c.courts!.operator).all,
      description: `${sport.name} courts to book at ${courts.length} leisure centres in ${boroughName(c.courts!.borough)}: ${listed(courts.map((v) => v.name))}, with addresses.` };
  }
  const has = rows.filter((r) => r.price).length * 2 > rows.length ? 'days, times and prices' : 'days and times';
  return {
    title: `${headingOf(sport, rows)}: ${has}`, h1: headingOf(sport, rows), meta: null, noindex: rows.length === 0,
    description: `${sport.name} at ${places(rows)} in ${listed(boroughsOf(rows).map(boroughName))}: the weekly sessions by centre, with ${has}.${sport.slug === 'open-swim' && c.pools ? ` And the ${c.pools.list.length} pools in ${boroughName(c.pools.borough)}.` : courts.length ? ` And courts to book in ${boroughName(c.courts!.borough)}.` : ''}`,
    html: openSportHtml(sport, rows), aboutHtml: ABOUT, sources: uniqueSources([...sourcesOf(rows), ...(courts.length ? placeSources(courts, c.courts!.operator).all : []), ...(sport.slug === 'open-swim' && c.pools ? placeSources(c.pools.list, c.pools.operator).all : [])]),
  };
}

/** "70 sessions a week in Oldham and Wigan, 2 places with courts in Manchester". */
function countText(sport: OpenSport, n: number, rows: SessionRow[]): string {
  const c = siteConfig.openSessions!, courts = courtsOf(c, sport.slug).length;
  return [n && `${n} session${n === 1 ? '' : 's'} a week in ${listed(boroughsOf(sportRows(rows, sport.slug)).map(boroughName))}`,
    courts && `${courts} ${courts === 1 ? 'place' : 'places'} with courts in ${boroughName(c.courts!.borough)}`,
    sport.slug === 'open-swim' && c.pools && `${c.pools.list.length} pools in ${boroughName(c.pools.borough)}`].filter(Boolean).join(', ');
}

export function openSportsListHtml(rows: SessionRow[]): string {
  return `${SPORT_LIST_STYLE}<ul class="ps-links" data-open-sports>`
    + openSports(rows, siteConfig.openSessions).map(({ sport, n }) => `<li class="ps-link"><a href="/sports/${sport.slug}/">${esc(sport.name)}</a><span class="ps-meta">${esc(countText(sport, n, rows))}</span></li>`).join('') + '</ul>';
}

/** The hub counts the courts of every sport: all of them credited. */
const hubCredit = (): string => { const c = siteConfig.openSessions!.courts; return c ? placesCredit('Courts', Object.values(c.venues), c.operator) : ''; };

/** /sports/: the list of those pages. */
export async function openSportsHub(): Promise<HubPage> {
  const rows = (await rowsNow()), open = openSports(rows, siteConfig.openSessions), shown = rows.filter((r) => open.some((o) => o.sport.slug === r.sport));
  const names = open.filter((o) => o.n > 0).map((o) => o.sport.name.toLowerCase()), courts = open.filter((o) => o.n === 0).map((o) => o.sport.name.toLowerCase());
  const h1 = 'Where to play sport in Greater Manchester';
  return {
    title: h1, h1, meta: null, noindex: open.length === 0,
    description: `Weekly sessions at leisure centres across Greater Manchester: ${listed(names)}, with days, times and prices.${courts.length ? ` And ${listed(courts)} courts to book.` : ''}`,
    html: `${PARK_SPORTS_STYLE}<header class="lede"><h1>${h1}</h1></header>${openSportsListHtml(rows)}${shown.length ? creditHtml(shown) : ''}${hubCredit()}`,
    aboutHtml: ABOUT, sources: uniqueSources([...sourcesOf(shown), ...(siteConfig.openSessions!.courts ? placeSources(Object.values(siteConfig.openSessions!.courts.venues), siteConfig.openSessions!.courts.operator).all : [])]),
  };
}
