import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  closureStatusLine, computeClosureWatchState, mayClaimNoClosure, schoolSourceHealth, type SchoolClosure, type WeatherAlert,
} from './closure-watch';
import { schoolAlertsSourceFor } from './about-sources';

// Real scrape_runs rows, source_key 'school_alerts', SELECT 2026-12-05 (id: status, finished_at UTC).
//   brookings_sd    16126: ok    2026-12-05 11:01:22.963  (latest and latest ok)
//   moreno_valley_ca 16138: error 2026-12-05 11:01:37.648  (latest: 403 from mvusd.net/engage/news)
//   moreno_valley_ca 15900: ok    2026-12-01 13:31:15.737  (latest ok)
const BROOKINGS_16126 = { status: 'ok', finished_at: '2026-12-05T11:01:22.963Z' };
const MORENO_16138 = { status: 'error', finished_at: '2026-12-05T11:01:37.648Z' };
const MORENO_15900 = { status: 'ok', finished_at: '2026-12-01T13:31:15.737Z' };
const BROOKINGS_LINK = { label: 'Brookings School District closures and notices', url: 'https://www.brookings.k12.sd.us/' };
const MVUSD_LINK = { label: 'MVUSD closures and notices', url: 'https://www.mvusd.net/engage/news' };
const READ = schoolSourceHealth(true, BROOKINGS_16126, BROOKINGS_16126, BROOKINGS_LINK);

/**
 * computeClosureWatchState() mirrors ai_pipeline/closure_watch_digest.py's
 * compute_closure_watch_state() exactly -- two independent implementations
 * of the same three-state decision, one per language, is precisely the
 * setup that drifts silently (same risk tests/test_feature_flags.py's
 * cross-system check was built for in Step 1). The state-machine cases
 * below are loaded from the SAME tests/fixtures/closure_watch_cases.json
 * the Python suite reads -- a change to one implementation that the other
 * doesn't match fails in exactly one suite, without anyone needing to
 * remember to update two independently-written test files by hand.
 */
interface GoldenCase {
  name: string;
  hasClosure: boolean;
  hasAlert: boolean;
  historicalCount: number;
  minRequired: number;
  expectedState: 'confirmed' | 'watch' | 'clear';
}

const FIXTURES_PATH = fileURLToPath(new URL('../../../tests/fixtures/closure_watch_cases.json', import.meta.url));
const GOLDEN_CASES: GoldenCase[] = JSON.parse(readFileSync(FIXTURES_PATH, 'utf-8'));

const DUMMY_CLOSURE: SchoolClosure = {
  district: 'Test District', title: 't', message: 'm', url: null, posted_at: '2026-01-01',
};
const DUMMY_ALERT: WeatherAlert = {
  event: 'Test Alert', areaDesc: null, url: 'https://example.com/alert',
  startsAt: '2026-01-01T00:00:00Z', endsAt: null, headline: null, description: null, instruction: null,
};

describe('computeClosureWatchState -- golden cases (shared with the Python suite)', () => {
  for (const c of GOLDEN_CASES) {
    it(c.name, () => {
      const closures = c.hasClosure ? [DUMMY_CLOSURE] : [];
      const alert = c.hasAlert ? DUMMY_ALERT : null;
      const status = computeClosureWatchState(closures, alert, c.historicalCount, c.minRequired, READ);
      expect(status.state).toBe(c.expectedState);
    });
  }
});

describe('computeClosureWatchState -- transition, not expressible as a single golden case', () => {
  const CLOSURE: SchoolClosure = {
    district: 'Brookings School District 05-1',
    title: 'District closed today',
    message: 'All Brookings School District 05-1 schools are closed today due to weather.',
    url: 'https://www.brookings.k12.sd.us/',
    posted_at: '2026-02-01T12:00:00Z',
  };
  const ALERT: WeatherAlert = {
    event: 'Winter Storm Warning',
    areaDesc: 'Brookings County',
    url: 'https://api.weather.gov/alerts/abc123',
    startsAt: '2026-02-01T00:00:00Z',
    endsAt: '2026-02-02T00:00:00Z',
    headline: 'Winter Storm Warning issued',
    description: 'Heavy snow expected.',
    instruction: 'Travel is not advised.',
  };

  it('transitions from watch to confirmed once a district notice appears', () => {
    const before = computeClosureWatchState([], ALERT, 0, 0, READ);
    expect(before.state).toBe('watch');
    const after = computeClosureWatchState([CLOSURE], ALERT, 0, 0, READ);
    expect(after.state).toBe('confirmed');
  });

  it('carries the alert through on the status object even though Confirmed wins', () => {
    const status = computeClosureWatchState([CLOSURE], ALERT, 5, 0, READ);
    expect(status.closures).toEqual([CLOSURE]);
    expect(status.alert).toBeNull();
  });
});

describe('computeClosureWatchState -- multiple simultaneous district closures', () => {
  const DISTRICT_A: SchoolClosure = {
    district: 'Moreno Valley Unified School District', title: 'District closed today',
    message: 'All MVUSD schools are closed today.', url: 'https://www.mvusd.net/engage/news', posted_at: '2026-02-01T12:00:00Z',
  };
  const DISTRICT_B: SchoolClosure = {
    district: 'Val Verde Unified School District', title: 'Schools closed',
    message: 'All VVUSD schools are closed today.', url: 'https://www.valverde.edu/', posted_at: '2026-02-01T13:00:00Z',
  };

  it('returns both districts, not just the first, when both have a confirmed closure', () => {
    const status = computeClosureWatchState([DISTRICT_A, DISTRICT_B], null, 0, 0, READ);
    expect(status.state).toBe('confirmed');
    expect(status.closures).toEqual([DISTRICT_A, DISTRICT_B]);
  });

  it('still returns exactly one district in the single-district case (unchanged behavior)', () => {
    const status = computeClosureWatchState([DISTRICT_A], null, 0, 0, READ);
    expect(status.state).toBe('confirmed');
    expect(status.closures).toEqual([DISTRICT_A]);
  });

  it('returns an empty closures array when nothing is confirmed', () => {
    const status = computeClosureWatchState([], null, 0, 0, READ);
    expect(status.state).toBe('clear');
    expect(status.closures).toEqual([]);
  });
});

describe('Fas 4 Closure Watch (owner spec 2026-11-20)', () => {
  const read = (f: string) => readFileSync(fileURLToPath(new URL(f, import.meta.url)), 'utf8');
  it('one status line for the page and the rail, never a prediction', () => {
    expect(closureStatusLine({ state: 'clear', closures: [], alert: null, source: READ })).toEqual({ line: 'No school closures announced', tone: 'quiet' });
    const alert = { event: 'Winter Storm Warning', areaDesc: null, url: null, startsAt: '2026-11-21T06:00:00Z', endsAt: null, headline: null, description: null, instruction: null };
    expect(closureStatusLine({ state: 'watch', closures: [], alert, source: READ })).toEqual({ line: 'Winter Storm Warning in effect · no closure announced', tone: 'notice' });
    const c = { district: 'Brookings School District 05-1', title: 'No school Monday', message: 'm', url: null, posted_at: '2026-11-21T06:00:00Z' };
    expect(closureStatusLine({ state: 'confirmed', closures: [c], alert: null, source: READ })).toEqual({ line: 'No school Monday', tone: 'alert' });
    expect(closureStatusLine({ state: 'confirmed', closures: [c, c], alert: null, source: READ }).line).toBe('2 school closure notices');
  });
  it('the page: status line under the H1, one collapsed "How this page works" last (no second About), the rail module, no arcade game', () => {
    const page = read('../pages/closures.astro');
    expect(page).toMatch(/<h1>\{pageMeta\.h1\}<\/h1>\s*<h2 class=\{`cw-status/);
    expect(page).not.toMatch(/<AboutThisPage/);
    expect(page).toMatch(/<details class="cw-methodology" slot="about">\s*<summary>How this page works<\/summary>/);
    expect(page).not.toMatch(/<details(?![^>]*slot="about")/);
    expect(page).toMatch(/<RailModules slot="rail" page="closures"/);
    expect(page).not.toMatch(/AI paragraph|generated by AI/);
    const related = read('./db.ts');
    const branch = /pageType === 'closure_watch'\) \{([\s\S]*?)\} else if/.exec(related)?.[1] ?? '';
    expect(branch).not.toBe('');
    expect(branch).not.toMatch(/gameItem/);
  });
});

describe('district not read: no "no closure announced" anywhere (owner 2026-12-05 p2, QA closures.unread-source-claims-none)', () => {
  const read = (f: string) => readFileSync(fileURLToPath(new URL(f, import.meta.url)), 'utf8');
  const MV = 'Moreno Valley Unified School District';
  const BR = 'Brookings School District 05-1';

  it('today\'s config: MVUSD school_alerts is paused (not running), Brookings runs', () => {
    expect(schoolAlertsSourceFor('moreno_valley_ca', MV)).toEqual({ key: 'school_alerts', runs: false });
    expect(schoolAlertsSourceFor('brookings_sd', BR)).toEqual({ key: 'school_alerts', runs: true });
    expect(schoolAlertsSourceFor('glasgow', MV)).toBeNull();
  });

  it('Moreno Valley today (paused, latest run 16138 error): the line is the MVUSD link, last checked = 15900', () => {
    const src = schoolSourceHealth(false, MORENO_16138, MORENO_15900, MVUSD_LINK);
    expect(src).toEqual({ readable: false, lastGoodReadAt: '2026-12-01T13:31:15.737Z', ...MVUSD_LINK });
    const status = computeClosureWatchState([], null, 0, 0, src);
    expect(mayClaimNoClosure(status)).toBe(false);
    expect(closureStatusLine(status)).toEqual({ line: 'MVUSD closures and notices', tone: 'quiet', href: 'https://www.mvusd.net/engage/news' });
  });

  it('a running source whose latest run failed (Moreno Valley 1-5 Dec, before the pause) is not read either', () => {
    const src = schoolSourceHealth(true, MORENO_16138, MORENO_15900, MVUSD_LINK);
    expect(src.readable).toBe(false);
    const alert = { event: 'Red Flag Warning', areaDesc: null, url: null, startsAt: '2026-12-05T06:00:00Z', endsAt: null, headline: null, description: null, instruction: null };
    const line = closureStatusLine(computeClosureWatchState([], alert, 0, 0, src));
    expect(line.line).not.toMatch(/no closure/i);
    expect(line.href).toBe('https://www.mvusd.net/engage/news');
  });

  it('a source with no finished read at all is not read; no last-checked time', () => {
    expect(schoolSourceHealth(true, null, null, MVUSD_LINK)).toEqual({ readable: false, lastGoodReadAt: null, ...MVUSD_LINK });
  });

  it('Brookings today (16126 ok): unchanged, and last checked is the read, not the build', () => {
    expect(READ).toEqual({ readable: true, lastGoodReadAt: '2026-12-05T11:01:22.963Z', ...BROOKINGS_LINK });
    expect(closureStatusLine(computeClosureWatchState([], null, 0, 0, READ)).line).toBe('No school closures announced');
  });

  it('a district notice on record still shows when the latest read failed (it is the district\'s own word)', () => {
    const c = { district: MV, title: 'Schools closed', message: 'm', url: null, posted_at: '2026-12-01T13:00:00Z' };
    const src = schoolSourceHealth(false, MORENO_16138, MORENO_15900, MVUSD_LINK);
    expect(closureStatusLine(computeClosureWatchState([c], null, 0, 0, src))).toEqual({ line: 'Schools closed', tone: 'alert' });
  });

  it('every surface gates its "none announced" wording on mayClaimNoClosure and its time on lastGoodReadAt', () => {
    const page = read('../pages/closures.astro');
    expect(page).toMatch(/\{canClaimNone && \(\s*<p class="cw-no-announcement">/);
    expect(page).toMatch(/\{lastGood && <p class="cw-checked"/);
    expect(page).not.toMatch(/Last checked \{lastChecked\}[^\n]*\n[^\n]*now\b/);
    expect(page).toMatch(/hasClosures \|\| \(canClaimNone && lastGood\)/);
    const rail = read('../components/rail/RailModules.astro');
    expect(rail).toMatch(/closureFull\?\.source\.lastGoodReadAt/);
    expect(rail).not.toMatch(/closureChecked = now\./);
    const city = read('./cityStatus.ts');
    expect(city).toMatch(/!mayClaimNoClosure\(status\)/);
    const today = read('../components/TodayBlock.astro');
    expect(today).toMatch(/mayClaimNoClosure\(closureStatus\)/);
  });
});
