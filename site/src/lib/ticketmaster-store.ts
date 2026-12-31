/** tm_events T2 (design: .claude/specs/tm-events-design.md, owner 13 Dec 2026): the build-side read rule for Ticketmaster events stored
 *  at scrape time (tables tm_fetch_runs + tm_events, migration 084). Pure: lib/db.ts reads the rows, this decides which are shown and
 *  what the build log says about their age. A site reads from here only with `ticketmaster.source: "db"` (default "api").
 *
 *  Read rule (all comparisons on timestamps; "newer" = by started_at; a failed run never decides or counts as newest):
 *  - Dated event: the authoritative run = the newest run with covered_until > start_at. Shown when the run that last saw it started at
 *    or after the authoritative run (equal: that run saw it; later: a newer run saw it in a capped or post-cap window). Earlier: the
 *    authoritative run covered its time and did not return it (cancelled or moved): hidden.
 *  - TBA event (start_at NULL), and a dated event no run's covered_until reaches: shown only if the newest complete or partial run saw it.
 *  - Already over (owner 2026-12-16, refined the same evening), after the rule above, as the API's own "not yet over" rule does for
 *    source "api": a timed event (dates.start.dateTime) is hidden once its dates.end.dateTime <= now (BUILD_NOW) when Ticketmaster gives
 *    one, else once its start dateTime <= now; a date-only event once the town's local date is past its localDate (it stays all of its
 *    own day; a date-only end is not read); a TBA event (no date) is never hidden by time.
 */
import type { RawTicketmasterEvent } from './ticketmaster';
import { DAY_MS } from './units';

const HOUR_MS = 3_600_000;

export interface TmRunRow {
  id: string | number;
  started_at: string | Date;
  covered_until: string | Date | null;
  outcome: 'complete' | 'partial' | 'failed';
  capped_windows: number;
}

export interface TmEventRow {
  tm_id: string;
  start_at: string | Date | null;
  raw: RawTicketmasterEvent;
  last_seen_run_id: string | number;
}

/** A day's many entry times are stored as one row (scrapers/tm_compact.py fold, owner 31 Dec 2026): back to one event per time, each with its own id,
 *  start, status and link, so nothing after this knows of the row. Any other row is itself. */
export function unfoldSlots(raw: RawTicketmasterEvent): RawTicketmasterEvent[] {
  if (!raw.slots) return [raw];
  const { slots, firstDates, ...row } = raw;
  const first = { ...row, dates: firstDates };
  // null in a slot: the first time has the field, this one has not
  return slots.map((s) => Object.fromEntries(Object.entries({ ...first, ...s }).filter(([, v]) => v !== null)) as unknown as RawTicketmasterEvent);
}

/** Every stored row, `size` at a time in tm_id order: `page(after)` gives the next rows after that id ('' = from the start). */
export async function readAllPages(size: number, page: (after: string) => Promise<TmEventRow[]>): Promise<TmEventRow[]> {
  const all: TmEventRow[] = [];
  for (;;) {
    const rows = await page(all.at(-1)?.tm_id ?? '');
    all.push(...rows);
    if (rows.length < size) return all;
  }
}

/** Thrown when no run at all exists for the town's query_key (new site, or radius/centre/horizon changed): the build fails, as an empty
 *  event list did before (no empty event pages deployed). Remedy: run the ingest once. The only hard fail of source "db". */
export class TicketmasterStoreMissing extends Error {}

/** Staleness thresholds (owner 13 Dec): a ::warning:: at 36 h, a titled ::warning:: at 7 days; the build passes either way. */
export const TM_STALE_WARN_MS = 36 * HOUR_MS;
export const TM_STALE_LOUD_MS = 7 * DAY_MS;
/** "The newest run that covers the next 14 days" is the run the staleness warnings are about. */
export const TM_FRESH_COVER_DAYS = 14;
/** Capped windows in this many consecutive runs (newest first) -> ::warning:: (the known limitation of prefix coverage). */
export const TM_CAP_STREAK_WARN = 3;

const ms = (v: string | Date): number => new Date(v).getTime();
const key = (v: string | number): string => String(v);

/** Usable runs (complete or partial), newest first by started_at (id breaks a tie). */
function usableRuns(runs: TmRunRow[]): TmRunRow[] {
  return runs.filter((r) => r.outcome !== 'failed')
    .sort((a, b) => ms(b.started_at) - ms(a.started_at) || Number(b.id) - Number(a.id));
}

export type TmVerdict = 'shown-deciding-run' | 'shown-later-run' | 'hidden-cancelled' | 'shown-newest-run' | 'hidden-not-in-newest-run';

/** Why one stored event is shown or hidden (exported for the tests and the build log). */
export function tmEventVerdict(event: TmEventRow, runs: TmRunRow[]): TmVerdict {
  const usable = usableRuns(runs);
  const startedById = new Map(runs.map((r) => [key(r.id), ms(r.started_at)]));
  const seenStarted = startedById.get(key(event.last_seen_run_id)) ?? -Infinity;
  if (event.start_at != null) {
    const start = ms(event.start_at);
    const deciding = usable.find((r) => r.covered_until != null && ms(r.covered_until) > start);
    if (deciding) {
      const d = ms(deciding.started_at);
      if (seenStarted === d && key(event.last_seen_run_id) === key(deciding.id)) return 'shown-deciding-run';
      if (seenStarted >= d) return 'shown-later-run';
      return 'hidden-cancelled';
    }
  }
  const newest = usable[0];
  return newest && key(event.last_seen_run_id) === key(newest.id) ? 'shown-newest-run' : 'hidden-not-in-newest-run';
}

/** True when the event is already over at `now` (see the module docstring); `timezone` is the town's IANA zone. */
export function tmEventOver(raw: RawTicketmasterEvent, now: Date, timezone: string): boolean {
  const start = raw.dates?.start;
  if (start?.dateTime) return ms(raw.dates?.end?.dateTime ?? start.dateTime) <= now.getTime();
  if (start?.localDate) return localDateOf(now, timezone) > start.localDate;
  return false;
}

/** YYYY-MM-DD of an instant in `timezone` (en-CA formats as ISO), compared as a string: no DST arithmetic. */
function localDateOf(d: Date, timezone: string): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
}

export function isTmEventShown(event: TmEventRow, runs: TmRunRow[]): boolean {
  return tmEventVerdict(event, runs).startsWith('shown');
}

export interface TmStoreRead {
  raw: RawTicketmasterEvent[];
  /** ::warning:: lines for the build log (staleness, recurring caps); the build passes with them. */
  warnings: string[];
  /** The plain log line: how many rows were served, from which runs, and how old they are. */
  summary: string;
}

/** The read rule over every stored row of one town + query_key, minus events already over at `now` (BUILD_NOW) in the town's
 *  `timezone`, plus the build-side guards. Throws TicketmasterStoreMissing when no run exists at all for the query_key. */
export function readTicketmasterStore(queryKey: string, runs: TmRunRow[], events: TmEventRow[], now: Date, timezone: string): TmStoreRead {
  if (runs.length === 0) {
    throw new TicketmasterStoreMissing(`[ticketmaster] no tm_fetch_runs row for query_key ${queryKey} (source "db") -- failing the build so empty event pages are not deployed. Run the ingest once for this town (scripts/tm-fetch.ts + python -m scrapers.tm_ingest).`);
  }
  const nowMs = now.getTime();
  const unfolded = events.filter((e) => isTmEventShown(e, runs)).flatMap((e) => unfoldSlots(e.raw).map((raw) => ({ ...e, raw })));
  // An entry time can stand in a day's row and, from a run that did not reach the end of that day, on its own: the newest reading counts.
  const newestOf = new Map<string, TmEventRow>();
  for (const e of unfolded) {
    const other = newestOf.get(e.raw.id);
    if (!other || Number(e.last_seen_run_id) > Number(other.last_seen_run_id)) newestOf.set(e.raw.id, e);
  }
  const ruled = [...newestOf.values()];
  const shown = ruled.filter((e) => !tmEventOver(e.raw, now, timezone));
  const over = ruled.length - shown.length;
  const usable = usableRuns(runs);
  const warnings: string[] = [];

  // Staleness: the newest run whose coverage reaches 14 days past its own start.
  const fresh = usable.find((r) => r.covered_until != null && ms(r.covered_until) >= ms(r.started_at) + TM_FRESH_COVER_DAYS * DAY_MS);
  const age = fresh ? nowMs - ms(fresh.started_at) : Infinity;
  const ageText = fresh ? `run ${fresh.id} started ${new Date(fresh.started_at).toISOString()}, ${Math.floor(age / HOUR_MS)} h old` : 'no run has covered the next 14 days';
  if (age > TM_STALE_LOUD_MS) {
    const days = Number.isFinite(age) ? Math.floor(age / DAY_MS) : null;
    warnings.push(`::warning title=Ticketmaster data ${days ?? 'unknown'} days old::[ticketmaster] the newest run covering the next ${TM_FRESH_COVER_DAYS} days for ${queryKey} is older than 7 days (${ageText}); the build serves the last stored data.`);
  } else if (age > TM_STALE_WARN_MS) {
    warnings.push(`::warning::[ticketmaster] the newest run covering the next ${TM_FRESH_COVER_DAYS} days for ${queryKey} is older than 36 h (${ageText}).`);
  }

  // Recurring caps: capped windows in the newest TM_CAP_STREAK_WARN or more consecutive usable runs.
  let streak = 0;
  for (const r of usable) { if (r.capped_windows > 0) streak++; else break; }
  if (streak >= TM_CAP_STREAK_WARN) {
    warnings.push(`::warning::[ticketmaster] ${queryKey}: the newest ${streak} runs all had capped windows -- cancellations at and after the first capped window are not dropped until a run gets past the cap (design: known limitation).`);
  }

  const served = new Map<string, number>();
  for (const e of shown) served.set(key(e.last_seen_run_id), (served.get(key(e.last_seen_run_id)) ?? 0) + 1);
  const startedById = new Map(runs.map((r) => [key(r.id), ms(r.started_at)]));
  const parts = [...served.entries()].sort((a, b) => (startedById.get(b[0]) ?? 0) - (startedById.get(a[0]) ?? 0))
    .map(([id, n]) => `run ${id}: ${n} (${startedById.has(id) ? `${Math.floor((nowMs - startedById.get(id)!) / HOUR_MS)} h old` : 'run row missing'})`);
  const summary = `[ticketmaster] source db for ${queryKey}: ${shown.length} of ${ruled.length} event(s) in ${events.length} stored row(s) shown; ${over > 0 ? `${over} already over; ` : ''}${parts.join(', ') || 'none served'}`;
  return { raw: shown.map((e) => e.raw), warnings, summary };
}
