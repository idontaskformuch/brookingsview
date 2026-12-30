/** Which links outside the sitemap the daily sweep reads (owner 30 Dec 2026). Pure, tested in site/src/lib/qa-links.test.ts; read by run.mjs.
 *
 *  - A third of the links a day, Monday to Wednesday (UTC): every link once a week. The third is chosen by the address itself, not by its place in
 *    the list, since the lists change with every build and a place would shift between the days.
 *  - Exception, apm.activecommunities.com (the parks' registration site, 1 300 links in Chicago): 20 links picked at random on Mondays. A number that
 *    does not exist gets no error page there: the reader lands on the plain search page. More than 2 of 20 = web.register-links, which files an issue. */
import { createHash } from 'node:crypto';

export const LINK_DAYS = 3;
export const REGISTER_HOST = 'apm.activecommunities.com';
export const REGISTER_SAMPLE = 20;
export const REGISTER_MAX_WRONG = 2;

/** Monday 0, Tuesday 1, Wednesday 2 (UTC). Another day (only when asked for by hand) reads one of the thirds too. */
export const linkPart = (now) => ((now.getUTCDay() + 6) % 7) % LINK_DAYS;
const partOf = (url) => createHash('sha1').update(url).digest().readUInt32BE(0) % LINK_DAYS;
export const inPart = (url, part) => partOf(url) === part;

const numberIn = (url) => /\/chicagoparkdistrict\/Activity_Search\/(\d+)$/i.exec(new URL(url).pathname)?.[1]
  ?? /\/activity\/search\/detail\/(\d+)$/i.exec(new URL(url).pathname)?.[1] ?? null;
/** A link to one numbered activity on the registration site. */
export const isRegisterLink = (url) => new URL(url).host === REGISTER_HOST && numberIn(url) !== null;

/** The outside addresses to read today: this day's third, and on Mondays the sample of registration links. */
export function linksToday(urls, now, random = Math.random) {
  const part = linkPart(now);
  const register = urls.filter(isRegisterLink);
  const picked = now.getUTCDay() === 1 ? register.map((u) => [random(), u]).sort((a, b) => a[0] - b[0]).slice(0, REGISTER_SAMPLE).map(([, u]) => u) : [];
  return { part, read: urls.filter((u) => !isRegisterLink(u) && inPart(u, part)), register: picked, registerTotal: register.length };
}

/** 'ok' = the page of the same number; 'wrong' = any other page; 'unread' = no page at all (an error status or no answer), which says nothing about the link. */
export function registerVerdict(url, status, finalUrl) {
  if (!finalUrl || status !== 200) return 'unread';
  return /\/activity\/search\/detail\/(\d+)\/?$/i.exec(new URL(finalUrl).pathname)?.[1] === numberIn(url) ? 'ok' : 'wrong';
}

/** results: [{url, from, verdict, final}]. One finding for the whole sample, only above the limit. */
export function registerFinding(town, base, results) {
  const wrong = results.filter((r) => r.verdict === 'wrong');
  if (wrong.length <= REGISTER_MAX_WRONG) return null;
  return { check: 'web.register-links', town, url: `${base}/sports/`, path: '/sports/',
    message: `${wrong.length} of ${results.length} registration links do not lead to their activity: ${wrong.slice(0, 5).map((r) => `${r.url} (on ${r.from})`).join(', ')}` };
}
