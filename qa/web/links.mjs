/** Which links outside the sitemap the daily sweep reads (owner 30 Dec 2026). Pure, tested in site/src/lib/qa-links.test.ts; read by run.mjs.
 *
 *  - A third of the links a day, Monday to Wednesday (UTC): every link once a week. The third is chosen by the address itself, not by its place in
 *    the list, since the lists change with every build and a place would shift between the days.
 *  - Exception, apm.activecommunities.com (the parks' registration site, 1 300 links in Chicago): never read here. A number that does not exist gets no
 *    error page there; scrapers/chicago_park_status.py looks every activity up on Mondays (owner 31 Dec 2026, instead of a sample of 20 links).
 *  - never-read-hosts.json: sites that refused our reader or whose robots.txt or terms say no. Shown as a link, never fetched. A site that answers 403
 *    or a bot challenge in the sweep is not asked again: run.mjs keeps it (`refused`) until it stands in the file. */
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';

export const LINK_DAYS = 3;
export const REGISTER_HOST = 'apm.activecommunities.com';
export const NEVER_READ = Object.keys(createRequire(import.meta.url)('./never-read-hosts.json').hosts);
/** The host without www., as the list writes it. */
export const hostKey = (url) => new URL(url).host.toLowerCase().replace(/^www\./, '');
/** On the list, or refused in an earlier sweep. An entry with a path covers only the addresses that start with it.
 *  @param {string} url
 *  @param {string[]} [refused] */
export const neverRead = (url, refused = []) => {
  const host = hostKey(url), address = host + new URL(url).pathname.toLowerCase();
  return refused.includes(host) || NEVER_READ.some((e) => (e.includes('/') ? address.startsWith(e) : host === e));
};
/** A 403 or a bot challenge is a no (CLAUDE.md rule 13). 401 and 429 are not: a login page, too many requests. */
export const isRefusal = (status, headers) => status === 403 || headers.get('cf-mitigated') === 'challenge';

/** Monday 0, Tuesday 1, Wednesday 2 (UTC). Another day (only when asked for by hand) reads one of the thirds too. */
export const linkPart = (now) => ((now.getUTCDay() + 6) % 7) % LINK_DAYS;
const partOf = (url) => createHash('sha1').update(url).digest().readUInt32BE(0) % LINK_DAYS;
export const inPart = (url, part) => partOf(url) === part;

const numberIn = (url) => /\/chicagoparkdistrict\/Activity_Search\/(\d+)$/i.exec(new URL(url).pathname)?.[1]
  ?? /\/activity\/search\/detail\/(\d+)$/i.exec(new URL(url).pathname)?.[1] ?? null;
/** A link to one numbered activity on the registration site. */
export const isRegisterLink = (url) => new URL(url).host === REGISTER_HOST && numberIn(url) !== null;

/** One outside address, redirects by hand so that one leading to a site on the list is not followed.
 *  {status, at, refused} of the last answer, or null when the list stops it.
 *  @param {string} url
 *  @param {{ refused?: string[], userAgent: string, get?: typeof fetch }} o */
export async function readLink(url, { refused = [], userAgent, get = fetch }) {
  if (neverRead(url, refused)) return null;
  let at = url;
  for (let hop = 0; ; hop++) {
    const r = await get(at, { method: 'GET', headers: { 'user-agent': userAgent }, redirect: 'manual', signal: AbortSignal.timeout(20000) });
    await r.body?.cancel();
    const to = r.status >= 300 && r.status < 400 && r.headers.get('location');
    if (!to || hop === 10) return { status: r.status, at, refused: isRefusal(r.status, r.headers) };
    at = new URL(to, at).href;
    if (neverRead(at, refused)) return null;
  }
}

/** The outside addresses to read today: this day's third, without the registration links and the sites that said no.
 *  @param {string[]} urls
 *  @param {Date} now
 *  @param {string[]} [refused] */
export function linksToday(urls, now, refused = []) {
  const part = linkPart(now), others = urls.filter((u) => !isRegisterLink(u));
  return { part, read: others.filter((u) => inPart(u, part) && !neverRead(u, refused)), registerTotal: urls.length - others.length };
}
