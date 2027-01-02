/** /sports/<sport>/ in a town with SiteConfig.parkSports, and the list of those sports on /sports/ (owner 27 Dec 2026; Chicago). Rules for a row:
 *  lib/park-sports.ts. HTML strings with their own <style>, as the other /sports/ pages; the browser part is lib/client/park-sports.ts.
 *
 *  Resident question: where near me can I play or learn this sport, on which days, what does it cost and where do I sign up? */
import { siteConfig } from './site-config';
import { getParkSports } from './db';
import { todayIn } from './city-answers';
import { esc } from './ui/ui-html';
import { zipPointsFor } from './zip-points';
import { PORTAL_SOURCES } from './data-portal';
import { PARK_SPORTS, cardsOf, parkSportsInArea, poolsOf, swimName, sectionsOf, titleBeside, unclearDates, unreadAdaptive, unreadPlaces, unreadVeterans, type AgeGroup, type Kind, type ParkCard, type ParkSection, type ParkActivity, type ParkSport, type SessionLine } from './park-sports';
import type { HubPage } from './sports-hub-page';

const AGES: { id: AgeGroup; label: string }[] = [{ id: 'adult', label: 'Adult' }, { id: 'senior', label: 'Senior' }, { id: 'youth', label: 'Youth' }, { id: 'all', label: 'All ages' }];
const KIND_LABEL: Record<Exclude<Kind, 'class'>, string> = { open: 'Open', league: 'League', event: 'Event' };

/** The rows of /sports/ in lib/open-sessions-page.gb.ts; here because the spelling gate reads the CSS word 'center' as American. */
export const SPORT_LIST_STYLE = '<style>.ps-link{display:flex;justify-content:space-between;align-items:center;gap:var(--ui-3);min-height:44px;border-top:1px solid var(--rule)}.ps-link .ps-meta{text-align:right}.ps-link{padding:var(--ui-2) 0}.ps-link a{font-weight:600}.ps-links{list-style:none;margin:var(--ui-3) 0;padding:0}</style>';
/** Also for lib/open-sessions-page.gb.ts. */
export const PARK_SPORTS_STYLE = `<style>
.ps-tools{display:flex;flex-wrap:wrap;gap:var(--ui-2) var(--ui-4);align-items:center;margin:var(--ui-3) 0;font-family:var(--font-ui);font-size:var(--ui-meta)}
.ps-tools form,.ps-ages{display:flex;flex-wrap:wrap;gap:var(--ui-1);align-items:center}.ps-tools [hidden]{display:none}
.ps-tools label,.ps-ages span,.ps-status{color:var(--ink-soft)}
.ps-tools input{width:6.5rem;min-height:44px;padding:0.4rem 0.6rem;font:inherit;border:1px solid var(--rule);border-radius:var(--ui-radius);background:var(--ui-surface-1);color:inherit}
.ps-tools button,.ps-more{min-height:44px;padding:0.4rem 0.9rem;font:inherit;font-family:var(--font-ui);border:0;border-radius:999px;background:var(--ui-surface-2);color:var(--ink);cursor:pointer}
.ps-tools button[aria-pressed=true]{background:var(--accent);color:#fff}
.ps-jump{display:flex;flex-wrap:wrap;gap:0 var(--ui-3);margin:0 0 var(--ui-3);padding:0;list-style:none;font-family:var(--font-ui);font-size:0.875rem}.ps-jump a{display:inline-flex;align-items:center;min-height:44px}
.ps-jump [hidden],.ps-section[hidden],.ps[hidden],.ps-more[hidden]{display:none}
.ps-section{margin:0 0 var(--ui-5);scroll-margin-top:var(--ui-5)}.ps-section h2{margin:0 0 var(--ui-1)}
.ps-section[data-courts],.ps-section[data-city-pools]{margin-top:var(--ui-4)}[data-city-pools]>h3{margin:var(--ui-5) 0 var(--ui-1)}.ps-rows{list-style:none;margin:0;padding:0}.ps{padding:0.75rem 0;border-top:1px solid var(--rule)}
.ps h3{margin:0;font-size:1.0625rem}.ps p{margin:0.125rem 0 0;overflow-wrap:anywhere}
.ps-meta{font-family:var(--font-ui);font-size:0.875rem;font-variant-numeric:tabular-nums;color:var(--ink-soft)}.ps-when{font-family:var(--font-ui);font-size:0.9375rem;font-variant-numeric:tabular-nums}
.ps-lines{list-style:none;margin:0.125rem 0 0;padding:0}.ps-lines li{padding:0.125rem 0;overflow-wrap:anywhere}.ps-lines [hidden]{display:none}
.ps-swim{margin-top:var(--ui-2)}.ps-swim[hidden]{display:none}.ps-swim b{font-weight:600}
.ps-day{display:inline-block;margin-right:var(--ui-2)}.ps-day a{display:inline-flex;align-items:center;min-height:44px}
.ps-meta a{font-weight:600}[data-ps-places] .ps-meta{margin:0}.ps{scroll-margin-top:var(--ui-5)}.ps-distance{color:var(--accent);font-weight:600}
</style>`;

const dot = (xs: (string | null | false | undefined)[]) => xs.filter(Boolean).join(' · ');

const listed = (xs: (string | null)[]) => xs.filter(Boolean).join(', ');

const link = (url: string, words: string, about: string) => `<a href="${esc(url)}" rel="noopener" aria-label="${esc(about)}">${esc(words)}</a>`;

/** Never "Register": not everything is signed up for online, and the page behind the link says how (owner 30 Dec 2026). */
const LINK_WORD = 'Details';

function lineHtml(l: SessionLine, about: string): string {
  const off = l.off ? `<span data-ps-off>Not on ${esc(l.off)}</span> · ` : '';
  return `<li data-last="${esc(l.last)}"><span class="ps-when">${esc(dot([l.when, l.period]))}</span> · <span class="ps-meta">${off}`
    + (l.days.length === 0 ? link(l.url, LINK_WORD, `${LINK_WORD}: ${about}, ${l.when}`)
      : `${LINK_WORD}: ${l.days.map((d) => `<span class="ps-day" data-last="${esc(d.last)}">${link(d.url, d.label, `${LINK_WORD}: ${about}, ${d.label}, ${l.when}`)}</span>`).join(' ')}`) + '</span></li>';
}

/** The head of a row: where, with the point for the ZIP search. */
const headHtml = (r: ParkCard): string => `<li class="ps" data-ps data-last="${esc(r.last)}" data-ages="${r.ages.join(',')}"${r.lat != null && r.lon != null ? ` data-lat="${r.lat.toFixed(4)}" data-lon="${r.lon.toFixed(4)}"` : ''}>`
  + (r.offsite ? `<h3>${esc(r.title)}</h3><p class="ps-meta">${r.offsite.runBy ? `Run by ${esc(r.offsite.runBy)} · ` : ''}<span data-ps-place>Place: ${esc(r.offsite.place ?? 'see Details')}</span></p>` : `<h3>${esc(r.park)}</h3>`)
  + (r.area || r.address ? `<p class="ps-meta" data-ps-place>${esc(dot([r.area, r.address && [r.address, r.zip].filter(Boolean).join(', ')]))}</p>` : '');
const linesHtml = (r: ParkCard): string => `<ul class="ps-lines">${r.lines.map((l) => lineHtml(l, listed([r.title, r.offsite ? r.offsite.runBy && `run by ${r.offsite.runBy}` : r.park]))).join('')}</ul>`;

/** /sports/open-swim/: one row a pool, its swims under it; the age choice works on each swim (data-ps-group). */
const poolHtml = ({ pool, swims }: ReturnType<typeof poolsOf>[number]): string => headHtml(pool)
  + swims.map((c) => `<div class="ps-swim" data-ps-group data-last="${esc(c.last)}" data-ages="${c.ages.join(',')}"><p><b>${esc(dot([swimName(c.title), c.age, c.fee]))}</b></p>${linesHtml(c)}</div>`).join('') + '</li>';

function rowHtml(r: ParkCard, sport: ParkSport): string {
  const title = r.offsite ? '' : titleBeside(r.title, sport);  // held elsewhere: the title is the heading
  // Among adaptive sports a class is the usual thing and is not named (owner 27 Dec 2026).
  const facts = dot([sport.slug === 'adaptive' && !r.league && r.kind !== 'class' && KIND_LABEL[r.kind], r.age, r.league, r.fee]);
  return headHtml(r) + (title ? `<p>${esc(title)}</p>` : '')
    + (facts ? `<p class="ps-meta">${esc(facts)}</p>` : '')
    + linesHtml(r) + '</li>';
}

export function parkSportHtml(sport: ParkSport, sections: ParkSection[], zipPoints: Record<string, number[]> | null): string {
  const rows = sections.flatMap((s) => s.rows);
  const lists = sport.parts ? (rows.length ? [{ id: 'pools', title: 'Pools', items: poolsOf(sections).map(poolHtml) }] : [])
    : sections.map((s) => ({ id: s.id, title: s.title, items: cardsOf(s.rows).map((r) => rowHtml(r, sport)) }));
  const ages = AGES.filter((a) => rows.some((r) => r.ages.includes(a.id)));
  return `${PARK_SPORTS_STYLE}<header class="lede"><h1>${esc(sport.h1)}</h1></header><div data-park-sport="${esc(sport.slug)}"><div class="ps-tools">`
    + (zipPoints ? `<form data-ps-zip hidden><label for="ps-zip">Your ZIP code</label><input id="ps-zip" name="zip" autocomplete="postal-code" inputmode="numeric" maxlength="5" placeholder="60640"><button type="submit">Nearest first</button>`
      + `<span class="ps-status" data-ps-status aria-live="polite"></span><script type="application/json" data-ps-zip-points>${JSON.stringify(zipPoints)}</script></form>` : '')
    + (ages.length > 1 ? `<div class="ps-ages" role="group" aria-label="Age" data-ps-ages hidden><span aria-hidden="true">Age</span>${ages.map((a) => `<button type="button" aria-pressed="false" data-age="${a.id}">${a.label}</button>`).join('')}</div>` : '')
    + '</div>'
    + (lists.length > 1 ? `<ul class="ps-jump" aria-label="${sport.match ? 'On this page' : 'Sports'}">${lists.map((s) => `<li data-ps-jump="${s.id}"><a href="#${s.id}">${esc(s.title)}</a></li>`).join('')}</ul>` : '')
    + lists.map((s) => `<section class="ps-section" id="${s.id}" data-ps-section><h2>${esc(s.title)}</h2><ul class="ps-rows">${s.items.join('')}</ul>`
      + '<button type="button" class="ps-more" data-ps-more hidden></button></section>').join('')
    + '</div>';
}

const areaNames = () => new Map((siteConfig.areas?.list ?? []).map((a) => [a.slug, a.name] as const));

/** The paths of [team].astro for this town's park sports; none before the first read. */
export async function parkSportPaths(): Promise<{ params: { team: string }; props: { parkSport: string } }[]> {
  const snap = await getParkSports();
  if (!snap) return [];
  const unread = unreadAdaptive(snap.rows);
  const veterans = unreadVeterans(snap.rows);
  if (veterans.length) console.warn(`::warning::[park-sports] not on /sports/veterans/ until read by hand (lib/park-sports.ts VETERANS_TITLES): ${veterans.join('; ')}`);
  if (unread.length) console.warn(`::warning::[park-sports] not on /sports/adaptive/ until read by hand (lib/park-sports.ts ADAPTIVE_TITLES): ${unread.join('; ')}`);
  const places = unreadPlaces(snap.rows);
  if (places.length) console.warn(`::warning::[park-sports] a place unclear or without a point (lib/park-sports.ts VENUES): ${places.join('; ')}`);
  const unclear = unclearDates(snap.rows, todayIn(siteConfig.timezone));
  if (unclear.length) console.warn(`::warning::[park-sports] days with an unclear time, not shown (the registration site's own dates): ${unclear.join('; ')}`);
  return PARK_SPORTS.map((s) => ({ params: { team: s.slug }, props: { parkSport: s.slug } }));
}

/** No session left: noindex, whatever the launch allowlist says. */
export const sportNoindex = (sections: ParkSection[]): boolean => sections.every((s) => s.rows.length === 0);

export async function parkSportPage(slug: string): Promise<HubPage> {
  const sport = PARK_SPORTS.find((s) => s.slug === slug)!;
  const snap = (await getParkSports())!;
  const sections = sectionsOf(sport, snap.rows, todayIn(siteConfig.timezone), areaNames());
  const rows = new Set(sections.flatMap((s) => s.rows.map((r) => r.id))).size;
  console.log(`[park-sports] ${siteConfig.townId} /sports/${slug}/: ${rows} activities; ${sections.map((s) => `${s.title} ${s.rows.length}`).join(', ')}`);
  const cpd = PORTAL_SOURCES.find((s) => s.kind === 'cpd_portal_events')!;
  return {
    title: sport.h1, h1: sport.h1, meta: null, noindex: sportNoindex(sections),
    description: sport.what ? `${sport.name} in Chicago's parks: ${sport.what}.` : sport.match ? `${sport.name} in Chicago's parks: ${(sport.openTitle ?? 'Open play').toLowerCase()} and classes by park, with days, times, ages, prices and a link to the details.`
      : "Wheelchair basketball, sled hockey, goalball, swimming and more in Chicago's parks, by sport, with places, days, times, ages and a link to the details.",
    html: parkSportHtml(sport, sections, zipPointsFor(siteConfig.townId)),
    aboutHtml: '', sources: [{ name: cpd.name, href: cpd.homeUrl }, { name: 'City of Chicago Data Portal', href: cpd.datasetUrl }],
  };
}

/** The sports with a page, first on /sports/; '' before the first read. */
export async function parkSportsListHtml(): Promise<string> {
  const snap = await getParkSports();
  return snap ? parkSportsList(snap.rows, todayIn(siteConfig.timezone)) : '';
}

/** A sport without a session left is not in the list, and its page is noindex (sportNoindex), so out of the sitemap, until new ones are read. */
export function parkSportsList(list: ParkActivity[], today: string): string {
  const items = PARK_SPORTS.map((s) => ({ s, rows: sectionsOf(s, list, today, new Map()).flatMap((x) => x.rows) })).filter((x) => x.rows.length > 0)
    .map(({ s, rows }) => ({ s, parks: new Set(rows.filter((r) => r.address).map((r) => r.park)).size }));
  if (!items.length) return '';
  return `<style>.ps-link{display:flex;justify-content:space-between;align-items:center;gap:var(--ui-3);min-height:44px;border-top:1px solid var(--rule)}.ps-link a{font-weight:600}</style>`
    + `<section class="hg-week" data-park-sports aria-labelledby="park-sports"><h2 class="hg-h" id="park-sports">Sports in the parks</h2><ul class="hg-rows">`
    + items.map(({ s, parks }) => `<li class="ps-link"><a href="/sports/${s.slug}/">${esc(s.name)}</a>${parks ? `<span class="hg-meta">${parks} ${parks === 1 ? 'park' : 'parks'}</span>` : ''}</li>`).join('')
    + '</ul></section>';
}

/** The sections a sport's page has now ('adaptive' -> ['wheelchair-basketball', ..., 'bowling']), for a link to one of them. */
export async function parkSportSectionIds(slug: string): Promise<string[]> {
  const snap = await getParkSports();
  return snap ? sectionsOf(PARK_SPORTS.find((s) => s.slug === slug)!, snap.rows, todayIn(siteConfig.timezone), areaNames()).map((s) => s.id) : [];
}

/** The block of an area page; empty before the first read or without a sport there. */
export async function areaParkSports(areaSlug: string): Promise<{ slug: string; name: string; parks: string[] }[]> {
  const snap = await getParkSports();
  return snap ? parkSportsInArea(snap.rows, areaSlug, todayIn(siteConfig.timezone)) : [];
}
