/** The sports hub (sports-deep S6, owner 2026-12-04): /sports/ and /sports/<team>/ for a town whose `sports` config block has teams
 *  with a source (`programs` with `group`) and a `register`, shown only while `sports.enabled` is true. Pure functions over sport_events
 *  rows and the town's config; the pages only render what these return. No town names or town branches here (standards.md): the city
 *  name, the groups, the venues and every string come from config and strings/<country>/sports.json `hub`.
 *
 *  Rules (spec .claude/specs/sports-deep-phase3-draft-2026-11-15.md, sections 1a, 1b, 3):
 *  - venue: the source's venue; for a home game without one, the team's venue_overrides (one day > span) then home_venue; an
 *    "unconfirmed" override = "Venue to be confirmed". An away game shows only what the source names, never a town or distance.
 *  - town + distance: a home venue in sports.venues whose town is not the city shows the town, and the distance from
 *    sports.distance_origin in whole miles when both have coordinates (then the page carries the OpenStreetMap credit).
 *  - source link per row: the row's own url, else the team's fixtures_link (the club's own match page, Sportmonks gives no link),
 *    else the team's link. A row without any is dropped (QA: every row has a source link).
 *  - Sportmonks rows: only games of a team in team_ids (lib/sportmonks-teams.ts); they belong to the team(s) whose name they carry.
 *  - team page index rule (answer 6 F3): index only with >= 1 upcoming game AND >= 5 games within +-60 days.
 */
import { haversineMiles } from './town-boundary';
import { forCountry, type CountryId } from './country-profile';
import { sportLabel } from './sports-registry.generated';
import { keepSportmonksTeams } from './sportmonks-teams';
import { isSportsHubBlock } from './sports-hub-gate.mjs';
import gbStrings from '../../../strings/gb/sports.json';
import usStrings from '../../../strings/us/sports.json';
import { SPORTS_RESULT_DAYS as RESULT_DAYS } from './constants';
import { DAY_MS, WEEK_DAYS } from './units';
import { siteThresholds } from './thresholds.mjs';
export { RESULT_DAYS, WEEK_DAYS };

export type HubStrings = typeof gbStrings.hub;
export const hubStrings = (country: string): HubStrings => forCountry(country as CountryId, usStrings.hub, gbStrings.hub);

export const MAX_RESULTS = siteThresholds().sports.maxResults;
export const MAX_ROWS = siteThresholds().sports.maxRows;
export const INDEX_WINDOW_DAYS = siteThresholds().sports.indexWindowDays;
export const INDEX_MIN_GAMES = siteThresholds().sports.indexMinGames;

export interface HubTeam {
  id: string; name: string; group: 'town' | 'around'; sport: string; gender?: string;
  link?: string; fixtures_link?: string; home_venue?: string; venue_overrides?: VenueOverride[]; sportmonks_team_id?: number;
}
interface VenueOverride { date?: string; from?: string; to?: string; opponent?: string; status: 'confirmed' | 'unconfirmed'; venue?: string }
interface Venue { lat: number | null; lon: number | null; town: string }
export interface HubConfig {
  enabled?: boolean; programs?: any[]; register?: any[]; venues?: Record<string, Venue>; venue_names?: Record<string, string>; distance_origin?: string; sources?: any[];
}

/** A sport_events row as the hub reads it (lib/db.ts getHubSportEvents). */
export interface HubRow {
  id: number; source: string; programId: string | null; homeProgramId: string | null; homeName: string | null;
  awayProgramId: string | null; awayName: string | null; startAt: Date; tz: string; timeTba: boolean; status: string;
  scoreHome: number | null; scoreAway: number | null; venue: string | null; competition: string | null; url: string | null;
}

export interface HubGame {
  id: number; teamIds: string[]; group: 'town' | 'around'; sport: string; startMs: number; ymd: string; day: string; time: string;
  title: string; home: string; away: string; venue: string | null; place: string | null; distance: string | null;
  competition: string | null; status: string; result: string | null; scoreHome: number | null; scoreAway: number | null;
  href: string; sourceDomain: string; sportmonks: boolean;
  /** A home game whose venue is not in sports.venues: its town is unknown, so the page cannot say whether it is outside the city
   *  (QA: the dist check fails on it until the venue is added to config). */
  venueUnknown: boolean;
}

export interface HubContext { city: string; country: string; locale: string; tz: string }

/** True when the town's sports block is a hub: enabled, with a register and at least one team with a group. */
export function isSportsHub(block: HubConfig | null | undefined): boolean {
  return isSportsHubBlock(block); // lib/sports-hub-gate.mjs: the same rule astro.config.mjs reads
}

/** Teams with a source and a group (the register's link-only rows never get a page). */
export function hubTeams(block: HubConfig | null | undefined): HubTeam[] {
  return (block?.programs ?? []).filter((p: any) => p?.status === 'source' && (p.group === 'town' || p.group === 'around')) as HubTeam[];
}

/** sport_events program ids to read: the teams, plus the program a Sportmonks source writes its league rows to. */
export function hubProgramIds(block: HubConfig | null | undefined): string[] {
  const ids = new Set(hubTeams(block).map((t) => t.id));
  for (const s of block?.sources ?? []) if (s?.adapter === 'sportmonks' && s.program) ids.add(s.program);
  return [...ids];
}

export const fill =(tpl: string, vars: Record<string, string | number>): string =>
  tpl.replace(/\{(\w+)\}/g, (m, k) => (k in vars ? String(vars[k]) : m));

export function ymdIn(d: Date, tz: string): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
}

export function dayLabel(d: Date, tz: string, locale: string): string {
  const parts = new Intl.DateTimeFormat(locale, { timeZone: tz, weekday: 'short', day: 'numeric', month: 'short' }).formatToParts(d);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? '';
  return locale === 'en-GB' ? `${get('weekday')} ${get('day')} ${get('month')}` : `${get('weekday')}, ${get('month')} ${get('day')}`;
}

function timeLabel(d: Date, tz: string, locale: string): string {
  return new Intl.DateTimeFormat(locale, { timeZone: tz, hour: locale === 'en-GB' ? '2-digit' : 'numeric', minute: '2-digit', hour12: locale !== 'en-GB' })
    .format(d).replace(/\s?([AP])M$/i, (_, a) => ` ${a.toUpperCase()}M`);
}

/** A link the hub may write: an absolute http(s) URL or a site path ("/sports/celtic/"), else null. Escaping keeps a value inside its
 *  attribute; this keeps "javascript:", "data:" and protocol-relative "//host" links out altogether (owner 2026-12-04). */
export function safeHref(href: string | null | undefined): string | null {
  if (typeof href !== 'string') return null;
  const h = href.trim();
  if (/^\/(?![/\\])/.test(h)) return h; // "/\host" is read as "//host" by browsers
  try {
    const u = new URL(h);
    return u.protocol === 'https:' || u.protocol === 'http:' ? h : null;
  } catch {
    return null;
  }
}

export const domainOf = (href: string): string => {
  try { return new URL(href).hostname.replace(/^www\./, ''); } catch { return ''; }
};

/** The venue a home game is played at when the source names none (sports/venues.py home_venue, same order). */
export function configHomeVenue(team: HubTeam, ymd: string): { venue: string | null; tbc: boolean } {
  const entries = team.venue_overrides ?? [];
  const hit = entries.find((e) => e.date === ymd) ?? entries.find((e) => !e.date && e.from && e.to && e.from <= ymd && ymd <= e.to);
  if (hit) return hit.status === 'confirmed' ? { venue: hit.venue ?? null, tbc: false } : { venue: null, tbc: true };
  return { venue: team.home_venue ?? null, tbc: false };
}

/** "about 5 miles from the city centre" (whole miles, at least 1), or null without coordinates on both ends. */
export function distanceText(venue: Venue | undefined, origin: Venue | undefined, s: HubStrings): string | null {
  if (!venue || !origin || venue.lat == null || venue.lon == null || origin.lat == null || origin.lon == null) return null;
  const miles = Math.max(1, Math.round(haversineMiles(origin.lat, origin.lon, venue.lat, venue.lon)));
  return miles === 1 ? s.distance_one : fill(s.distance, { miles });
}

/** Which hub teams a row belongs to, and whether the first of them is at home. */
function teamsOf(row: HubRow, teams: HubTeam[]): { ids: string[]; home: boolean } {
  if (row.source === 'sportmonks') {
    const ids = teams.filter((t) => t.sportmonks_team_id != null && (t.name === row.homeName || t.name === row.awayName));
    return { ids: ids.map((t) => t.id), home: ids.some((t) => t.name === row.homeName) };
  }
  const t = teams.find((x) => x.id === row.programId);
  return t ? { ids: [t.id], home: row.homeProgramId === t.id } : { ids: [], home: false };
}

/** One row as the hub shows it, or null when it belongs to no hub team or has no source link. */
export function toGame(row: HubRow, block: HubConfig, ctx: HubContext, s: HubStrings): HubGame | null {
  const teams = hubTeams(block);
  const { ids, home } = teamsOf(row, teams);
  if (!ids.length) return null;
  // Two hub teams in one game (Celtic v Rangers): the home side's config (venue, link) speaks for the game.
  const team = teams.find((t) => ids.includes(t.id) && t.name === row.homeName) ?? teams.find((t) => t.id === ids[0])!;
  const byId = new Map(teams.map((t) => [t.id, t.name]));
  const homeName = row.homeName ?? (row.homeProgramId ? byId.get(row.homeProgramId) ?? null : null);
  const awayName = row.awayName ?? (row.awayProgramId ? byId.get(row.awayProgramId) ?? null : null);
  if (!homeName || !awayName) return null;
  const href = safeHref(row.url) ?? safeHref(team.fixtures_link) ?? safeHref(team.link);
  if (!href) return null;
  const ymd = ymdIn(row.startAt, ctx.tz);
  // sports.venue_names: a ground the source misspells (Queen's Park's calendar: "The city Stadium").
  let venue = row.venue ? block.venue_names?.[row.venue] ?? row.venue : null;
  let tbc = false;
  if (!venue && home) ({ venue, tbc } = configHomeVenue(team, ymd));
  const places = block.venues ?? {};
  const known = home && venue ? places[venue] : undefined;
  const place = known && known.town !== ctx.city ? known.town : null;
  const distance = place ? distanceText(known, block.distance_origin ? places[block.distance_origin] : undefined, s) : null;
  const final = row.status === 'final' && row.scoreHome != null && row.scoreAway != null;
  const group = teams.some((t) => ids.includes(t.id) && t.group === 'town') ? 'town' : 'around';
  return {
    id: row.id, teamIds: ids, group, sport: team.sport, startMs: row.startAt.getTime(), ymd, day: dayLabel(row.startAt, ctx.tz, ctx.locale),
    // A played game without a kick-off time (results pages give none) shows no time; an upcoming one says TBA.
    time: row.timeTba ? (row.status === 'final' ? '' : 'TBA') : timeLabel(row.startAt, ctx.tz, ctx.locale),
    title: fill(s.versus, { home: homeName, away: awayName }), home: homeName, away: awayName,
    venue: tbc ? s.venue_tbc : venue, place, distance, competition: row.competition, status: row.status,
    result: final ? `${row.scoreHome}–${row.scoreAway}` : null, scoreHome: final ? row.scoreHome : null, scoreAway: final ? row.scoreAway : null,
    href, sourceDomain: domainOf(href), sportmonks: row.source === 'sportmonks', venueUnknown: Boolean(home && venue && !tbc && !places[venue]),
  };
}

/** Every hub game from the rows (Sportmonks guard applied), soonest first; a row shared by two teams (Celtic v Rangers) once. */
export function hubGames(rows: HubRow[], block: HubConfig, ctx: HubContext): HubGame[] {
  const s = hubStrings(ctx.country);
  const seen = new Set<number>();
  return keepSportmonksTeams(rows, block as any)
    .filter((r) => (seen.has(r.id) ? false : (seen.add(r.id), true)))
    .map((r) => toGame(r, block, ctx, s))
    .filter((g): g is HubGame => g !== null)
    .sort((a, b) => a.startMs - b.startMs || a.id - b.id);
}

/** The team page's lede line under the H1 (class hub-lede__meta, allowed by scripts/content_first.mjs since S7, owner 2026-12-05): ONLY
 *  data -- the sport's label, the competition when all the team's games share one, and the home ground (config home_venue, else the
 *  venue of most home games) with its town and distance from sports.venues. No free text; sports-hub.test.ts locks the fields. */
export interface TeamLedeParts { sport: string; competition: string | null; ground: string | null; place: string | null; distance: string | null }

export function teamLedeLine(p: TeamLedeParts, s: HubStrings): string | null {
  const ground = p.ground ? (p.place ? `${p.ground} · ${p.distance ? `${p.place}, ${p.distance}` : p.place}` : p.ground) : null;
  return [p.sport, p.competition, ground && fill(s.team_home_ground, { venue: ground })].filter(Boolean).join(' · ') || null;
}

/** A hub game as /tonight/ and /this-weekend/ list it (sports-deep S7, owner 2026-12-05): the Sport group, both the town and the around
 *  group, only teams with a source. The town is always written out, so only games at a venue in sports.venues get here: a home game
 *  (its own venue or the team's home_venue) -- never an away game in another city, which is no evening out in this town. */
export interface EveningSportGame {
  id: number; title: string; startIso: string; venue: string; town: string; miles: number | null; href: string; group: 'town' | 'around';
}

const EVENING_STATUSES = new Set(['scheduled']);

export function eveningSportGames(games: HubGame[], block: HubConfig): EveningSportGame[] {
  const places = block.venues ?? {};
  const origin = block.distance_origin ? places[block.distance_origin] : undefined;
  return games
    .filter((g) => EVENING_STATUSES.has(g.status) && g.time !== 'TBA' && g.time !== '' && !g.venueUnknown && g.venue && places[g.venue])
    .map((g) => {
      const v = places[g.venue!];
      const miles = origin && origin.lat != null && origin.lon != null && v.lat != null && v.lon != null
        ? haversineMiles(origin.lat, origin.lon, v.lat, v.lon) : null;
      return { id: g.id, title: g.title, startIso: new Date(g.startMs).toISOString(), venue: g.venue!, town: v.town, miles, href: g.href, group: g.group };
    });
}

export interface HubDay { ymd: string; label: string; town: HubGame[]; around: HubGame[]; digest: string | null }

/** Today and the next six days; a day without a game is left out. Town games first, the around group after. Digest only with >= 2 games. */
export function weekDays(games: HubGame[], todayYmd: string, ctx: HubContext): HubDay[] {
  const s = hubStrings(ctx.country);
  const last = addDays(todayYmd, WEEK_DAYS - 1);
  const days = new Map<string, HubDay>();
  for (const g of games) {
    if (g.ymd < todayYmd || g.ymd > last) continue;
    const d = days.get(g.ymd) ?? { ymd: g.ymd, label: g.day, town: [], around: [], digest: null };
    (g.group === 'town' ? d.town : d.around).push(g);
    days.set(g.ymd, d);
  }
  return [...days.values()].sort((a, b) => a.ymd.localeCompare(b.ymd)).map((d) => {
    const parts: string[] = [];
    if (d.town.length >= 2) parts.push(fill(s.day_digest, { n: d.town.length }));
    if (d.around.length && d.town.length) parts.push(fill(s.day_digest_around, { n: d.around.length, city: ctx.city }));
    return { ...d, digest: d.town.length + d.around.length >= 2 && parts.length ? parts.join(' · ') : null };
  });
}

export function addDays(ymd: string, n: number): string {
  return new Date(Date.parse(`${ymd}T12:00:00Z`) + n * DAY_MS).toISOString().slice(0, 10);
}

/** The next game not yet played (from `nowMs`), preferring the town group; null when there is none. */
export function nextGame(games: HubGame[], nowMs: number, group?: 'town' | 'around'): HubGame | null {
  return games.find((g) => g.startMs >= nowMs && g.status === 'scheduled' && (!group || g.group === group)) ?? null;
}

/** Finals within the last RESULT_DAYS days, newest first, at most MAX_RESULTS. */
export function latestResults(games: HubGame[], todayYmd: string): HubGame[] {
  const first = addDays(todayYmd, -RESULT_DAYS);
  return games.filter((g) => g.result && g.ymd >= first && g.ymd <= todayYmd).sort((a, b) => b.startMs - a.startMs).slice(0, MAX_RESULTS);
}

export interface RegisterEntry { id: string; name: string; href: string; internal: boolean; note: string | null }
export interface RegisterSport { sport: string; label: string; entries: RegisterEntry[] }

/** Teams per sport: teams with a source first (to their own page), then link rows (to the club or league). register_only rows have
 *  nothing to link to and are left out. Sports in the order of their first team in config. */
export function registerBySport(block: HubConfig, country: string): RegisterSport[] {
  const out = new Map<string, RegisterSport>();
  const add = (sport: string, e: RegisterEntry) => {
    const r = out.get(sport) ?? { sport, label: sportLabel(sport, country), entries: [] };
    r.entries.push(e);
    out.set(sport, r);
  };
  for (const t of hubTeams(block)) add(t.sport, { id: t.id, name: t.name, href: `/sports/${t.id}/`, internal: true, note: null });
  for (const r of block.register ?? []) {
    const link = safeHref(r.link);
    if ((r.status === 'link' || r.status === 'awaiting_written_answer') && link) {
      add(r.sport, { id: r.id, name: r.name, href: link, internal: false, note: null });
    }
  }
  return [...out.values()];
}

export type FormLetter = 'win' | 'draw' | 'loss';

/** Last `n` finals of a team, oldest first, as win/draw/loss from that team's side. */
export function teamForm(games: HubGame[], team: HubTeam, n = 5): { game: HubGame; result: FormLetter }[] {
  const finals = games.filter((g) => g.teamIds.includes(team.id) && g.scoreHome != null && g.scoreAway != null);
  return finals.slice(-n).map((g) => {
    // toGame fills a club row's own side with the team's name, so the name says which side the team was on.
    const diff = g.home === team.name ? g.scoreHome! - g.scoreAway! : g.scoreAway! - g.scoreHome!;
    return { game: g, result: diff > 0 ? 'win' : diff < 0 ? 'loss' : 'draw' };
  });
}

/** Index rule (answer 6 F3): >= 1 upcoming game AND >= INDEX_MIN_GAMES games within +-INDEX_WINDOW_DAYS days of `todayYmd`. */
export function teamIndexable(games: HubGame[], team: HubTeam, todayYmd: string): boolean {
  const mine = games.filter((g) => g.teamIds.includes(team.id));
  const from = addDays(todayYmd, -INDEX_WINDOW_DAYS);
  const to = addDays(todayYmd, INDEX_WINDOW_DAYS);
  const upcoming = mine.some((g) => g.ymd >= todayYmd && g.status === 'scheduled');
  return upcoming && mine.filter((g) => g.ymd >= from && g.ymd <= to).length >= INDEX_MIN_GAMES;
}

export { NO_DEEP_LINK_DOMAINS, isForbiddenDeepLink } from './sports-hub-gate.mjs';
