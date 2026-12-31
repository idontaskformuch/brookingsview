/** Chicago's small sports from the organizers' own pages (owner 28 Dec 2026, .claude/specs/chicago-small-sports-28dec.md): what the stored rows of
 *  scrapers/chicago_small_sports.py say on /sports/bowling/, /sports/roller-derby/ and /sports/curling/, and the derby nights as events. Pure.
 *
 *  Resident question: which bowling league can I join on which day, when is roller derby on, where do I learn curling, and what does it cost?
 *
 *  - A source not read well for STALE_DAYS is hidden, as on /help/; a league, a class or a night is gone when it is over.
 *  - Nothing says that a league has room, and nothing says what is missing (owner). */
import { haversineMiles } from './town-boundary';
import { localInstantIso } from './local-day';
import { clockFromLocalTime } from './event-row';
import { timesCompact } from './answer-facility';
import { rangeLabel, rowDate } from './public-holidays';
import { DAY_MS } from './units';
import type { TicketmasterFeedItem } from './ticketmaster';
import type { HomeGame, TeamGames } from './home-games';

export const STALE_DAYS = 45;

interface Place { venue: string; address: string; city?: string; zip?: string; phone?: string; url: string }
export interface BowlingRow extends Place {
  sport: 'bowling'; name: string; /** 0 = Sunday. */ weekday: number; times: string[];
  /** The start is one of `times`, about. */ around?: boolean;
  /** "1st Saturday of the month"; every week when not set. */ every?: string;
  group?: 'Youth' | 'Senior'; start?: string; end?: string; off?: string[];
  /** Dollars for one person. */ fee?: number; /** For a full team. */ team_fee?: number; early?: { fee: number; until: string }; register_by?: string; ages?: string;
  /** Bowlers in a team. */ team_size?: number; /** Dollars for one person, a week. */ week_fee?: number;
  /** The row goes after this day; not shown, the source gives no last day. */ over?: string;
  /** Ages for a person who comes without a full team. */ solo_ages?: string;
}
export interface DerbyRow extends Place { sport: 'roller-derby'; name: string; date: string; bouts: { time: string; teams: [string, string] }[]; ends: string; tickets?: string }
export interface CurlingRow extends Place { sport: 'curling'; name: string; date: string; /** Not set when the club gives the day alone. */ times?: string[]; ends?: string; fee?: number; ages?: string }
export type SmallSportRow = BowlingRow | DerbyRow | CurlingRow;
export interface SmallSportsSource { source_id: string; source_url: string; confirmed_at: string; rows: SmallSportRow[] }

export const fresh = (sources: SmallSportsSource[], nowMs: number): SmallSportsSource[] =>
  sources.filter((s) => nowMs - Date.parse(s.confirmed_at) <= STALE_DAYS * DAY_MS);

const rowsOf = <T extends SmallSportRow>(sources: SmallSportsSource[], sport: T['sport'], today: string): T[] =>
  sources.flatMap((s) => s.rows).filter((r): r is T => r.sport === sport && (r.sport === 'bowling' ? (r.end ?? r.over ?? today) >= today : (r as DerbyRow | CurlingRow).date >= today));

export const clockOf = (hhmm: string): string => clockFromLocalTime(hhmm, false);
const day = (ymd: string) => rowDate(ymd, 'en-US').split(', ')[1];

const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
/** The leagues under their weekday, Monday first, by start time. */
export function bowlingByDay(sources: SmallSportsSource[], today: string): { id: string; title: string; rows: BowlingRow[] }[] {
  const rows = rowsOf<BowlingRow>(sources, 'bowling', today);
  return [1, 2, 3, 4, 5, 6, 0].map((d) => ({ id: WEEKDAYS[d].toLowerCase(), title: WEEKDAYS[d],
    rows: rows.filter((r) => r.weekday === d).sort((a, b) => a.times[0].localeCompare(b.times[0]) || a.name.localeCompare(b.name)) })).filter((d) => d.rows.length > 0);
}

/** Each alley of the leagues shown, once, by name: its address and phone stand at the end of the page. */
export function bowlingAlleys(days: { rows: BowlingRow[] }[]): { id: string; row: BowlingRow }[] {
  const byName = new Map(days.flatMap((d) => d.rows).map((r) => [r.venue, r] as const));
  return [...byName].sort(([a], [b]) => a.localeCompare(b)).map(([name, row]) => ({ id: alleyId(name), row }));
}
export const alleyId = (venue: string): string => `alley-${venue.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`;

/** "5:30 PM · Feb 7 – Mar 21, 2027 · Not on Feb 14" */
export function bowlingWhen(r: BowlingRow, today: string): string[] {
  const times = r.times.map(clockOf).join(' or ');
  const off = (r.off ?? []).filter((d) => d >= today);
  return [r.around ? `About ${times}` : times, r.every, r.start && r.end ? rangeLabel(r.start, r.end, 'en-US') : r.start ? `${r.start >= today ? 'Starts' : 'Started'} ${day(r.start)}, ${r.start.slice(0, 4)}` : null, off.length ? `Not on ${off.map(day).join(', ')}` : null].filter((x): x is string => !!x);
}

/** "$74 per person until Jan 1, then $89", "Ages 21 and up", "Register by Jan 20": what still holds today. */
export function bowlingFacts(r: BowlingRow, today: string): string[] {
  const early = r.early && r.early.until >= today ? r.early : null;
  return [r.group, r.fee ? (early ? `$${early.fee} per person until ${day(early.until)}, then $${r.fee}` : `$${r.fee} per person`) : null,
    r.week_fee ? `$${r.week_fee} per person a week` : null, r.team_size ? `Teams of ${r.team_size}` : null, r.team_fee ? `$${r.team_fee} per team` : null, r.ages ? `Ages ${r.ages}` : null, r.solo_ages ? `Ages ${r.solo_ages} if you join without a full team` : null,
    r.register_by && r.register_by >= today ? `Register by ${day(r.register_by)}` : null].filter((x): x is string => !!x);
}

export const derbyNights = (sources: SmallSportsSource[], today: string): DerbyRow[] => rowsOf<DerbyRow>(sources, 'roller-derby', today).sort((a, b) => a.date.localeCompare(b.date));

export interface CurlingClass extends Place { name: string; fee?: number; ages?: string; sessions: { date: string; when: string }[] }
/** The classes of one club with the same name, price and age as one card with its dates. */
export function curlingClasses(sources: SmallSportsSource[], today: string): CurlingClass[] {
  const out = new Map<string, CurlingClass>();
  for (const r of rowsOf<CurlingRow>(sources, 'curling', today).sort((a, b) => a.date.localeCompare(b.date))) {
    const key = JSON.stringify([r.name, r.venue, r.fee, r.ages, r.url]);
    const c = out.get(key) ?? out.set(key, { ...r, sessions: [] }).get(key)!;
    c.sessions.push({ date: r.date, when: [rowDate(r.date, 'en-US'), r.times && r.ends ? timesCompact(r.times[0], r.ends, 'us') : null].filter(Boolean).join(', ') });
  }
  return [...out.values()];
}

const versus = (r: DerbyRow) => r.bouts.map((b) => b.teams.join(' vs. ')).join(', ');

export interface DerbyTown { cityName: string; stateCode: string; timezone: string; center: { latitude: number; longitude: number } }
/** A derby night as a listing of the kind the event pages have, as the clubs' shows are (lib/club-shows.ts): both start times, the link to the
 *  tickets, sport as its kind. `point`: the rink's, from the town's config; without one for the address the night has no point. */
export function derbyListing(r: DerbyRow, points: { address: string; lat: number; lon: number }[], town: DerbyTown): TicketmasterFeedItem {
  const [y, m, d] = r.date.split('-').map(Number);
  const at = (t: string) => localInstantIso({ y, m, d }, Number(t.slice(0, 2)), Number(t.slice(3, 5)), town.timezone);
  const p = points.find((x) => x.address === r.address);
  return { sourceKind: 'ticketmaster', occurs_at: at(r.bouts[0].time).replace('.000Z', 'Z'), ticketmasterEvent: {
    id: `derby-${r.date}`, title: `Roller derby: ${versus(r)}`, attractionId: null, venueId: 'derby:the-rink', venueName: r.venue,
    venueLatitude: p?.lat ?? null, venueLongitude: p?.lon ?? null, venueAddress: r.address, venueCity: town.cityName, venueStateCode: town.stateCode, venueCountryCode: 'US',
    venuePostalCode: r.zip ?? null, venueDistanceMiles: p ? haversineMiles(town.center.latitude, town.center.longitude, p.lat, p.lon) : null,
    ticketUrl: r.tickets ?? r.url, imageUrl: null, imageWidth: null, imageHeight: null, priceRangeText: null, priceMin: null, priceMax: null, priceCurrency: null,
    segment: 'Sports', genre: 'Roller Derby', localDate: r.date, localTime: `${r.bouts[0].time}:00`, club: true, sets: { times: r.bouts.map((b) => `${b.time}:00`), endsAt: at(r.ends) },
  } };
}

/** The nights as home games, for the lists on /sports/. */
export function derbyTeam(nights: { row: DerbyRow; item: TicketmasterFeedItem }[]): TeamGames | null {
  if (!nights.length) return null;
  return { team: { name: 'Windy City Rollers', level: 'club', sport: 'Roller derby', names: [], href: '/sports/roller-derby/' },
    games: nights.map(({ row, item }): HomeGame => ({ day: row.date, localTime: `${row.bouts[0].time}:00`, start: item.occurs_at, opponent: versus(row),
      title: item.ticketmasterEvent.title, venue: row.venue, city: null, event: item.ticketmasterEvent })) };
}
