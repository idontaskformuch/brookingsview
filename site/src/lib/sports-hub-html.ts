/** The sports hub's markup as strings (sports-deep S6, owner 2026-12-04), like lib/weather-html.ts. Why strings and not .astro
 *  components: /sports/ is one route file shared with Moreno Valley's regional page (pages/sports.astro). Astro bundles the CSS of every
 *  component a page module imports into that page, so a hub component imported there would change Moreno's /sports/ HTML. A plain TS
 *  module adds no CSS; the hub's styles travel in its own <style> (HUB_CSS). Data: lib/sports-hub.ts. No town names, no prose:
 *  every word is a data field or a template from strings/<country>/sports.json `hub`. */
import { sectionHeaderHtml } from './ui/ui-html';
import { MAX_ROWS, fill, safeHref, type HubDay, type HubGame, type HubStrings, type RegisterSport } from './sports-hub';

const esc = (v: unknown): string =>
  String(v ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const whereOf = (g: HubGame, groundShown?: string | null): string =>
  [g.venue, g.venue !== groundShown && g.place && (g.distance ? `${g.place}, ${g.distance}` : g.place)].filter(Boolean).join(' · ');

const srcLink = (g: HubGame, cls: string): string => {
  const href = safeHref(g.href);
  return href ? `<a class="${esc(cls)}" href="${esc(href)}" rel="noopener" data-hub-source>${esc(g.sourceDomain)}</a>` : '';
};

const rowAttrs = (g: HubGame): string => ` data-hub-row data-ymd="${esc(g.ymd)}"${g.place ? ` data-place="${esc(g.place)}"` : ''}`
  + `${g.distance ? ' data-distance' : ''}${g.venueUnknown ? ` data-venue-unknown="${esc(g.venue)}"` : ''}${g.sportmonks ? ` data-sportmonks="${esc(g.title)}"` : ''}`;

/** One game as a compact row: kick-off left (with the date over it when `showDay`), the match in serif, venue (+ town, distance),
 *  sport/competition and the source link; a final's score on the right. */
export function gameRowHtml(g: HubGame, opts: { showDay?: boolean; sport?: string | null; groundShown?: string | null; hideCompetition?: boolean } = {}): string {
  const where = whereOf(g, opts.groundShown);
  const meta = [opts.sport, opts.hideCompetition ? null : g.competition].filter(Boolean).map((m) => `<span>${esc(m)}</span>`).join('');
  const score = g.result ? `<span class="hub-row__score" aria-label="${esc(`${g.home} ${g.scoreHome}, ${g.away} ${g.scoreAway}`)}">${esc(g.result)}</span>` : '';
  return `<li class="hub-row${opts.showDay ? ' hub-row--day' : ''}"${rowAttrs(g)}><span class="hub-row__when">${opts.showDay ? `<span class="hub-row__day">${esc(g.day)}</span>` : ''}`
    + (g.time ? `<span class="hub-row__time${opts.showDay ? ' hub-row__time--sub' : ''}">${esc(g.time)}</span>` : '') + `</span>`
    + `<span class="hub-row__main"><span class="hub-row__title">${esc(g.title)}</span>${where ? `<span class="hub-row__where">${esc(where)}</span>` : ''}`
    + `<span class="hub-row__meta">${meta}${srcLink(g, 'hub-row__src')}</span></span>${score}</li>`;
}

/** The one featured game: kicker, the match, day + kick-off, venue, competition, source. */
export function nextMatchHtml(g: HubGame, label: string, sport: string): string {
  const where = whereOf(g);
  return `<article class="hub-next"${rowAttrs(g)} data-hub-next><p class="hub-next__kicker">${esc(label)} · ${esc(sport)}</p>`
    + `<h2 class="hub-next__title">${esc(g.title)}</h2><p class="hub-next__when"><time datetime="${esc(g.ymd)}">${esc(g.day)}</time> · ${esc(g.time)}</p>`
    + (where ? `<p class="hub-next__where">${esc(where)}</p>` : '')
    + `<p class="hub-next__meta">${g.competition ? `<span>${esc(g.competition)}</span>` : ''}${srcLink(g, 'hub-next__src')}</p></article>`;
}

/** A day block: heading with the date, digest, the town's rows, then the around group in its own box. */
export function dayHtml(d: HubDay, aroundLabel: string, sportOf: (g: HubGame) => string): string {
  const rows = (list: HubGame[]) => list.map((g) => gameRowHtml(g, { sport: sportOf(g) })).join('');
  return `<section class="hub-day"><h3 class="hub-day__label"><time datetime="${esc(d.ymd)}">${esc(d.label)}</time></h3>`
    + (d.digest ? `<p class="hub-day__digest">${esc(d.digest)}</p>` : '')
    + (d.town.length ? `<ul class="hub-rows">${rows(d.town)}</ul>` : '')
    + (d.around.length ? `<div class="hub-around"><p class="hub-around__h">${esc(aroundLabel)}</p><ul class="hub-rows">${rows(d.around)}</ul></div>` : '')
    + `</section>`;
}

/** Latest results as tiles; the score is the largest thing in a tile (a measure, principle 1). */
export function resultsHtml(games: HubGame[]): string {
  return `<ul class="hub-res">${games.map((g) => `<li class="hub-res__tile"${rowAttrs(g)}>`
    + `<p class="hub-res__day"><time datetime="${esc(g.ymd)}">${esc(g.day)}</time>${g.competition ? ` · ${esc(g.competition)}` : ''}</p>`
    + `<p class="hub-res__line" aria-label="${esc(`${g.home} ${g.scoreHome}, ${g.away} ${g.scoreAway}`)}"><span class="hub-res__team">${esc(g.home)}</span>`
    + `<span class="hub-res__score">${esc(g.result)}</span><span class="hub-res__team hub-res__team--away">${esc(g.away)}</span></p>`
    + `${srcLink(g, 'hub-res__src')}</li>`).join('')}</ul>`;
}

/** Every team per sport; teams with a source first (their own page), the rest behind a tap after MAX_ROWS. */
export function registerHtml(sports: RegisterSport[], s: HubStrings): string {
  const item = (e: RegisterSport['entries'][number]) => !safeHref(e.href) ? '' :
    `<li class="hub-reg__item${e.internal ? ' hub-reg__item--own' : ''}"><a href="${esc(safeHref(e.href))}"${e.internal ? '' : ' rel="noopener"'}>${esc(e.name)}</a></li>`;
  return `<div class="hub-reg">${sports.map((sp) => `<section class="hub-reg__sport"><h3 class="hub-reg__label">${esc(sp.label)}</h3>`
    + `<ul class="hub-reg__list">${sp.entries.slice(0, MAX_ROWS).map(item).join('')}</ul>`
    + (sp.entries.length > MAX_ROWS
      ? `<details class="hub-reg__more"><summary>${esc(fill(s.more_clubs, { n: sp.entries.length - MAX_ROWS }))}</summary><ul class="hub-reg__list">${sp.entries.slice(MAX_ROWS).map(item).join('')}</ul></details>`
      : '')
    + `</section>`).join('')}</div>`;
}

/** The page's H1 and one meta line under it. */
export const ledeHtml = (h1: string, meta?: string | null): string =>
  `<header class="hub-lede"><h1>${esc(h1)}</h1>${meta ? `<p class="hub-lede__meta">${esc(meta)}</p>` : ''}</header>`;

export const sectionHtml = (title: string, body: string, cls = ''): string =>
  `<section class="hub-sec${cls ? ` ${cls}` : ''}">${sectionHeaderHtml({ title, level: 2 })}${body}</section>`;

/** The /sports/ hub body: next match -> this week -> latest results -> teams and clubs. Sections without data are left out. */
export function hubBodyHtml(p: {
  h1: string; meta?: string | null; s: HubStrings; next: HubGame | null; nextSport: string; days: HubDay[]; aroundLabel: string; sportOf: (g: HubGame) => string;
  results: HubGame[]; register: RegisterSport[]; /** HTML under the heading: the town's own pages on where to play. */ first?: string;
}): string {
  return ledeHtml(p.h1, p.meta) + (p.first ?? '')
    + (p.next ? nextMatchHtml(p.next, p.s.next_heading, p.nextSport) : '')
    + (p.days.length ? sectionHtml(p.s.week_heading, p.days.map((d) => dayHtml(d, p.aroundLabel, p.sportOf)).join(''), 'hub-week') : '')
    + (p.results.length ? sectionHtml(p.s.results_heading, resultsHtml(p.results)) : '')
    + (p.register.length ? sectionHtml(p.s.register_heading, registerHtml(p.register, p.s)) : '');
}

/** The hub's styles, emitted once per page in a <style> (see the header for why not component CSS). Tokens from design/ui-tokens.css. */
export const HUB_CSS = `
.hub-lede{max-width:40rem;margin-bottom:var(--ui-4)}
.hub-lede__meta{margin:var(--ui-1) 0 0;font-family:var(--font-ui);font-size:.9375rem;color:var(--ink-soft)}
.hub-sec{margin:0 0 var(--ui-5)}
.hub-next{margin:0 0 var(--ui-5);padding:var(--ui-4);border-radius:var(--ui-radius);background:var(--ui-surface-2);border-top:4px solid var(--accent);font-family:var(--font-ui);font-variant-numeric:tabular-nums}
.hub-next__kicker{margin:0 0 var(--ui-1);font-size:.8125rem;font-weight:700;letter-spacing:.06em;text-transform:uppercase;color:var(--ink-soft)}
.hub-next__title{margin:0 0 var(--ui-2);font-family:var(--font-head);font-size:clamp(1.375rem,4vw,1.75rem);font-weight:700;line-height:1.15;color:var(--ink)}
.hub-next__when{margin:0;font-size:1.0625rem;font-weight:700;color:var(--ink)}
.hub-next__where{margin:var(--ui-1) 0 0;font-size:.9375rem;color:var(--ink)}
.hub-next__meta,.hub-row__meta{display:flex;flex-wrap:wrap;gap:0 var(--ui-2);font-size:var(--ui-meta);color:var(--ink-soft)}
.hub-next__meta{margin:var(--ui-2) 0 0}
.hub-next__meta>*+*::before,.hub-row__meta>*+*::before{content:'·';margin-right:var(--ui-2)}
.hub-next__src,.hub-row__src,.hub-res__src{color:var(--ink-soft)}
.hub-day{margin:0 0 var(--ui-5)}
.hub-day__label{margin:0 0 .25rem;font-family:var(--font-ui);font-size:.8125rem;font-weight:700;letter-spacing:.06em;text-transform:uppercase;color:var(--ink)}
.hub-day__digest{margin:0 0 .5rem;font-family:var(--font-ui);font-size:.9375rem;color:var(--ink-soft);font-variant-numeric:tabular-nums}
.hub-rows{list-style:none;margin:0;padding:0;border-bottom:1px solid var(--rule)}
.hub-around{margin:.75rem 0 0;padding:.5rem .75rem .25rem;border-radius:var(--ui-radius);background:var(--ui-surface-2)}
.hub-around__h{margin:0 0 .25rem;font-family:var(--font-ui);font-size:.8125rem;font-weight:700;letter-spacing:.04em;text-transform:uppercase;color:var(--ink-soft)}
.hub-around .hub-rows{border-bottom:0}
.hub-row{list-style:none;display:grid;grid-template-columns:4.25rem minmax(0,1fr) auto;gap:var(--ui-3);padding:var(--ui-3) 0;border-top:1px solid var(--rule);font-family:var(--font-ui);font-variant-numeric:tabular-nums}
.hub-row--day{grid-template-columns:5.75rem minmax(0,1fr) auto}
.hub-row__when{display:flex;flex-direction:column;gap:.1rem}
.hub-row__day,.hub-row__time{font-weight:700;color:var(--ink);white-space:nowrap}
.hub-row__day{font-size:.9375rem}
.hub-row__time--sub{font-weight:400;font-size:var(--ui-meta);color:var(--ink-soft)}
.hub-row__main{display:flex;flex-direction:column;gap:.2rem;min-width:0}
.hub-row__title{font-family:var(--font-head);font-size:1.0625rem;font-weight:600;line-height:1.25;color:var(--ink);overflow-wrap:anywhere}
.hub-row__where{font-size:.875rem;color:var(--ink)}
.hub-row__score{align-self:center;font-weight:700;font-size:1.125rem;color:var(--ink);white-space:nowrap}
.hub-res{list-style:none;margin:0;padding:0;display:grid;gap:var(--ui-3);grid-template-columns:repeat(auto-fill,minmax(15rem,1fr))}
.hub-res__tile{padding:var(--ui-3);border-radius:var(--ui-radius);background:var(--ui-surface-2);font-family:var(--font-ui);font-variant-numeric:tabular-nums}
.hub-res__day{margin:0 0 var(--ui-2);font-size:var(--ui-meta);color:var(--ink-soft)}
.hub-res__line{margin:0;display:grid;grid-template-columns:minmax(0,1fr) auto minmax(0,1fr);align-items:center;gap:var(--ui-2)}
.hub-res__team{font-weight:600;font-size:.9375rem;line-height:1.2;color:var(--ink);overflow-wrap:anywhere}
.hub-res__team--away{text-align:right}
.hub-res__score{font-size:1.5rem;font-weight:700;color:var(--ink);white-space:nowrap}
.hub-res__src{display:inline-block;margin-top:var(--ui-2);font-size:var(--ui-meta)}
.hub-reg{display:grid;gap:var(--ui-4) var(--ui-5);grid-template-columns:repeat(auto-fill,minmax(14rem,1fr))}
.hub-reg__label{margin:0 0 var(--ui-1);font-family:var(--font-ui);font-size:.8125rem;font-weight:700;letter-spacing:.06em;text-transform:uppercase;color:var(--ink)}
.hub-reg__list{list-style:none;margin:0;padding:0;border-top:1px solid var(--rule)}
.hub-reg__item{padding:.4rem 0;border-bottom:1px solid var(--rule);font-family:var(--font-ui);font-size:.9375rem}
.hub-reg__item a{color:var(--ink)}
.hub-reg__item--own a{font-weight:700;color:var(--accent)}
.hub-reg__more summary,.hub-more summary{cursor:pointer;padding:.4rem 0;font-family:var(--font-ui);font-size:var(--ui-meta);font-weight:600;color:var(--ink-soft)}
.hub-form{margin:0 0 var(--ui-5)}
.hub-form__label{margin:0 0 var(--ui-2);font-family:var(--font-ui);font-size:.8125rem;font-weight:700;letter-spacing:.06em;text-transform:uppercase;color:var(--ink-soft)}
.hub-form__row{display:flex;gap:var(--ui-2);list-style:none;margin:0;padding:0}
.hub-form__pill{display:inline-flex;align-items:center;justify-content:center;width:2.25rem;height:2.25rem;border-radius:999px;font-family:var(--font-ui);font-weight:700;background:var(--ui-surface-2);color:var(--ink)}
.hub-form__pill--win{background:var(--accent);color:var(--surface-raised)}
.hub-form__pill--loss{background:transparent;box-shadow:inset 0 0 0 1px var(--rule);color:var(--ink-soft)}
.hub-source{margin:var(--ui-5) 0 0;font-family:var(--font-ui);font-size:.9375rem}
.hub-vh{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap}
`;

export const hubStyleHtml = (): string => `<style>${HUB_CSS}</style>`;
