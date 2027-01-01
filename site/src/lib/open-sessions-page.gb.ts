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
import { OPEN_SPORTS, joinRuns, openSports, sessionRows, sportRows, type OpenSport, type SessionRow } from './open-sessions';
import type { HubPage } from './sports-hub-page';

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
  const boroughs = boroughsOf(rows);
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
    + `<p class="ps-meta">${venue.address ? `<span data-ps-place>${esc(venue.address)}</span> · ` : ''}<a href="${esc(venue.href)}" rel="noopener" aria-label="${esc(`Details: ${sport.name}, ${venue.name}`)}">Details</a></p>`
    + (holiday ? `<p class="ps-when" data-last="${holiday.last}" data-ps-holiday>School holiday times until ${esc(rowDate(holiday.last, 'en-GB').split(' ').slice(1).join(' '))}: see Details</p>` : '')
    + groups.map((g) => sessionsHtml(g, sport)).join('') + '</li>';
}

/** Who published the times, and the licence: on the page itself, as CC BY asks. */
function creditHtml(rows: SessionRow[]): string {
  const ops = [...new Set(rows.map((r) => r.operator))].map((o) => siteConfig.openSessions!.operators[o]);
  return `<p class="ps-meta" data-openactive-credit>Session times and prices: ${listed(ops.map((o) => `<a href="${esc(o.href)}" rel="noopener">${esc(o.name)}</a>`))} (OpenActive), <a href="${LICENCE}" rel="license noopener">CC BY 4.0</a></p>`;
}

/** The swimming page: a link to every centre, by borough (owner 1 Jan 2027). */
function centresHtml(boroughs: string[], rows: SessionRow[]): string {
  return `<nav data-ps-places aria-label="Centres">${boroughs.map((b) => `<div data-ps-jump="${b}"><p class="ps-meta"><a href="#${b}">${esc(boroughName(b))}</a></p><ul class="ps-jump">`
    + venuesOf(rows, b).map(([r]) => `<li><a href="#${venueId(r.venue.name)}" data-ps-to="${venueId(r.venue.name)}">${esc(r.venue.name)}</a></li>`).join('') + '</ul></div>').join('')}</nav>`;
}
const venuesOf = (rows: SessionRow[], borough: string): SessionRow[][] =>
  groupBy(rows.filter((r) => r.venue.borough === borough), (r) => r.venue.name).sort((x, y) => x[0].venue.name.localeCompare(y[0].venue.name));

export function openSportHtml(sport: OpenSport, all: SessionRow[]): string {
  const swim = sport.slug === 'open-swim', rows = swim ? groupBy(all, (r) => JSON.stringify([r.venue.name, r.title, r.age, r.price])).flatMap(joinRuns) : all;
  const boroughs = boroughsOf(rows);
  return `${PARK_SPORTS_STYLE}<header class="lede"><h1>${esc(headingOf(sport, rows))}</h1></header><div data-park-sport="${sport.slug}">`
    + (swim ? centresHtml(boroughs, rows) : boroughs.length > 1 ? `<ul class="ps-jump" aria-label="Boroughs">${boroughs.map((b) => `<li data-ps-jump="${b}"><a href="#${b}">${esc(boroughName(b))}</a></li>`).join('')}</ul>` : '')
    + boroughs.map((b) => `<section class="ps-section" id="${b}" data-ps-section><h2>${esc(boroughName(b))}</h2><ul class="ps-rows">`
      + venuesOf(rows, b).map((g) => venueHtml(g, sport)).join('')
      + '</ul><button type="button" class="ps-more" data-ps-more hidden></button></section>').join('')
    + `</div>${creditHtml(rows)}`;
}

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
  return openSports(rows).map(({ sport }) => ({ params: { team: sport.slug }, props: { openSport: sport.slug } }));
}

const places = (rows: SessionRow[]): string => { const n = new Set(rows.map((r) => r.venue.name)).size; return n === 1 ? rows[0].venue.name : `${n} places`; };

export async function openSportPage(slug: string): Promise<HubPage> {
  const sport = OPEN_SPORTS.find((s) => s.slug === slug)!;
  const rows = sportRows(await rowsNow(), slug);
  return {
    title: `${headingOf(sport, rows)}: days, times and prices`, h1: headingOf(sport, rows), meta: null, noindex: rows.length === 0,
    description: `${sport.name} at ${places(rows)} in ${listed(boroughsOf(rows).map(boroughName))}: the weekly sessions by centre, with days, times and prices.`,
    html: openSportHtml(sport, rows), aboutHtml: ABOUT, sources: sourcesOf(rows),
  };
}

export function openSportsListHtml(rows: SessionRow[]): string {
  return `${SPORT_LIST_STYLE}<ul class="ps-links" data-open-sports>`
    + openSports(rows).map(({ sport, n }) => `<li class="ps-link"><a href="/sports/${sport.slug}/">${esc(sport.name)}</a><span class="ps-meta">${n} sessions a week in ${esc(listed(boroughsOf(sportRows(rows, sport.slug)).map(boroughName)))}</span></li>`).join('') + '</ul>';
}

/** /sports/: the list of those pages. */
export async function openSportsHub(): Promise<HubPage> {
  const rows = (await rowsNow()), open = openSports(rows), shown = rows.filter((r) => open.some((o) => o.sport.slug === r.sport));
  const names = open.map((o) => o.sport.name.toLowerCase());
  const h1 = 'Where to play sport in Greater Manchester';
  return {
    title: h1, h1, meta: null, noindex: open.length === 0,
    description: `Weekly sessions at leisure centres across Greater Manchester: ${listed(names)}, with days, times and prices.`,
    html: `${PARK_SPORTS_STYLE}<header class="lede"><h1>${h1}</h1></header>${openSportsListHtml(rows)}${shown.length ? creditHtml(shown) : ''}`,
    aboutHtml: ABOUT, sources: sourcesOf(shown),
  };
}
