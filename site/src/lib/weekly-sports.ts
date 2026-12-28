/** /sports/<slug>/ for sessions a town's source lists by weekday with no dates (owner 28 Dec 2026, .claude/specs/weekly-sports-28dec.md):
 *  open play in Moreno Valley, disability sport in Glasgow. The rows are read by hand from the source's page (config/weekly-sports/) and
 *  the daily source watch (configs/shared/source_watch.json) tells when a line on it changes. Pure; the HTML string has its own <style>.
 *
 *  Resident question: on which day, at what time and where can I turn up and play, and what do I need first?
 *
 *  - Only what the source says: a price, an age group or a membership stands on the page when the source gives it.
 *  - Nothing says what is missing (owner). */
import { esc } from './ui/ui-html';
import { clockFromLocalTime } from './event-row';

export interface WeeklySession {
  /** 0 = Sunday. */ weekday: number;
  /** "17:00" */ start: string; end: string;
  name?: string; place?: string; ages?: string; price?: string; text?: string; phone?: string; href?: string;
}
export interface WeeklyGroup { id: string; title: string; place?: string; address?: string; needs?: string[]; fees?: string; sessions: WeeklySession[] }
export interface WeeklySportsPage {
  slug: string; h1: string; description: string;
  /** Its name in the list on /sports/. */ name: string;
  /** false: noindex and linked from nowhere, until the owner has read the page. */ indexApproved: boolean;
  /** 24-hour clock times. */ hour24?: boolean;
  groups: WeeklyGroup[];
  /** What to do before the first visit, or whom to ask: after the sessions (content first, scripts/verify_content_first.mjs). */
  after?: { title: string; lines: { text: string; link?: { text: string; href: string } }[] };
  source: { name: string; href: string };
}

const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const mondayFirst = (d: number) => (d + 6) % 7;

/** "5–9 PM", "11 AM–2 PM", "10:00–14:30" */
export function sessionTime(s: Pick<WeeklySession, 'start' | 'end'>, hour24: boolean): string {
  if (hour24) return `${s.start}–${s.end}`;
  const [a, b] = [s.start, s.end].map((t) => clockFromLocalTime(t, false));
  return `${a.slice(-2) === b.slice(-2) ? a.slice(0, -3) : a}–${b}`;
}

/** By weekday, Monday first, then by start time. */
export const inOrder = (sessions: WeeklySession[]): WeeklySession[] =>
  [...sessions].sort((a, b) => mondayFirst(a.weekday) - mondayFirst(b.weekday) || a.start.localeCompare(b.start));

const STYLE = `<style>
.lede{margin-bottom:var(--ui-4)}.ws-after{max-width:42rem}.ws-after p{margin:var(--ui-1) 0 0}
.ws-group{margin:0 0 var(--ui-5);scroll-margin-top:var(--ui-5)}.ws-group h2{margin:0}
.ws-meta{margin:0.125rem 0 0;font-family:var(--font-ui);font-size:0.875rem;color:var(--ink-soft)}
.ws-rows{list-style:none;margin:var(--ui-1) 0 0;padding:0}.ws{padding:0.625rem 0;border-top:1px solid var(--rule)}.ws h3{margin:0 0 0.125rem;font-size:1.0625rem}.ws p{margin:0.125rem 0 0;overflow-wrap:anywhere}
.ws .ws-when{margin:0;font-family:var(--font-ui);font-variant-numeric:tabular-nums}
.ws-links{display:flex;flex-wrap:wrap;gap:0 var(--ui-3);font-family:var(--font-ui);font-size:0.875rem}.ws-links a{display:inline-flex;align-items:center;min-height:44px;font-weight:600}
</style>`;

const dot = (xs: (string | undefined)[]) => esc(xs.filter(Boolean).join(' · '));

function sessionHtml(s: WeeklySession, hour24: boolean): string {
  const facts = dot([s.place, s.name ? s.ages : undefined, s.price]);
  const links = (s.phone ? `<a href="tel:${s.phone.replace(/\s/g, '')}">${esc(s.phone)}</a>` : '')
    + (s.href ? `<a href="${esc(s.href)}" rel="noopener" aria-label="${esc(`Book: ${s.name ?? DAYS[s.weekday]}`)}">Book</a>` : '');
  return `<li class="ws" data-weekly-session>${s.name ? `<h3>${esc(s.name)}</h3>` : ''}`
    + `<p class="ws-when">${dot([DAYS[s.weekday], sessionTime(s, hour24), s.name ? undefined : s.ages])}</p>`
    + (facts ? `<p class="ws-meta">${facts}</p>` : '') + (s.text ? `<p>${esc(s.text)}</p>` : '') + (links ? `<p class="ws-links">${links}</p>` : '') + '</li>';
}

const sessionsOf = (page: WeeklySportsPage): number => page.groups.reduce((n, g) => n + g.sessions.length, 0);
/** On the page's index, the sitemap and /sports/ alike: approved, and with a session left. */
export const weeklyOpen = (page: WeeklySportsPage): boolean => page.indexApproved && sessionsOf(page) > 0;

/** The links on /sports/, first on the page; '' when no page is open. */
export function weeklySportsList(pages: WeeklySportsPage[]): string {
  const open = pages.filter(weeklyOpen);
  return open.length ? `<style>.ws-list{margin:var(--ui-3) 0 var(--ui-5)}.ws-list h2{margin:0 0 var(--ui-1)}.ws-list ul{list-style:none;margin:0;padding:0}.ws-list li{display:flex;justify-content:space-between;align-items:center;gap:var(--ui-3);min-height:44px;border-top:1px solid var(--rule)}`
    + `.ws-list a{font-weight:600}.ws-list span{font-family:var(--font-ui);font-size:0.875rem;color:var(--ink-soft);white-space:nowrap}</style><section class="ws-list" data-weekly-sports><h2>Where to play</h2><ul>`
    + open.map((p) => `<li><a href="/sports/${p.slug}/">${esc(p.name)}</a><span>${sessionsOf(p)} a week</span></li>`).join('') + '</ul></section>' : '';
}

export function weeklySportsHtml(page: WeeklySportsPage): string {
  const after = (page.after?.lines ?? []).map((b) => `<p>${esc(b.text)}${b.link ? ` <a href="${esc(b.link.href)}" rel="noopener">${esc(b.link.text)}</a>` : ''}</p>`).join('');
  return `${STYLE}<header class="lede"><h1>${esc(page.h1)}</h1></header>`
    + page.groups.map((g) => `<section class="ws-group" id="${g.id}"><h2>${esc(g.title)}</h2>`
      + (g.place ? `<p class="ws-meta">${esc([g.place, g.address].filter(Boolean).join(', '))}</p>` : '')
      + (g.needs?.length ? `<p class="ws-meta">${dot(g.needs)}</p>` : '')
      + (g.fees ? `<p class="ws-meta">${esc(g.fees)}</p>` : '')
      + `<ul class="ws-rows">${inOrder(g.sessions).map((s) => sessionHtml(s, page.hour24 === true)).join('')}</ul></section>`).join('')
    + (page.after ? `<section class="ws-group ws-after"><h2>${esc(page.after.title)}</h2>${after}</section>` : '')
    + `<p class="ws-links"><a href="${esc(page.source.href)}" rel="noopener">${esc(page.source.name)}</a></p>`;
}
