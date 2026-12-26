/** Data layer for the evening layer (/tonight, /this-weekend): turns the town's own event stories, SDSU arts events and
 *  Ticketmaster shows into one list of EveningEntry rows (group, labels, source link, "checked" date) and feeds the
 *  threshold engine (lib/evening-threshold.ts). Owner decisions 2026-10-28, .claude/specs/weekend-layer.md.
 *
 *  Groups (T2): Live music, Comedy & shows, Quiz & pub nights, Clubs & late, Sport. "Free tonight" is a LABEL, not
 *  a group: a page of free library programmes must not satisfy the "3 groups" bar on its own, so Free never counts toward
 *  the threshold. Items without a recognisable group still count as items.
 *
 *  Labels come from source data only (Free, 18+, All ages), never from guesses about the text of the description.
 *  Pure functions: no I/O, no globals; `isFree` is injected so the caller decides how free-ness is known (venue registry).
 *  Later steps add OSM "Open late" (5) and the curated register (6) as further sources of EveningEntry. */
import { displayTitle, canonicalVenue } from './evening-names';
import { normVenue } from './neighborhoods';
import { ownVenueMiles } from './own-venue-miles';
import type { FeedItem } from './events';
import { itemTitle, itemUrl, itemVenue } from './events';
import { linkTarget } from './ai-text';
import { distanceLabel, IN_TOWN_THRESHOLD_MILES, NEW_DATE_LABEL, SOLD_OUT_LABEL, type TicketmasterFeedItem } from './ticketmaster';
import { ticketmasterHref } from './whats-on';
import { categorize, NEW_YEAR_PARTY_RE } from './event-category';
import { hasEnded, DEFAULT_EVENT_MS, localDayNumber, localHourOf, localInstantIso } from './local-day';
import type { EveningItem } from './evening-threshold';
import { siteThresholds } from './thresholds.mjs';

export type EveningGroup = 'Live music' | 'Comedy & shows' | 'Quiz & pub nights' | 'Clubs & late' | 'Theatre' | 'Sport' | 'Family' | 'Festivals & fairs' | 'Film';
export type EveningLabel = 'Free' | '18+' | 'All ages' | typeof NEW_DATE_LABEL | typeof SOLD_OUT_LABEL;
export type EveningSource = 'ticketmaster' | 'own' | 'register' | 'season' | 'sport';

export interface EveningEntry {
  id: string;
  title: string;
  /** ISO instant. */
  start: string;
  /** ISO instant or null when the source has no end. */
  end: string | null;
  group: EveningGroup | null;
  labels: EveningLabel[];
  venue: string | null;
  /** Site-relative page (own events) or the source's external link (a Ticketmaster row: its ticket page). */
  href: string | null;
  source: EveningSource;
  /** Straight-line miles from the town centre when the source says (Ticketmaster); null for own events. */
  distanceMiles: number | null;
  /** Estimated drive time for a row outside the town, null inside it. Always shown with "about" -- see driveMinutes(). */
  driveMinutes: number | null;
  /** Local date (YYYY-MM-DD) the row was last read from its source: the build date for feed-based sources. */
  checked: string;
  /** Later start times the same night for the same title (a film with several screenings); register rows only. */
  laterStarts?: string[];
  /** The source says it repeats (a weekly register rule, an own recurring series): never an evening's featured card. */
  recurring?: boolean;
  /** Neighbourhood ("Merchant City") from OpenStreetMap place data, see lib/neighborhoods.ts; null/absent when unknown. */
  area?: string | null;
  lat?: number | null;
  lon?: number | null;
  /** Lowest ticket price when the source states one (Ticketmaster priceRanges); null/absent = unknown, never a guess. */
  priceMin?: number | null;
  /** ISO 4217 code of priceMin ("GBP"); null/absent when the source gives none. */
  priceCurrency?: string | null;
  /** City the venue is in, as Ticketmaster states it ("Denver"); null/absent when the source gives none (own events, register). Never inferred. */
  venueCity?: string | null;
  /** A row of an open holiday page (lib/evening-season.ts): listed under the holiday's own group, which links to the page. */
  season?: { label: string; href: string };
  /** An opening-hours row (a run such as Winter Wonderland): that day's hours, "12 noon–10pm". It is on in the evening while it is
   *  still open after the evening starts, not only when it opens then. */
  hours?: string;
}

/** One row of the curated venue register (db.getEveningRegister): a rule the weekly job read off the venue's own page. */
export interface RegisterRow {
  venueName: string;
  kind: 'recurring' | 'dated';
  title: string;
  /** ISO weekdays 1 (Monday) to 7 (Sunday), recurring only. */
  weekdays: number[];
  /** YYYY-MM-DD in the venue's local time, dated only. */
  onDate: string | null;
  /** 'HH:MM' local start times, ascending. */
  times: string[];
  price: string | null;
  age: string | null;
  defaultGroup: string;
  sourceUrl: string;
  lastConfirmedAt: string;
  /** Recurring only (migration 071): [] or absent = every week; [1, 3] = 1st and 3rd; [-1] = last of the month. */
  weeksOfMonth?: number[];
  /** Recurring only: the last date (YYYY-MM-DD) the venue's page gives; no evenings after it. */
  validUntil?: string | null;
  /** The venue's own line the rule was read from; read for the dates it names (registerRuleNamesDate). */
  evidence?: string;
  /** false: the venue's page is a weekly schedule that gets its dates by itself, so not even a date there confirms a holiday
   *  (configs/<town>.json evening_register venues `dates_confirm_holidays`, lib/register-venues.ts). Absent = its dates count. */
  datesConfirmHolidays?: boolean;
}

/** Days a weekly rule does not speak for (MM-DD, owner 23 Dec 2026): "every Thursday" says nothing about a Thursday that is New Year's Eve.
 *  Dated rows are not touched. */
export const REGISTER_HOLIDAY_DAYS: readonly string[] = ['12-24', '12-25', '12-26', '12-31', '01-01', '01-02'];
const MONTH_ABBR = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
/** The longest "listed under each day" span read as one listed week (scrapers/evening_register.py WEEK_VIEW_DAYS). */
const LISTED_WEEK_DAYS = 8;

/** Whether the rule's evidence names this very date: "Dec 31" / "31 December" / "December 31st" in the venue's line, or a day of a week the
 *  venue lists day by day under date headings ("listed under each day Dec 21-Dec 27", The Old Man Bar). */
export function registerRuleNamesDate(evidence: string, iso: string): boolean {
  const [y, m, d] = iso.split('-').map(Number);
  const span = /\(listed under each day ([a-z]{3}) (\d{1,2})-([a-z]{3}) (\d{1,2})\)/i.exec(evidence);
  if (span) {
    const at = (mon: string, day: string, year: number) => Date.UTC(year, MONTH_ABBR.indexOf(mon.toLowerCase()), Number(day)) / 86_400_000;
    const date = Date.UTC(y, m - 1, d) / 86_400_000;
    for (const year of [y - 1, y]) {
      const from = at(span[1], span[2], year);
      const to = at(span[3], span[4], year) < from ? at(span[3], span[4], year + 1) : at(span[3], span[4], year);
      if (to - from < LISTED_WEEK_DAYS && date >= from && date <= to) return true;
    }
  }
  const line = evidence.replace(/\(listed under each day .*$/i, '');
  const mon = `${MONTH_ABBR[m - 1]}[a-z]*\\.?`;
  const day = `0?${d}(?:st|nd|rd|th)?`;
  return new RegExp(`\\b(?:${mon}\\s+${day}|${day}\\s+(?:of\\s+)?${mon})(?![a-z\\d])`, 'i').test(line);
}

/** Whether a register row may be shown on `iso`: any day but the Christmas and New Year ones; on those a dated row or a rule that names the
 *  date, and nothing at all from a venue whose dates do not confirm holidays (owner 23 Dec 2026). */
export function registerRowSpeaksFor(r: Pick<RegisterRow, 'kind' | 'evidence' | 'datesConfirmHolidays'>, iso: string): boolean {
  if (!REGISTER_HOLIDAY_DAYS.includes(iso.slice(5))) return true;
  if (r.datesConfirmHolidays === false) return false;
  return r.kind === 'dated' || registerRuleNamesDate(r.evidence ?? '', iso);
}

/** Whether a stored weekly rule's own evidence speaks of its title (owner 23 Dec 2026). The weekly job used to spread a rule over every date
 *  where its time line stands ("Starts:20:00 - 22:00 (listed under each day Nov 26-Jan 13)"), whichever show it belonged to: The Stand's
 *  "All Mouth", one night in February, was shown six nights a week, and The Old Man Bar's Wing Wednesday every day. Such a row, taken from
 *  date headings without the title in its evidence, is not shown. Rules written as rules ("Monday's 8-11pm") are not touched. */
const FROM_DATE_HEADINGS = /\(listed under each day |^(?:mon|tue|wed|thu|fri|sat|sun)[a-z]*\.?,?\s+(?:\d{1,2}(?:st|nd|rd|th)?\s+[a-z]{3,9}|[a-z]{3,9}\.?\s+\d{1,2}(?:st|nd|rd|th)?)(?:,?\s+\d{4})?\s+\/ /i;
const TITLE_FILLER = new Set(['the', 'and', 'with', 'show', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday']);
export function registerRuleSupported(r: { kind: 'recurring' | 'dated'; title: string; evidence: string }): boolean {
  if (r.kind !== 'recurring' || !FROM_DATE_HEADINGS.test(r.evidence)) return true;
  const norm = (s: string) => ` ${s.toLowerCase().replace(/['’]/g, '').replace(/[^a-z0-9]+/g, ' ').trim()} `;
  const line = norm(r.evidence.replace(/\(listed under each day .*$/i, ''));
  const title = norm(r.title);
  return line.includes(title) || title.trim().split(' ').some((w) => w.length > 2 && !TITLE_FILLER.has(w) && line.includes(` ${w} `));
}

/** Whether `day` (a local day number) is in one of the month's weeks: 1..5 = the nth such weekday, -1 = the last one. */
export function inWeeksOfMonth(day: number, weeks: number[] | undefined): boolean {
  if (!weeks || weeks.length === 0) return true;
  const d = new Date(day * 86_400_000);
  const dom = d.getUTCDate();
  const daysInMonth = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
  return weeks.includes(Math.ceil(dom / 7)) || (weeks.includes(-1) && dom + 7 > daysInMonth);
}

/** Owner 2026-10-29: a dated event is dropped unless the venue's page still showed it within 7 days, a recurring rule within 35. */
export const REGISTER_MAX_AGE_DAYS = { dated: 7, recurring: 35 } as const;
export const REGISTER_HORIZON_DAYS = siteThresholds().evening.registerHorizonDays;

/** "Clubs & late" is for late starts and club words only (owner 2026-10-29: Essy Sparrow, a singer at SWG3, was a "club night").
 *  A venue or source that says "club" for an early evening show falls back to Live music. */
export const CLUB_FROM_HOUR = siteThresholds().tonight.clubFromHour;
export function settleGroup(group: EveningGroup | null, title: string, startIso: string, timezone: string): EveningGroup | null {
  if (group !== 'Clubs & late') return group;
  const hour = localHourOf(new Date(startIso), timezone);
  return CLUB_RE.test(title) || NEW_YEAR_PARTY_RE.test(title) || hour >= CLUB_FROM_HOUR || hour < 5 ? group : 'Live music';
}

const QUIZ_RE = /\b(quiz|trivia|pub quiz|bingo)\b/i;
const COMEDY_RE = /\b(comedy|comedian|stand-?up|improv|panel show)\b/i;
const CLUB_RE = /\b(club night|dj set|\bdjs?\b|rave|disco|late night)\b/i;
const MUSIC_RE = /\b(live music|live band|concert|gig|open mic|open-mic|jam session|karaoke|choir|orchestra|symphony|folk night|jazz|acoustic)\b/i;
const SPORT_RE = /\b(match|game day|tournament|league|derby|fixture|race night|vs\.?|v\.)\b/i;

const CLUB_GENRE_RE = /\b(dance|electronic|club|house|techno)\b/i;
const FAMILY_SOURCE_RE = /\b(family|children|kids)\b/i;
const FILM_RE = /\b(films?|movies?|screenings?|cinema)\b/i;
const THEATRE_RE = /\b(theatre|theater|plays?|musicals?|panto|pantomime|ballet|opera)\b/i;
const SHOW_RE = /\b(cabaret|variety show|magic|comedy|musical)\b/i;

export interface GroupInput {
  /** The source's own labels, in order (Ticketmaster: segment, then genre; a calendar: its category). */
  source?: (string | null | undefined)[];
  title: string;
  venue?: string | null;
}

/** THE evening group (owner 2026-11-26 (10): the evening layer's groups go through categorize). The event's category comes from
 *  lib/event-category.ts categorize (the source's own label, then the title, the venue last), as on every other page; the group only
 *  splits a category where an evening needs it: music into Live music and Clubs & late, nightlife into Quiz & pub nights, Clubs & late,
 *  Live music (karaoke, open mic) and Comedy & shows, arts into Film, Theatre and Comedy & shows. A category with no evening group
 *  (food, civic, an exhibition) gives none. Only when nothing names a category at all do the old title words decide. */
export function eveningGroup({ source = [], title, venue = null }: GroupInput): EveningGroup | null {
  const src = source.filter((s): s is string => !!s).join(' · ');
  if (FAMILY_SOURCE_RE.test(src)) return 'Family';
  switch (categorize({ source, title, venue })) {
    case 'music': return CLUB_RE.test(title) || CLUB_GENRE_RE.test(src) ? 'Clubs & late' : 'Live music';
    case 'nightlife':
      if (QUIZ_RE.test(title)) return 'Quiz & pub nights';
      if (CLUB_RE.test(title) || NEW_YEAR_PARTY_RE.test(title)) return 'Clubs & late';
      return /\b(karaoke|open[- ]?mic)\b/i.test(title) ? 'Live music' : 'Comedy & shows';
    case 'arts': {
      // The segment's own name ("Arts & Theatre") says nothing about theatre: the genre after it does ("Theatre", "Comedy").
      const genre = src.replace(/arts & theatre/ig, '');
      if (/\bcomedy\b/i.test(genre)) return 'Comedy & shows';
      if (FILM_RE.test(genre) || FILM_RE.test(title)) return 'Film';
      if (THEATRE_RE.test(genre) || THEATRE_RE.test(title)) return 'Theatre';
      if (/arts & theatre/i.test(src) || SHOW_RE.test(title)) return 'Comedy & shows';
      return null;
    }
    case 'sports': return 'Sport';
    case 'family': return 'Family';
    case 'food': case 'civic': return null;
    default: break;
  }
  // Nothing names a category: the evening's own title words, as before.
  if (QUIZ_RE.test(title)) return 'Quiz & pub nights';
  if (CLUB_RE.test(title)) return 'Clubs & late';
  if (COMEDY_RE.test(title)) return 'Comedy & shows';
  if (MUSIC_RE.test(title)) return 'Live music';
  if (SPORT_RE.test(title)) return 'Sport';
  if (/\b(fairs?|festivals?|expo|community|civic|hobby)\b/i.test(src)) return 'Festivals & fairs';
  if (/\b(cabaret|panto|pantomime|musical|variety show)\b/i.test(title)) return 'Comedy & shows';
  if (/\b(presents?|live|band|concert|tour|gig|orchestra|choir|tribute)\b/i.test(title) && /^(|undefined)$/i.test(source[0]?.trim() ?? '')) return 'Live music';
  return null;
}

/** An evening group from the title alone (a register row, an own event without a source label): eveningGroup with no source. */
export function groupForTitle(title: string): EveningGroup | null {
  return eveningGroup({ title });
}

/** A Ticketmaster listing's evening group: eveningGroup with its segment and genre as the source. Sport reaches here only for towns
 *  with eveningLayer.includeTicketmasterSports. */
export function groupForTicketmaster(segment: string | null | undefined, genre: string | null | undefined, title = ''): EveningGroup | null {
  return eveningGroup({ source: [segment, genre], title });
}

const ADULTS_RE = /(^|[^\d])(18\+|18 ?plus|over[- ]18s?|18 and over|adults only|21\+|over[- ]21s?)/i;
const ALL_AGES_RE = /\ball ages\b|\bfamily[- ]friendly\b/i;

/** Age label from the structured audience field only. */
/** Ticketmaster writes a few venue cities with the state glued on ("Denver CO"): the plain city name, or null when there is none. */
export function cleanCity(city: string | null | undefined): string | null {
  const c = (city ?? '').trim().replace(/\s+[A-Z]{2}$/, '');
  return c === '' ? null : c;
}

/** The group's name as the reader sees it: US towns write "Theater". The group value itself stays 'Theatre' (it is a key, not text). */
export function groupLabel(group: string, country: string): string {
  return country === 'us' ? group.replace(/\btheatre$/i, (w) => (w[0] === 'T' ? 'Theater' : 'theater')) : group;
}

export function ageLabel(audience: string | null | undefined): EveningLabel | null {
  if (!audience) return null;
  if (ADULTS_RE.test(audience)) return '18+';
  if (ALL_AGES_RE.test(audience)) return 'All ages';
  return null;
}

/** Rough drive time from straight-line miles (no routing service is used): road factor 1.3, average speed 25 mph under 10 miles,
 *  35 mph to 30, 50 mph beyond, rounded to 5 minutes. Rows say "about" and the page says it is an estimate. */
export function driveMinutes(miles: number): number {
  const mph = miles < 10 ? 25 : miles < 30 ? 35 : 50;
  return Math.max(5, Math.round(((miles * 1.3) / mph) * 12) * 5);
}

/** "~13 miles away" (km for Britain). Null inside the town and when the source gives no distance: a regional show is labelled with how far
 *  it is, an in-town one is not (owner 2026-11-07). */
export function distanceText(miles: number | null | undefined, country: string): string | null {
  if (miles == null || miles < IN_TOWN_THRESHOLD_MILES) return null;
  return country === 'gb' ? `~${Math.round(miles * 1.609344)} km away` : `~${Math.round(miles)} miles away`;
}

export function driveLabel(minutes: number | null): string | null {
  return minutes == null ? null : `about ${minutes} min drive`;
}

export interface EveningEntryOptions {
  feed: FeedItem[];
  ticketmaster?: TicketmasterFeedItem[];
  now: Date;
  timezone: string;
  /** Local date the data was read, YYYY-MM-DD (the build date). */
  checked: string;
  cityName: string;
  /** Town id: picks the canonical venue-name list (lib/evening-names.ts). Without it venue names are shown as the source wrote them. */
  townId?: string;
  /** Register venue (normalised name) -> straight-line miles from the town centre, from the static area file; gives register rows a distance. */
  venueMiles?: Record<string, number>;
  /** Whether an own event is knowably free (venue registry, see events.ts isFreeEvent). */
  isFree?: (item: FeedItem) => boolean;
  /** The city an own event's venue is in, when the venue registry's address states it (events.ts ownVenueCity); null = unknown. */
  venueCity?: (item: FeedItem) => string | null;
  /** Ticketmaster shows further away than this are left out (siteConfig.eveningLayer.maxMiles). Default: in-town only. */
  ticketmasterMaxMiles?: number | 'in-town';
  /** Rows of the curated venue register (siteConfig has no switch: an empty or unreadable table gives no rows). */
  register?: RegisterRow[];
  /** Ticketmaster sport counts (siteConfig.eveningLayer.includeTicketmasterSports). Default false: Brookings' SDSU feed already carries it. */
  includeTicketmasterSports?: boolean;
  /** The sports hub's games (lib/sports-hub.ts eveningSportGames, sports-deep S7): the Sport group, town and around teams with a source. */
  sport?: EveningSportInput[];
}

/** Structural copy of lib/sports-hub.ts EveningSportGame (this module stays free of the hub's imports). */
export interface EveningSportInput { id: number; title: string; startIso: string; venue: string; town: string; miles: number | null; href: string }

/** A hub game as an evening row: group Sport, the club's/source's link. Outside the city the venue's town from sports.venues is written
 *  ("the Arena at Playsport · East Kilbride"), with the distance when both ends have coordinates; in the city no town at all, only the
 *  neighbourhood when one is known -- the same rule as the hub (owner 2026-12-06: never "· Glasgow"). */
function sportEntry(g: EveningSportInput, o: EveningEntryOptions): EveningEntry {
  const outside = g.town.trim().toLowerCase() !== o.cityName.trim().toLowerCase();
  return {
    id: `sport:${g.id}`, title: g.title, start: g.startIso, end: null, group: 'Sport', labels: [], venue: g.venue, href: g.href,
    source: 'sport', distanceMiles: outside ? g.miles : null, driveMinutes: outside && g.miles != null ? driveMinutes(g.miles) : null,
    checked: o.checked, venueCity: outside ? g.town : null,
  };
}

const venueOf = (name: string | null | undefined, o: EveningEntryOptions): string | null => (o.townId ? canonicalVenue(name, o.townId) : (name ?? null));

function endIso(end: string | null | undefined): string | null {
  return end && !Number.isNaN(new Date(end).getTime()) ? new Date(end).toISOString() : null;
}

function ownEntry(item: FeedItem, o: EveningEntryOptions): EveningEntry | null {
  if (!item.occurs_at || Number.isNaN(new Date(item.occurs_at).getTime())) return null;
  const story = item.sourceKind === 'story' ? item.story : null;
  const title = displayTitle(itemTitle(item));
  const labels: EveningLabel[] = [];
  if (o.isFree?.(item)) labels.push('Free');
  const age = ageLabel(story?.meta?.audience);
  if (age) labels.push(age);
  const ownMiles = ownVenueMiles(o.townId, itemVenue(item));
  return {
    id: story ? `own:${story.slug}` : `own:arts:${title}|${item.occurs_at}`,
    title,
    start: new Date(item.occurs_at).toISOString(),
    end: endIso(story?.ends_at),
    // The source's own label and the venue too (eveningGroup -> categorize: source, title, venue), as on /events/.
    group: settleGroup(eveningGroup({
      source: [story?.meta?.category ?? (item.sourceKind === 'arts' ? item.event.primary_category : null)], title, venue: itemVenue(item),
    }), title, new Date(item.occurs_at).toISOString(), o.timezone),
    labels,
    venue: venueOf(itemVenue(item), o),
    venueCity: cleanCity(o.venueCity?.(item)),
    href: (story ? linkTarget(story) : null) ?? itemUrl(item),
    source: 'own',
    ...(story?.is_recurring_series ? { recurring: true } : {}),
    // A listed out-of-town venue (lib/own-venue-miles.ts, owner 4 dec p4) gets its distance; every other own row stays in town.
    distanceMiles: ownMiles,
    driveMinutes: ownMiles != null && distanceLabel(ownMiles, o.cityName) !== `In ${o.cityName}` ? driveMinutes(ownMiles) : null,
    checked: o.checked,
  };
}

function ticketmasterEntry(item: TicketmasterFeedItem, o: EveningEntryOptions): EveningEntry | null {
  const e = item.ticketmasterEvent;
  if (!item.occurs_at || Number.isNaN(new Date(item.occurs_at).getTime())) return null;
  if (!o.includeTicketmasterSports && e.segment === 'Sports') return null;
  const max = o.ticketmasterMaxMiles ?? 'in-town';
  if (max === 'in-town') {
    if (distanceLabel(e.venueDistanceMiles, o.cityName) !== `In ${o.cityName}`) return null;
  } else if (e.venueDistanceMiles == null || e.venueDistanceMiles > max) return null;
  return {
    id: `tm:${e.id}`,
    title: displayTitle(e.title),
    start: new Date(item.occurs_at).toISOString(),
    end: null,
    group: settleGroup(groupForTicketmaster(e.segment, e.genre, e.title), e.title, new Date(item.occurs_at).toISOString(), o.timezone),
    labels: [...(e.soldOut ? [SOLD_OUT_LABEL] : []), ...(e.moved ? [NEW_DATE_LABEL] : [])] as EveningLabel[],
    venue: venueOf(e.venueName, o),
    href: ticketmasterHref(e),
    source: 'ticketmaster',
    distanceMiles: e.venueDistanceMiles,
    driveMinutes: distanceLabel(e.venueDistanceMiles, o.cityName) === `In ${o.cityName}` || e.venueDistanceMiles == null ? null : driveMinutes(e.venueDistanceMiles),
    checked: o.checked,
    lat: e.venueLatitude, lon: e.venueLongitude,
    priceMin: e.priceMin ?? null, priceCurrency: e.priceCurrency ?? null, venueCity: cleanCity(e.venueCity),
  };
}

const REGISTER_GROUPS: EveningGroup[] = ['Live music', 'Comedy & shows', 'Quiz & pub nights', 'Clubs & late'];

function isoWeekday(day: number): number {
  const dow = new Date(day * 86_400_000).getUTCDay();
  return dow === 0 ? 7 : dow;
}

/** Register rules expanded to concrete evenings: today and the next REGISTER_HORIZON_DAYS days, stale rules left out. A rule with several
 *  times on one night becomes ONE row (first start, the rest in laterStarts). Price and age labels were taken from the venue's text by the job. */
export function registerEntries(rows: RegisterRow[], o: EveningEntryOptions): EveningEntry[] {
  const today = localDayNumber(o.now, o.timezone);
  const out: EveningEntry[] = [];
  for (const r of rows) {
    const ageDays = (o.now.getTime() - new Date(r.lastConfirmedAt).getTime()) / 86_400_000;
    if (!(ageDays <= REGISTER_MAX_AGE_DAYS[r.kind])) continue;
    const fallback = REGISTER_GROUPS.find((g) => g === r.defaultGroup) ?? null;
    const labels: EveningLabel[] = [];
    if (r.price === 'Free') labels.push('Free');
    if (r.age === '18+' || r.age === 'All ages') labels.push(r.age);
    const miles = o.venueMiles?.[normVenue(r.venueName)] ?? null;
    const confirmed = new Intl.DateTimeFormat('en-CA', { timeZone: o.timezone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(r.lastConfirmedAt));
    for (let day = today; day <= today + REGISTER_HORIZON_DAYS; day++) {
      const d = new Date(day * 86_400_000);
      const ymd = { y: d.getUTCFullYear(), m: d.getUTCMonth() + 1, d: d.getUTCDate() };
      const iso = `${ymd.y}-${String(ymd.m).padStart(2, '0')}-${String(ymd.d).padStart(2, '0')}`;
      if (r.kind === 'dated' ? r.onDate !== iso : !r.weekdays.includes(isoWeekday(day))) continue;
      if (!registerRowSpeaksFor(r, iso)) continue;
      if (r.kind === 'recurring' && (!inWeeksOfMonth(day, r.weeksOfMonth) || (r.validUntil && iso > r.validUntil))) continue;
      const starts = r.times.map((t) => localInstantIso(ymd, Number(t.slice(0, 2)), Number(t.slice(3, 5)), o.timezone));
      out.push({
        id: `reg:${r.venueName}|${r.title}|${iso}`, title: displayTitle(r.title), start: starts[0],
        end: starts.length > 1 ? new Date(new Date(starts[starts.length - 1]).getTime() + DEFAULT_EVENT_MS).toISOString() : null,
        group: settleGroup(eveningGroup({ title: r.title, venue: r.venueName }) ?? fallback, r.title, starts[0], o.timezone), labels, venue: venueOf(r.venueName, o),
        href: r.sourceUrl, source: 'register', distanceMiles: miles, driveMinutes: miles != null && distanceLabel(miles, o.cityName) !== `In ${o.cityName}` ? driveMinutes(miles) : null, checked: confirmed,
        ...(starts.length > 1 ? { laterStarts: starts.slice(1) } : {}),
        ...(r.kind === 'recurring' ? { recurring: true } : {}),
      });
    }
  }
  return out;
}

/** A title reduced for comparing shows: lower case, punctuation and the articles "the", "a", "an" dropped. Cottiers listed the same
 *  night twice, "Frankie Mack Ultimate Christmas Cracker" and "Frankie Mack – The Ultimate Christmas Cracker" (owner 2026-11-14:
 *  merged in code, the register table is not changed). */
export function showTitleKey(t: string): string {
  // Accents are folded: "Fonn Mor" and "Fonn Mór" are one name (Òran Mór's Hogmanay, owner 25 Dec 2026).
  return t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').replace(/\b(the|a|an)\b/g, ' ').replace(/\s+/g, ' ').trim();
}

/** The same show listed by two sources ("DF Concerts Presents: NOAHFINNCE" from the venue's calendar and "NOAHFINNCE" from
 *  Ticketmaster): same start instant and one title contains the other. */
export function sameShow(a: EveningEntry, b: EveningEntry): boolean {
  if (a.start !== b.start) return false;
  const x = showTitleKey(a.title), y = showTitleKey(b.title);
  return x.length > 0 && y.length > 0 && (x === y || x.includes(y) || y.includes(x));
}

/** One venue under two names: "SWG3" is the Galvanizers SWG3 too. */
export const oneShowVenue = (a: string | null, b: string | null): boolean => {
  const [x, y] = [showTitleKey(a ?? ''), showTitleKey(b ?? '')].sort((p, q) => p.length - q.length);
  return !!x && (x === y || y.startsWith(`${x} `) || y.endsWith(` ${x}`));
};
/** One show under two titles: one contains the other. */
export const oneShowTitle = (a: string, b: string): boolean => {
  const [x, y] = [showTitleKey(a), showTitleKey(b)];
  return !!x && !!y && (x.includes(y) || y.includes(x));
};

/** How far apart the doors and the start of one show can be. */
export const DOORS_TO_START_MS = 2 * 3_600_000;

/** One show in both the venue register and Ticketmaster (owner 25 Dec 2026: "It's A Wonderful Life….Mostly", Òran Mór: the venue's page says
 *  19:00, the doors; Ticketmaster 19:45, the start). The same title at the same venue on the same day is one row, Ticketmaster's, which has the
 *  ticket link. Its time is the start: of two times at most two hours apart the later one, since the doors come first (Bahookie, 30 Dec:
 *  Ticketmaster 19:30, the venue 21:00); further apart it is Ticketmaster's. With several shows a day the register row joins the nearest.
 *  A day Ticketmaster does not list keeps the register's row. A register row with several times is left alone. */
export function mergeRegisterShows(tm: EveningEntry[], register: EveningEntry[], timezone: string): EveningEntry[] {
  const dayOf = (e: EveningEntry) => localDayNumber(new Date(e.start), timezone);
  const shows = [...tm];
  const kept = register.filter((r) => {
    if (r.laterStarts?.length) return true;
    const gap = (i: number) => Math.abs(Date.parse(shows[i].start) - Date.parse(r.start));
    const same = shows.flatMap((s, i) => (dayOf(s) === dayOf(r) && oneShowTitle(s.title, r.title) && oneShowVenue(s.venue, r.venue) ? [i] : []));
    if (!same.length) return true;
    const at = same.reduce((best, i) => (gap(i) < gap(best) ? i : best));
    const show = shows[at];
    const start = gap(at) <= DOORS_TO_START_MS && r.start > show.start ? r.start : show.start;
    shows[at] = { ...show, start, title: r.title.length < show.title.length ? r.title : show.title, labels: [...new Set([...show.labels, ...r.labels])] };
    return false;
  });
  return [...shows, ...kept];
}

/** All evening candidates, passed events dropped, one row per show (same start and overlapping title; the shorter title is kept),
 *  sorted by start. The same title at the same venue and start, listed twice by one source (a series row), counts once too. */
export function buildEveningEntries(o: EveningEntryOptions): EveningEntry[] {
  const out: EveningEntry[] = [];
  const candidates = [
    ...o.feed.map((i) => ownEntry(i, o)),
    ...mergeRegisterShows((o.ticketmaster ?? []).flatMap((i) => ticketmasterEntry(i, o) ?? []), registerEntries(o.register ?? [], o), o.timezone),
    ...(o.sport ?? []).map((g) => sportEntry(g, o)),
  ];
  for (const c of candidates) {
    if (!c) continue;
    if (hasEnded({ start: c.start, end: c.end ?? new Date(new Date(c.start).getTime() + DEFAULT_EVENT_MS).toISOString() }, o.now, o.timezone)) continue;
    const at = out.findIndex((x) => sameShow(x, c));
    if (at === -1) out.push(c);
    else if (c.title.length < out[at].title.length) out[at] = { ...c, labels: [...new Set([...c.labels, ...out[at].labels])] };
    else out[at] = { ...out[at], labels: [...new Set([...out[at].labels, ...c.labels])] };
  }
  return out.sort((a, b) => a.start.localeCompare(b.start));
}

/** The shape the threshold engine reads. A holiday row counts under its holiday's group, like any other group. */
export function toThresholdItems(entries: EveningEntry[]): EveningItem[] {
  return entries.map((e) => ({ start: e.start, group: e.season?.label ?? e.group, ...(e.hours ? { end: e.end, open: true } : {}) }));
}
