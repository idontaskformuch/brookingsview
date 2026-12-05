/** Closure Watch (/closures) state machine -- see Handoff: Information Hub
 *  Tier 1, Feature A, and ai_pipeline/closure_watch_digest.py (which mirrors
 *  this same three-state decision on the Python side, for the AI-prose
 *  generation job). Kept as a pure function, separate from db.ts's actual
 *  queries, same tradeoff as lib/home-sales.ts -- unit-testable without a
 *  DB, see closure-watch.test.ts.
 *
 *  ABSOLUTE RULE (see closures.astro): the Watch state must never assert or
 *  imply a closure is coming. This module only decides WHICH of the three
 *  states applies -- the actual "no closure has been announced" copy is
 *  hardcoded in the page component, outside any AI path.
 */

export type ClosureWatchState = 'confirmed' | 'watch' | 'clear';

export interface SchoolClosure {
  district: string;
  title: string | null;
  message: string;
  url: string | null;
  posted_at: string;
}

export interface WeatherAlert {
  event: string;
  areaDesc: string | null;
  url: string | null;
  startsAt: string;
  endsAt: string | null;
  headline: string | null;
  description: string | null;
  instruction: string | null;
}

export interface ClosureWatchStatus {
  state: ClosureWatchState;
  /** All districts with a confirmed closure right now (Confirmed state) --
   *  a plain array, not just the first one, so a second simultaneous
   *  district's own notice is never silently dropped. Empty outside the
   *  Confirmed state. */
  closures: SchoolClosure[];
  alert: WeatherAlert | null;
  /** How many closure_history rows exist for this alert's event type in this
   *  town -- 0 either means "never correlated" or "no history yet"; the
   *  caller can't tell those apart from this number alone, which is exactly
   *  why min_historical_closures_for_watch defaults to 0 (inert) until a
   *  human judges there's enough history to trust the distinction. */
  historicalCount: number;
  /** Whether the district's notices could be read (owner 2026-12-05 p2), see schoolSourceHealth(). */
  source: SchoolSourceHealth;
}

/** One finished scrape_runs row of the district's school_alerts source. */
export interface SchoolSourceRun { status: string; finished_at: string | null }

/** Owner 2026-12-05 p2: when the district's source is paused/off in config, or its latest run failed, nothing may say "no closure
 *  has been announced" -- we did not read the district. The line becomes a plain link to the district's own page instead (label
 *  and url, no explanation). lastGoodReadAt is the latest SUCCESSFUL read only, never the build time; null = none on record. */
export interface SchoolSourceHealth { readable: boolean; lastGoodReadAt: string | null; label: string; url: string }

/** scrape_runs statuses that are a finished read: ok/degraded = the district page was read, error = it was not. skipped, stub,
 *  manual and running are not reads and are filtered out before this (db.ts getSchoolSourceRuns). */
const SUCCESSFUL_READ = new Set(['ok', 'degraded']);

export function schoolSourceHealth(
  runsInConfig: boolean,
  latestRun: SchoolSourceRun | null,
  lastGoodRun: SchoolSourceRun | null,
  link: { label: string; url: string },
): SchoolSourceHealth {
  const readable = runsInConfig && latestRun !== null && SUCCESSFUL_READ.has(latestRun.status);
  return { readable, lastGoodReadAt: lastGoodRun?.finished_at ?? null, label: link.label, url: link.url };
}

/**
 * Confirmed always wins over Watch, regardless of what alert is active --
 * a district's own notice is ground truth. Watch downgrades to Clear when
 * minHistoricalClosuresForWatch is set (>0) and this specific alert event
 * hasn't met that bar in closure_history -- see that config field's own
 * comment in configs/<town_id>.json for why it ships inert (0) by default.
 */
export function computeClosureWatchState(
  closures: SchoolClosure[],
  activeAlert: WeatherAlert | null,
  historicalCount: number,
  minHistoricalClosuresForWatch: number,
  source: SchoolSourceHealth,
): ClosureWatchStatus {
  if (closures.length > 0) {
    return { state: 'confirmed', closures, alert: null, historicalCount: 0, source };
  }
  if (!activeAlert) {
    return { state: 'clear', closures: [], alert: null, historicalCount: 0, source };
  }
  if (minHistoricalClosuresForWatch > 0 && historicalCount < minHistoricalClosuresForWatch) {
    return { state: 'clear', closures: [], alert: activeAlert, historicalCount, source };
  }
  return { state: 'watch', closures: [], alert: activeAlert, historicalCount, source };
}

/** True when a surface may say that no closure has been announced: the district's notices were read on the latest run. A notice
 *  already on record (confirmed) is shown either way -- it is the district's own word. */
export function mayClaimNoClosure(status: Pick<ClosureWatchStatus, 'source'>): boolean {
  return status.source.readable;
}

/** The status in one line (Fas 4 Closure Watch, owner spec 2026-11-20: "Status på en rad + Last checked"), shared by /closures/ and the
 *  rail module so they never disagree. Says only what has (not) been announced, never what will happen. When the district could not
 *  be read (owner 2026-12-05 p2) the line is the district's own link (href set), with no claim and no explanation. */
export function closureStatusLine(status: Pick<ClosureWatchStatus, 'state' | 'closures' | 'alert' | 'source'>): { line: string; tone: 'alert' | 'notice' | 'quiet'; href?: string } {
  if (status.state === 'confirmed' && status.closures.length > 0) {
    return { line: status.closures.length > 1 ? `${status.closures.length} school closure notices` : (status.closures[0].title || 'School closure notice'), tone: 'alert' };
  }
  if (!mayClaimNoClosure(status)) return { line: status.source.label, tone: 'quiet', href: status.source.url };
  if (status.state === 'watch' && status.alert) return { line: `${status.alert.event} in effect · no closure announced`, tone: 'notice' };
  return { line: 'No school closures announced', tone: 'quiet' };
}
