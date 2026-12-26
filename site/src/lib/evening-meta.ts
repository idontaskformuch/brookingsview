/** Titles and meta descriptions for /tonight/, /this-weekend/, /whats-on/ and /gigs/, from templates + the page's own rows (owner 4 dec
 *  2026, .claude/specs/ctr-from-impressions-2026-12-04.md point 1 and the owner's correction the same day). No model text.
 *
 *  The meta-description.ts rule still holds: no counts and no "today"/"tonight" date in a title or description, because a search engine
 *  keeps a snippet for days. What may change with the data:
 *    - venue names (they change rarely): the venues with the most upcoming rows in a group, so the same names come back day after day;
 *    - the weekend's dates on /this-weekend/ (valid for three days; the page is rebuilt daily and sent to IndexNow);
 *    - the month on /whats-on/.
 *  Never "open today"/"closed today". */
import type { EveningEntry, EveningGroup } from './evening-items';
import { DESCRIPTION_MAX } from './meta-description';
import { EVENING_TITLE_MAX, VENUE_MAX } from './constants';
import { siteThresholds } from './thresholds.mjs';
export { EVENING_TITLE_MAX };

const MONTH_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const MONTH_LONG = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

export type MetaCountry = 'us' | 'gb';
type Row = Pick<EveningEntry, 'venue' | 'group'>;

const ymdOf = (day: number) => {
  const d = new Date(day * 86_400_000);
  return { y: d.getUTCFullYear(), m: d.getUTCMonth(), d: d.getUTCDate() };
};

/** "4–6 Dec" (gb) / "Dec 4–6" (us); across a month "30 Jan–1 Feb" / "Jan 30–Feb 1". Local day numbers. */
export function dayRange(first: number, last: number, country: MetaCountry): string {
  const a = ymdOf(first), b = ymdOf(last);
  if (country === 'gb') return a.m === b.m ? `${a.d}–${b.d} ${MONTH_SHORT[b.m]}` : `${a.d} ${MONTH_SHORT[a.m]}–${b.d} ${MONTH_SHORT[b.m]}`;
  return a.m === b.m ? `${MONTH_SHORT[a.m]} ${a.d}–${b.d}` : `${MONTH_SHORT[a.m]} ${a.d}–${MONTH_SHORT[b.m]} ${b.d}`;
}

/** "December 2026" for a local day number. */
export function monthYear(day: number): string {
  const p = ymdOf(day);
  return `${MONTH_LONG[p.m]} ${p.y}`;
}

/** The first candidate that fits EVENING_TITLE_MAX: with " | Site" when that still fits, else bare (the words people search for come before
 *  the site name). None fits: the shortest. */
export function fitTitle(candidates: string[], siteName: string): string {
  for (const c of candidates) {
    if (`${c} | ${siteName}`.length <= EVENING_TITLE_MAX) return `${c} | ${siteName}`;
    if (c.length <= EVENING_TITLE_MAX) return c;
  }
  return [...candidates].sort((a, b) => a.length - b.length)[0];
}

const listWords = (p: string[]) => (p.length <= 1 ? (p[0] ?? '') : `${p.slice(0, -1).join(', ')} and ${p[p.length - 1]}`);

/** Straight-line miles within which a venue may be named as the town's own (lib/ticketmaster.ts IN_TOWN_THRESHOLD_MILES). */
export const META_IN_TOWN_MILES = siteThresholds().radius.inTownMiles;

/** The rows whose venue may be named in an "in <town>" title or description: within META_IN_TOWN_MILES (or no distance: an own or register
 *  row) and, where the source states the venue's city, that city is the town. The pages may list regional rows (Moreno Valley's cards have no
 *  near radius; Brookings' Ticketmaster rows are in Sioux Falls), the meta never names them as the town's (build 2026-12-04: "Tonight in
 *  Moreno Valley: live music at Yaamava Theater"). */
export function inTownRows<T extends Pick<EveningEntry, 'distanceMiles' | 'venueCity'>>(rows: T[], city: string): T[] {
  return rows.filter((r) => (r.distanceMiles == null || r.distanceMiles <= META_IN_TOWN_MILES)
    && (!r.venueCity || r.venueCity.trim().toLowerCase() === city.toLowerCase()));
}

/** Venues with the most rows, most first (ties: name order), each once, short names only. `groups` limits the rows; omitted = all. */
export function topVenues(rows: Row[], max: number, groups?: EveningGroup[]): string[] {
  const n = new Map<string, { name: string; count: number }>();
  for (const r of rows) {
    if (groups && !(r.group && groups.includes(r.group))) continue;
    const name = r.venue?.trim();
    if (!name || name.length > VENUE_MAX) continue;
    const key = name.toLowerCase();
    const v = n.get(key) ?? { name, count: 0 };
    v.count++;
    n.set(key, v);
  }
  return [...n.values()].sort((a, b) => b.count - a.count || a.name.localeCompare(b.name)).slice(0, max).map((v) => v.name);
}

/** The first of `candidates` that fits DESCRIPTION_MAX; the last one must always fit. */
function firstFitting(candidates: string[]): string {
  return candidates.find((c) => c.length <= DESCRIPTION_MAX) ?? candidates[candidates.length - 1];
}

/** Each venue list shortened from its end until the sentence fits: build(k) for k = max..0. */
function shrink(max: number, build: (k: number) => string): string {
  const c: string[] = [];
  for (let k = max; k >= 0; k--) c.push(build(k));
  return firstFitting(c);
}

const words = (country: MetaCountry) => (country === 'gb'
  ? { gigs: 'gigs', theatre: 'theatre', liveMusic: 'live music' }
  : { gigs: 'live music', theatre: 'theater', liveMusic: 'live music' });

// ---- /tonight/
export const tonightTitle = (city: string, country: MetaCountry, siteName: string): string => {
  const w = words(country);
  return fitTitle([
    `What's on in ${city} tonight: ${w.gigs}, comedy and ${w.theatre}`,
    `What's on in ${city} tonight: ${w.gigs} and comedy`,
    `What's on in ${city} tonight`,
  ], siteName);
};

/** "Tonight in Glasgow: gigs at O2 Academy Glasgow, SWG3 and Barrowland Ballroom; comedy at The Stand Comedy Club. Start times and venues
 *  for each." Venues from the upcoming rows (`rows`: all of them in town, not only tonight's), so the names hold from day to day. */
export function tonightDescription(city: string, country: MetaCountry, rows: Row[]): string {
  const w = words(country);
  const gig = topVenues(rows, 3, ['Live music']);
  const comedy = topVenues(rows, 1, ['Comedy & shows']);
  const theatre = topVenues(rows, 1, ['Theatre']);
  const tail = ' Start times and venues for each.';
  const fixed = `Things to do in ${city} tonight: ${w.gigs}, comedy, quiz nights and more, with start times and venues for each.`;
  if (gig.length + comedy.length + theatre.length === 0) return fixed;
  // Shrink order: the third and second gig venue go first, then theatre, then comedy.
  const plans: [number, boolean, boolean][] = [[3, true, true], [2, true, true], [1, true, true], [1, true, false], [1, false, false], [0, true, false]];
  const candidates = plans.map(([g, c, t]) => {
    const parts = [
      gig.length && g > 0 ? `${w.gigs} at ${listWords(gig.slice(0, g))}` : null,
      comedy.length && c ? `comedy at ${comedy[0]}` : null,
      theatre.length && t ? `${w.theatre} at ${theatre[0]}` : null,
    ].filter((p): p is string => !!p);
    if (parts.length === 0) return fixed;
    const s = `Tonight in ${city}: ${parts.join('; ')}.`;
    return s.length + tail.length <= DESCRIPTION_MAX ? s + tail : s;
  });
  return firstFitting([...candidates, fixed]);
}

// ---- /this-weekend/
export const weekendTitle = (city: string, friday: number, country: MetaCountry, siteName: string): string => {
  const range = dayRange(friday, friday + 2, country);
  return fitTitle([`What's on in ${city} this weekend (${range})`, `${city} this weekend (${range})`], siteName);
};

/** "Things to do in Glasgow this weekend, 4–6 Dec: gigs at Barrowland and SWG3, markets, family events and sport, with times and venues
 *  for each." No counts (meta-description.ts rule). */
export function weekendDescription(city: string, friday: number, country: MetaCountry, rows: Row[]): string {
  const w = words(country);
  const range = dayRange(friday, friday + 2, country);
  const gig = topVenues(rows, 3, ['Live music']);
  const tail = ' Times and venues for each.';
  return shrink(gig.length, (k) => {
    const head = `Things to do in ${city} this weekend, ${range}: `;
    const s = k > 0
      ? `${head}${w.gigs} at ${listWords(gig.slice(0, k))}, plus comedy, markets and family events.`
      : `${head}${w.gigs}, comedy, markets, family events and sport, with start times and venues for each.`;
    return k > 0 && s.length + tail.length <= DESCRIPTION_MAX ? s + tail : s;
  });
}

// ---- /this-week/<current week>/ (owner 4 dec 2026, answer 2: its own title for the whole week, so /this-weekend/ owns the weekend)
/** "This week in Glasgow, 30 Nov–6 Dec". `monday` is the week's Monday as a local day number. */
export const thisWeekTitle = (city: string, monday: number, country: MetaCountry, siteName: string): string =>
  fitTitle([`This week in ${city}, ${dayRange(monday, monday + 6, country)}`], siteName);

// ---- /whats-on/
export const whatsOnTitle = (city: string, day: number, siteName: string): string =>
  fitTitle([`Events in ${city}: concerts & shows, ${monthYear(day)}`, `Events in ${city}, ${monthYear(day)}`], siteName);

/** "Events in Glasgow in December 2026: concerts, theatre and touring shows at OVO Hydro, Barrowland and King's Theatre, within 75 miles,
 *  with dates and venues." Venues = the most-listed ones. */
export function whatsOnDescription(city: string, day: number, country: MetaCountry, venues: string[], radiusMiles: number): string {
  const w = words(country);
  const v = venues.filter((x) => x.length <= VENUE_MAX).slice(0, 3);
  return shrink(v.length, (k) => {
    const at = k > 0 ? ` at ${listWords(v.slice(0, k))}` : '';
    return `Events in ${city} in ${monthYear(day)}: concerts, ${w.theatre} and touring shows${at}, within ${radiusMiles} miles, with dates and venues.`;
  });
}

/** A big city's own words (siteConfig.cityEvenings): the page is shows, so its title does not say "Events in <city>", which is /events/. */
export const cityShowsTitle = (city: string, day: number, siteName: string): string =>
  fitTitle([`Concerts and shows in ${city}, ${monthYear(day)}`, `Concerts and shows in ${city}`], siteName);

/** /this-weekend/ in a big city: only what lib/city-days.ts lists (no markets). */
export function cityWeekendDescription(city: string, friday: number, rows: Row[]): string {
  const gig = topVenues(rows, 3, ['Live music']);
  return shrink(gig.length, (k) => `Things to do in ${city} this weekend, ${dayRange(friday, friday + 2, 'us')}: live music${k > 0 ? ` at ${listWords(gig.slice(0, k))}` : ''}, theater, comedy and games, plus library and park programs.`);
}

export function cityShowsDescription(city: string, day: number, venues: string[]): string {
  const v = venues.filter((x) => x.length <= VENUE_MAX).slice(0, 3);
  return shrink(v.length, (k) => `Concerts, theater and touring shows in ${city} in ${monthYear(day)}${k > 0 ? `, at ${listWords(v.slice(0, k))}` : ''}, with dates, venues and ticket links.`);
}

// ---- internal links in the words people search for (owner 4 dec 2026, ctr point 5)
/** "gigs in Glasgow" / "gigs in Broomfield & nearby": the /gigs/ link text on /tonight/, /this-weekend/ and the front page. */
export const gigsLinkLabel = (city: string, country: MetaCountry): string => (country === 'gb' ? `gigs in ${city}` : `gigs in ${city} & nearby`);

/** The front page's links under "Tonight & this weekend": /tonight/ and /this-weekend/ where the evening layer is live (mode 'threshold'),
 *  /gigs/ where it is built. */
export function eveningLinks(city: string, country: MetaCountry, o: { evening: boolean; gigs: boolean }): { href: string; label: string }[] {
  const gigs = gigsLinkLabel(city, country);
  return [
    ...(o.evening ? [{ href: '/tonight/', label: `What's on in ${city} tonight` }, { href: '/this-weekend/', label: `Things to do in ${city} this weekend` }] : []),
    ...(o.gigs ? [{ href: '/gigs/', label: gigs.charAt(0).toUpperCase() + gigs.slice(1) }] : []),
  ];
}

// ---- /live-music/ (a big city, owner 26 Dec 2026: the words are the owner's)
export const liveMusicHeading = (city: string): string => `Live Music in ${city}`;
export const liveMusicTitle = (city: string): string => `Live Music in ${city} Tonight & This Week`;
export const liveMusicDescription = (city: string, venues: string[]): string =>
  shrink(venues.length, (k) => `Concerts in ${city} tonight, this weekend and over the next two weeks${k > 0 ? `, at ${venues.slice(0, k).join(', ')} and more` : ''}: times, venues and neighborhoods.`);

// ---- /gigs/
export const gigsTitle = (city: string, country: MetaCountry, siteName: string): string =>
  fitTitle(country === 'gb'
    ? [`Gigs in ${city}: live music tonight, this weekend & soon`, `Gigs in ${city}: live music this week`, `Gigs in ${city}`]
    : [gigsHeading(city, country)], siteName);

/** The page's own name (h1, breadcrumb, link). US: "Gigs in Broomfield & nearby" (owner 5 dec p3; the page lists Around under "Nearby"). */
export const gigsHeading = (city: string, country: MetaCountry): string => (country === 'gb' ? `Gigs in ${city}` : `Gigs in ${city} & nearby`);

export function gigsDescription(city: string, country: MetaCountry, rows: Row[]): string {
  const venues = topVenues(rows, 4, ['Live music']);
  const what = country === 'gb' ? 'Gigs and live music' : 'Live music and concerts';
  return shrink(venues.length, (k) => `${what} in ${city} tonight, this weekend and over the next two weeks${k > 0 ? `, at ${listWords(venues.slice(0, k))}` : ''}. Start times, venues and ticket links.`);
}
