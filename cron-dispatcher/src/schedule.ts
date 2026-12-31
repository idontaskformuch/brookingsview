// Pure scheduling logic for the cron dispatcher -- no fetch, no env, so it is
// unit-testable (test/schedule.test.ts). index.ts only wires it to GitHub.
//
// Why this Worker exists: GitHub's own `schedule:` starts jobs 4.5-9.5 h late
// on this repo (measured 2026-10-21: closure-watch 10:30Z cron actually
// started 15:09-19:53Z), which makes a "05:30 local" run pointless.
// Cloudflare cron triggers fire on the minute.

import { ALERTS_CRON } from './alerts/towns';

// Twice a day (owner 2026-10-28, Actions minutes): 11:00 UTC = early morning in the US towns, 23:00 UTC = evening. Warnings no longer
// depend on this: the 15-minute alerts cron (src/alerts/) writes them. Deploy order matters -- see cron-dispatcher/README.md.
export const SCRAPE_CRON = '0 11,23 * * *';
// One trigger covers every UTC hour a 05:30 local time can land on (Glasgow 04:30/05:30Z, Central 10:30/11:30Z, Mountain 11:30/12:30Z,
// Pacific 12:30/13:30Z, across DST); dueWorkflows() then keeps only the towns whose LOCAL clock actually reads 05:30 on a day that town runs.
// Cloudflare's free plan caps cron triggers per account, so this is one trigger, not one per town. Every day (the weekday filter is in
// dueWorkflows(), by LOCAL weekday): the forced morning build (owner 2026-11-24) also runs on weekends.
export const MORNING_CRON = '30 4-13 * * *';

export const SCRAPE_WORKFLOWS = [
  'scrape.yml',
  'moval-scrape.yml',
  'broomfield-scrape.yml',
  // Glasgow: scrape + publish + build + deploy + live check (since 2026-10-24).
  'glasgow-scrape.yml',
  // Manchester View, etapp 1 (owner 31 Dec 2026): same steps, still noindex.
  'manchester-scrape.yml',
];

// Chicago's scrape (owner 2026-12-28): GitHub's own schedule for 12:17 UTC started it 17:43-18:52, and on 28 Dec not at all before 19:28. The same two
// times as before, 00:17 and 12:17 UTC, on their own trigger; chicago-deploy.yml follows each green run by itself (workflow_run).
export const CHICAGO_CRON = '17 0,12 * * *';
export const CHICAGO_WORKFLOW = 'chicago-scrape.yml';
// 14:00 UTC (first 15-minute tick): is the 12:17 run finished and green? If not, a GitHub issue + a red run (scripts/check_chicago_scrape.py).
export const CHICAGO_CHECK_WORKFLOW = 'chicago-scrape-check.yml';
export const CHICAGO_CHECK_UTC_HOUR = 14;

// Source staleness, once a day at 09:00 UTC (owner 2026-12-28; GitHub started it 14:54-18:44): rides the first 15-minute tick of the hour.
export const STALENESS_WORKFLOW = 'source-staleness-check.yml';
export const STALENESS_UTC_HOUR = 9;

// Weekly OpenStreetMap snapshot for /tonight's "Open late" (owner 2026-10-29): rides the Monday and Thursday 11:00 UTC scrape ticks, so no
// extra cron trigger is needed (Cloudflare's free plan caps them). Overpass policy: one run per town per week -- the script's 6-day guard
// skips a town on Thursday unless Monday missed it (owner 2026-11-12: one failed Monday must not age a snapshot past the 14-day limit).
export const OSM_WORKFLOW = 'osm-open-late.yml';
// One same-day retry (owner 2026-12-18, after Overpass answered 502 for Broomfield and Moreno Valley on 17 Dec): the first alerts tick of
// 12:00 UTC on the same Monday/Thursday dispatches the workflow once more. The script's 6-day guard skips every town the 11:00 run
// refreshed, so only a town that failed is asked again; nothing later that day, the next try is the next scheduled run.
// osm-open-late.yml's concurrency group makes the retry wait if the 11:00 run is still going.
export const OSM_RETRY_UTC_HOUR = 12;
export const OSM_UTC_DAYS = [1, 4]; // Monday, Thursday

// Curated venue register for /tonight (steg 6): same Monday 11:00 UTC tick, one fetch per venue per week.
export const REGISTER_WORKFLOW = 'evening-register.yml';

// Opening hours from the towns' own pages (order D 4, 2026-11-25): same Monday tick. The workflow reads Briggs Library every Monday
// and the Brookings facility catalog only when the date is 1-7 (once a month).
export const FACILITY_HOURS_WORKFLOW = 'facility-hours.yml';

// Brookings sports (local sports Phase 1): SDSU schedules -> sport_events, once a day at 17:00 UTC. Rides the 15-minute alerts tick (the one
// whose minute is 0-14), so no extra cron trigger is needed. Kept off the 11:00/23:00 UTC scrape ticks so a sports run never overlaps a scrape.
export const SPORTS_WORKFLOW = 'brookings-sports.yml';
export const SPORTS_UTC_HOUR = 17;
// Glasgow sport (Sportmonks, collection only; sports.enabled stays false so nothing is shown): same daily tick, its own workflow.
export const GLASGOW_SPORTS_WORKFLOW = 'glasgow-sports.yml';

// Traffic only (owner Beslut 10, 2026-11-19): Moreno Valley + Broomfield `--only traffic` at 05:00 and 17:00 UTC, so with the 11:00/23:00
// UTC scrape runs the feeds are read every 6 hours. Rides the first 15-minute tick of those hours (no extra cron trigger); no build.
export const TRAFFIC_WORKFLOW = 'traffic.yml';
export const TRAFFIC_UTC_HOURS = [5, 17];

// The daily QA sweep of the live sites (owner 2026-12-08): GitHub's own schedule (06:23 UTC) started it 9-13 h late, close to the 30 h
// watchdog (scripts/check_qa_liveness.py). Rides the first 15-minute tick of 06:00 UTC; qa-daily.yml keeps its schedule as the reserve and
// its `guard` job skips that one when this run finished green the same UTC day.
export const QA_DAILY_WORKFLOW = 'qa-daily.yml';
export const QA_DAILY_UTC_HOUR = 6;

// Broomfield is deliberately absent: its school_alerts sources are disabled
// (zero runs/rows ever, Adams 12 bot-challenge, BVSD app-only), so a morning
// run there would only rebuild with nothing to show. Revisit when a source
// exists (see .claude/state.md, Kö 9).
export const MORNING_TOWNS = [
  { workflow: 'closure-watch-morning.yml', timeZone: 'America/Chicago' },
  { workflow: 'moval-closure-watch-morning.yml', timeZone: 'America/Los_Angeles' },
] as const;

// Forced morning build (owner 2026-11-24): the town's own deploy workflow (workflow_dispatch builds and deploys without a paths/changed check)
// at 05:30 local, so "today"-dependent pages roll over even when no data changed. Moreno Valley's weekdays are covered by
// moval-closure-watch-morning.yml and closure-watch-morning.yml (Brookings), which deploy unconditionally; dispatching the town's deploy
// workflow as well would start two deploys at once, so on weekdays only the closure-watch run goes (owner 2026-11-24).
// Broomfield, Glasgow and Manchester have no closure-watch run, so they get the deploy workflow every day.
export const MORNING_BUILDS = [
  { workflow: 'deploy.yml', timeZone: 'America/Chicago', days: 'weekend' }, // Brookings
  { workflow: 'moval-deploy.yml', timeZone: 'America/Los_Angeles', days: 'weekend' },
  { workflow: 'broomfield-deploy.yml', timeZone: 'America/Denver', days: 'all' },
  { workflow: 'glasgow-deploy.yml', timeZone: 'Europe/London', days: 'all' },
  { workflow: 'manchester-deploy.yml', timeZone: 'Europe/London', days: 'all' },
] as const;

export const MORNING_LOCAL_HOUR = 5;
// Cloudflare fires on the minute; tolerate a small skew either way.
const MORNING_MINUTE_FROM = 25;
const MORNING_MINUTE_TO = 40;

export function localParts(scheduledTime: number, timeZone: string) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hour: 'numeric',
    minute: 'numeric',
    weekday: 'short',
    hourCycle: 'h23',
  }).formatToParts(new Date(scheduledTime));
  const get = (t: string) => parts.find((p) => p.type === t)!.value;
  return { hour: Number(get('hour')), minute: Number(get('minute')), weekday: get('weekday') };
}

/** Workflow files to workflow_dispatch for a given cron + fire time. */
export function dueWorkflows(cron: string, scheduledTime: number): string[] {
  if (cron === SCRAPE_CRON) {
    const at = new Date(scheduledTime);
    const morning = at.getUTCHours() === 11;
    if (morning && at.getUTCDay() === OSM_UTC_DAYS[0]) return [...SCRAPE_WORKFLOWS, OSM_WORKFLOW, REGISTER_WORKFLOW, FACILITY_HOURS_WORKFLOW];
    if (morning && at.getUTCDay() === OSM_UTC_DAYS[1]) return [...SCRAPE_WORKFLOWS, OSM_WORKFLOW];
    return [...SCRAPE_WORKFLOWS];
  }
  if (cron === CHICAGO_CRON) return [CHICAGO_WORKFLOW];
  if (cron === MORNING_CRON) {
    const atMorning = (timeZone: string, days: 'weekday' | 'weekend' | 'all') => {
      const { hour, minute, weekday } = localParts(scheduledTime, timeZone);
      const weekend = weekday === 'Sat' || weekday === 'Sun';
      return (
        hour === MORNING_LOCAL_HOUR &&
        minute >= MORNING_MINUTE_FROM &&
        minute <= MORNING_MINUTE_TO &&
        (days === 'all' || (days === 'weekend' ? weekend : !weekend))
      );
    };
    return [
      ...MORNING_TOWNS.filter((t) => atMorning(t.timeZone, 'weekday')).map((t) => t.workflow),
      ...MORNING_BUILDS.filter((t) => atMorning(t.timeZone, t.days)).map((t) => t.workflow),
    ];
  }
  if (cron === ALERTS_CRON) {
    const at = new Date(scheduledTime);
    if (at.getUTCMinutes() >= 15) return [];
    const hour = at.getUTCHours();
    return [
      ...(hour === SPORTS_UTC_HOUR ? [SPORTS_WORKFLOW, GLASGOW_SPORTS_WORKFLOW] : []),
      ...(TRAFFIC_UTC_HOURS.includes(hour) ? [TRAFFIC_WORKFLOW] : []),
      ...(hour === QA_DAILY_UTC_HOUR ? [QA_DAILY_WORKFLOW] : []),
      ...(hour === STALENESS_UTC_HOUR ? [STALENESS_WORKFLOW] : []),
      ...(hour === CHICAGO_CHECK_UTC_HOUR ? [CHICAGO_CHECK_WORKFLOW] : []),
      ...(hour === OSM_RETRY_UTC_HOUR && OSM_UTC_DAYS.includes(at.getUTCDay()) ? [OSM_WORKFLOW] : []),
    ];
  }
  return [];
}
