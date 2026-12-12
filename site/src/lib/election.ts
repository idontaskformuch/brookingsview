import { buildNow } from './build-clock.mjs';
/** Election 2026, phase 1 (/vote): types, build-time validation and the pure date helpers.
 *  Spec: .claude/specs/election-2026.md. Dependency-free on purpose -- the same helpers run in
 *  the build and in the page's browser <script> (days left / passed dates are recomputed in the
 *  town's timezone, like every other time-relative surface; the build value is the fallback).
 *
 *  Hard rules enforced HERE, not by convention:
 *   - rule 6: every date, place and link carries a source URL that is listed in `sources`;
 *     assertElectionValid() throws (failing the build) otherwise.
 *   - rule 3: every URL's host must be on the town's `officialHosts` allowlist.
 *   - no AI text: everything rendered comes from the config, nothing is generated. */

export interface SourcedLink { label: string; url: string; source_url: string }

export interface KeyDate {
  id: string;
  /** Calendar date, YYYY-MM-DD, in the town's timezone. */
  date: string;
  label: string;
  /** Optional plain detail line, copied from the source (hours, "allow 7 days"). */
  detail?: string;
  /** Rendered prominently (Broomfield's last recommended mail day). */
  prominent?: boolean;
  source_url: string;
}

export interface VotePlace {
  name: string;
  address: string;
  /** 'early' = before Election Day, 'election_day' = open on Election Day. */
  kind: 'early' | 'election_day';
  /** One line per schedule row, copied from the source. */
  schedule?: string[];
  source_url: string;
}

export interface ElectionConfig {
  enabled: boolean;
  /** Whether the election block (and the results banner) may appear on the front page. Off in every town since 2026-11-07: the results pages stay live and indexed, the front page does not carry them. */
  homepage: boolean;
  /** YYYY-MM-DD */
  election_date: string;
  /** Local "HH:MM" the polls close; the CityStatus row and the results fetch both start here. */
  polls_close_local: string;
  authority: { name: string; url: string; phone?: string; phone_note?: string; source_url: string };
  /** Official hosts (exact, or a parent domain) any URL in this block may point to. */
  officialHosts: string[];
  /** Official pages this block was built from, shown under "Sources". */
  sources: { label: string; url: string }[];
  /** Verified against the sources on this date (YYYY-MM-DD); shown as "Last checked". */
  checked_on: string;
  key_dates: KeyDate[];
  registration?: { text: string; link?: SourcedLink; source_url: string };
  mail_ballot?: { text: string; link?: SourcedLink; tracking?: SourcedLink; source_url: string };
  places: VotePlace[];
  places_note?: { text: string; source_url: string };
  /** Link to the official list/lookup -- the list itself is not copied. */
  polling_place_lookup?: SourcedLink;
  drop_boxes?: SourcedLink;
  sample_ballot?: SourcedLink;
  /** Contest names as the official source words them -- names only, no descriptions. */
  ballot: { items: { name: string }[]; source_url: string; note?: string };
  /** Used by phase 2. */
  races_in_scope?: string[];
  /** Days (YYYY-MM-DD, local, both inclusive) the front-page / today results link card is shown. The
   *  browser hides it after `until` without a rebuild (ResultsBanner.astro). */
  results_banner?: { from: string; until: string };
  /** Phase 2 (/election-results): where the official numbers live. Every link needs a source_url in `sources`. */
  results?: {
    /** Name of the body whose numbers are shown/linked, e.g. "Riverside County Registrar of Voters". */
    source_name: string;
    /** True when the Worker fetches this town's results (/api/election-results); false = link only. */
    live: boolean;
    link: SourcedLink;
    /** Broomfield: local contests are not in the state feed, so they are linked, never copied. */
    local_link?: SourcedLink;
    /** Extra sourced line shown on the results page (e.g. California's counting-continues notice). */
    notice?: { text: string; source_url: string };
  };
}

const YMD = /^\d{4}-\d{2}-\d{2}$/;

function hostOk(url: string, hosts: string[]): boolean {
  let h: string;
  try {
    const u = new URL(url);
    if (u.protocol !== 'https:') return false;
    h = u.hostname.toLowerCase();
  } catch { return false; }
  return hosts.some((o) => h === o || h.endsWith('.' + o));
}

/** Throws (listing every problem) when the block breaks the sourcing rules. */
export function assertElectionValid(townId: string, cfg: ElectionConfig): void {
  const p: string[] = [];
  const sourceUrls = new Set(cfg.sources.map((s) => s.url));
  const needSource = (what: string, src: string | undefined) => {
    if (!src) p.push(`${what}: no source_url (rule 6 -- a field without a source is not published)`);
    else if (!sourceUrls.has(src)) p.push(`${what}: source_url ${src} is not listed in sources`);
  };
  const needHost = (what: string, url: string | undefined) => {
    if (url && !hostOk(url, cfg.officialHosts)) p.push(`${what}: ${url} is not https on an official host (${cfg.officialHosts.join(', ')})`);
  };
  const link = (what: string, l: SourcedLink | undefined) => {
    if (!l) return;
    needSource(what, l.source_url); needHost(what, l.url);
    if (!l.label.trim()) p.push(`${what}: empty label`);
  };

  if (!YMD.test(cfg.election_date)) p.push(`election_date "${cfg.election_date}" is not YYYY-MM-DD`);
  if (!YMD.test(cfg.checked_on)) p.push(`checked_on "${cfg.checked_on}" is not YYYY-MM-DD`);
  if (cfg.results_banner) {
    const { from, until } = cfg.results_banner;
    if (!YMD.test(from) || !YMD.test(until) || from > until) p.push(`results_banner ${from}..${until} is not a YYYY-MM-DD range`);
  }
  if (cfg.officialHosts.length === 0) p.push('officialHosts is empty');
  for (const s of cfg.sources) needHost(`sources[${s.label}]`, s.url);
  needSource('authority', cfg.authority.source_url); needHost('authority.url', cfg.authority.url);
  if (cfg.key_dates.length === 0) p.push('key_dates is empty');
  const ids = new Set<string>();
  for (const d of cfg.key_dates) {
    if (ids.has(d.id)) p.push(`key_dates: duplicate id ${d.id}`);
    ids.add(d.id);
    if (!YMD.test(d.date)) p.push(`key_dates[${d.id}]: date "${d.date}" is not YYYY-MM-DD`);
    needSource(`key_dates[${d.id}]`, d.source_url);
  }
  if (cfg.registration) { needSource('registration', cfg.registration.source_url); link('registration.link', cfg.registration.link); }
  if (cfg.mail_ballot) {
    needSource('mail_ballot', cfg.mail_ballot.source_url); link('mail_ballot.link', cfg.mail_ballot.link); link('mail_ballot.tracking', cfg.mail_ballot.tracking);
  }
  for (const pl of cfg.places) {
    needSource(`places[${pl.name}]`, pl.source_url);
    if (!pl.address.trim()) p.push(`places[${pl.name}]: empty address`);
  }
  if (cfg.places_note) needSource('places_note', cfg.places_note.source_url);
  link('polling_place_lookup', cfg.polling_place_lookup);
  link('drop_boxes', cfg.drop_boxes);
  link('sample_ballot', cfg.sample_ballot);
  if (cfg.results) {
    link('results.link', cfg.results.link); link('results.local_link', cfg.results.local_link);
    if (cfg.results.notice) needSource('results.notice', cfg.results.notice.source_url);
  }
  needSource('ballot', cfg.ballot.source_url);

  if (p.length > 0) {
    throw new Error(`Election config for "${townId}" failed the sourcing check (${p.length} problem(s)):\n` + p.map((x) => `  - ${x}`).join('\n'));
  }
}

/** Whole calendar days from `today` (YYYY-MM-DD) to `date`; negative = passed. */
export function daysBetween(today: string, date: string): number {
  const [y1, m1, d1] = today.split('-').map(Number);
  const [y2, m2, d2] = date.split('-').map(Number);
  return Math.round((Date.UTC(y2, m2 - 1, d2) - Date.UTC(y1, m1 - 1, d1)) / 86_400_000);
}

/** Today's calendar date in an IANA timezone, YYYY-MM-DD. */
export function todayIn(timezone: string, now: Date = buildNow()): string {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(now);
  const get = (t: string) => parts.find((x) => x.type === t)!.value;
  return `${get('year')}-${get('month')}-${get('day')}`;
}

export type DateStatus = 'upcoming' | 'today' | 'passed';
export function statusFor(today: string, date: string): DateStatus {
  const d = daysBetween(today, date);
  return d > 0 ? 'upcoming' : d === 0 ? 'today' : 'passed';
}

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

/** "Monday, October 26" (year omitted when `withYear` is false). Pure calendar math, no timezone. */
export function formatYmd(ymd: string, withYear = false): string {
  const [y, m, d] = ymd.split('-').map(Number);
  const wd = WEEKDAYS[new Date(Date.UTC(y, m - 1, d)).getUTCDay()];
  return `${wd}, ${MONTHS[m - 1]} ${d}${withYear ? `, ${y}` : ''}`;
}

/** Lead sentence under the H1; deterministic text from the date only. */
export function leadSentence(today: string, electionDate: string, cityName: string): string {
  const days = daysBetween(today, electionDate);
  const when = formatYmd(electionDate, true);
  if (days > 1) return `Election Day in ${cityName} is ${when}, ${days} days from today.`;
  if (days === 1) return `Election Day in ${cityName} is tomorrow, ${when}.`;
  if (days === 0) return `Today is Election Day in ${cityName}: ${when}.`;
  return `The ${electionDate.slice(0, 4)} election in ${cityName} was held ${when}. It is over.`;
}

/** Days after the election when a page becomes noindex (spec: 30). */
export const NOINDEX_AFTER_DAYS = 30;
export function isPastNoindexWindow(today: string, electionDate: string): boolean {
  return daysBetween(electionDate, today) > NOINDEX_AFTER_DAYS;
}

/** /vote is a how-to-vote guide: once Election Day is over it answers nothing, so it is noindex and out of the
 *  nav and footer from the next local day (owner B4, 2026-11-11). astro.config.mjs mirrors this for the sitemap. */
export function isVoteOver(today: string, electionDate: string): boolean {
  return daysBetween(today, electionDate) < 0;
}

/** /election-results stays indexable with the frozen unofficial numbers until 1 December (Election Day + 28), then
 *  noindex (owner B4, 2026-11-11). astro.config.mjs mirrors this for the sitemap. */
export const RESULTS_INDEX_DAYS = 28;
export function isPastResultsIndexWindow(today: string, electionDate: string): boolean {
  return daysBetween(electionDate, today) >= RESULTS_INDEX_DAYS;
}

/** The UTC instant at which local wall-clock `hhmm` occurs on `ymd` in `timezone`. */
export function zonedInstant(ymd: string, hhmm: string, timezone: string): Date {
  const [y, m, d] = ymd.split('-').map(Number);
  const [hh, mm] = hhmm.split(':').map(Number);
  const guess = Date.UTC(y, m - 1, d, hh, mm);
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-CA', { timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
      .formatToParts(new Date(guess)).map((x) => [x.type, x.value]),
  );
  const asLocal = Date.UTC(Number(parts.year), Number(parts.month) - 1, Number(parts.day), Number(parts.hour), Number(parts.minute));
  return new Date(guess - (asLocal - guess));
}

/** Days after Election Day during which the CityStatus row points at /election-results (certification
 *  is not source-verified; matches the Worker's fetchUntil of 2026-11-30). */
export const RESULTS_WINDOW_DAYS = 27;
/** The row turns into the results link when that town's polls close (ElectionConfig.polls_close_local):
 *  owner decision 2026-10-28, Brookings and Broomfield 19:00, Moreno Valley 20:00 local. */

export interface ElectionStatusBuilt {
  value: string;
  asOf: Date;
  expiresAt: string;
  href?: string;
  /** The browser swaps the row to this text/link once `at` has passed (no rebuild needed). */
  then?: { at: string; value: string; href: string };
}

/** CityStatus row: "Election Day: Tue Nov 3 · How to vote" until the polls close on Election Day, then
 *  "Results: unofficial · see results" (swapped in the browser at that instant and also what a later
 *  build ships) until RESULTS_WINDOW_DAYS after the election, then null (null-means-omit). */
export function buildElectionStatus(
  electionDate: string, timezone: string, pollsCloseLocal: string, now: Date = buildNow(),
): ElectionStatusBuilt | null {
  const today = todayIn(timezone, now);
  const [y, m, d] = electionDate.split('-').map(Number);
  const resultsAt = zonedInstant(electionDate, pollsCloseLocal, timezone);
  const windowEnd = new Date(Date.UTC(y, m - 1, d + RESULTS_WINDOW_DAYS + 1, 12)).toISOString();
  const results = { value: 'Results: unofficial · see results', href: '/election-results/' };
  const days = daysBetween(today, electionDate);
  if (days < -RESULTS_WINDOW_DAYS) return null;
  if (days < 0 || now >= resultsAt) return { ...results, asOf: now, expiresAt: windowEnd };
  const short = formatYmd(electionDate).replace(/^(\w{3})\w*, (\w{3})\w* (\d+)$/, '$1 $2 $3');
  return {
    value: `Election Day: ${short} · How to vote`,
    asOf: now,
    expiresAt: windowEnd,
    then: { at: resultsAt.toISOString(), ...results },
  };
}

export interface ResultsBannerBuilt {
  href: string;
  /** Text before the polls close and after (the browser swaps at `swapAt`). */
  before: string;
  after: string;
  /** The card is visible from `showFrom` (inclusive) until `showUntil` (exclusive), ISO instants. */
  showFrom: string;
  showUntil: string;
  swapAt: string;
  /** Visible at `now` (the build's own verdict; the browser re-checks the clock). */
  visible: boolean;
  /** The window is over at `now`: the page ships no card at all (crawlers and no-JS visitors). */
  expired: boolean;
  /** Text at `now`. */
  text: string;
}

function clockLabel(hhmm: string): string {
  const [h, m] = hhmm.split(':').map(Number);
  return `${h % 12 || 12}${m ? `:${String(m).padStart(2, '0')}` : ''} ${h < 12 ? 'AM' : 'PM'}`;
}

function nextDay(ymd: string): string {
  const [y, m, d] = ymd.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + 1)).toISOString().slice(0, 10);
}

/** The "Election results" card on the front page and /today. Null when the town has no election block or
 *  no window. Texts follow the clock: before the polls close, then after. A link-only town (results.live
 *  false) never says "live updates". */
export function buildResultsBanner(cfg: ElectionConfig, timezone: string, now: Date = buildNow()): ResultsBannerBuilt | null {
  if (!cfg.enabled || !cfg.results_banner) return null;
  const showFrom = zonedInstant(cfg.results_banner.from, '00:00', timezone);
  const showUntil = zonedInstant(nextDay(cfg.results_banner.until), '00:00', timezone);
  const swapAt = zonedInstant(cfg.election_date, cfg.polls_close_local, timezone);
  const before = `Election night results — polls close ${clockLabel(cfg.polls_close_local)}`;
  const after = cfg.results?.live === false ? 'Election results — where to find the official numbers' : 'Election results — live updates';
  return {
    href: '/election-results/', before, after,
    showFrom: showFrom.toISOString(), showUntil: showUntil.toISOString(), swapAt: swapAt.toISOString(),
    visible: now >= showFrom && now < showUntil,
    expired: now >= showUntil,
    text: now >= swapAt ? after : before,
  };
}
