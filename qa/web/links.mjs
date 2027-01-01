/** Which links outside the sitemap the daily sweep reads (owner 30 Dec 2026). Pure, tested in site/src/lib/qa-links.test.ts; read by run.mjs.
 *
 *  - A third of the links a day, Monday to Wednesday (UTC): every link once a week. The third is chosen by the address itself, not by its place in
 *    the list, since the lists change with every build and a place would shift between the days.
 *  - Exception, apm.activecommunities.com (the parks' registration site, 1 300 links in Chicago): never read here. A number that does not exist gets no
 *    error page there; scrapers/chicago_park_status.py looks every activity up on Mondays (owner 31 Dec 2026, instead of a sample of 20 links).
 *  - NEVER_READ_HOSTS: sites that refused our reader and that the owner reads by hand. Shown as a link, never fetched by a robot. */
import { createHash } from 'node:crypto';

export const LINK_DAYS = 3;
export const REGISTER_HOST = 'apm.activecommunities.com';
/** rivcodpss.org (Riverside County DPSS, Moreno Valley): robots.txt answered 403; the owner read the page on 1 Jan 2027 and wants no automatic read. */
export const NEVER_READ_HOSTS = ['rivcodpss.org'];
const neverRead = (url) => NEVER_READ_HOSTS.some((h) => new URL(url).host === h || new URL(url).host.endsWith(`.${h}`));

/** Monday 0, Tuesday 1, Wednesday 2 (UTC). Another day (only when asked for by hand) reads one of the thirds too. */
export const linkPart = (now) => ((now.getUTCDay() + 6) % 7) % LINK_DAYS;
const partOf = (url) => createHash('sha1').update(url).digest().readUInt32BE(0) % LINK_DAYS;
export const inPart = (url, part) => partOf(url) === part;

const numberIn = (url) => /\/chicagoparkdistrict\/Activity_Search\/(\d+)$/i.exec(new URL(url).pathname)?.[1]
  ?? /\/activity\/search\/detail\/(\d+)$/i.exec(new URL(url).pathname)?.[1] ?? null;
/** A link to one numbered activity on the registration site. */
export const isRegisterLink = (url) => new URL(url).host === REGISTER_HOST && numberIn(url) !== null;

/** The outside addresses to read today: this day's third, without the registration links. */
export function linksToday(urls, now) {
  const part = linkPart(now), others = urls.filter((u) => !isRegisterLink(u));
  return { part, read: others.filter((u) => inPart(u, part) && !neverRead(u)), registerTotal: urls.length - others.length };
}
