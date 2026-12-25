/** /today/ written into the HTML (Broomfield AdSense plan F3, owner yes 2026-11-12). For a town with SiteConfig.todayPage the page answers
 *  "what is on in <town> today?" without JavaScript: the date, today's forecast, today's meetings, today's hours, traffic incidents,
 *  today's events and what is open tonight. Each block is drawn only when it has something in it.
 *
 *  Indexing (owner, 2026-11-12: at least `minBlocks` blocks with content; owner 25 Dec 2026: /tonight/'s median rule, never one day's count).
 *  On Christmas Day Broomfield's page had two blocks, went noindex and fell out of the sitemap, the menu and the footer for the day.
 *   - Measure: the MEDIAN number of filled blocks over today and the next 13 days (evening.nights). In at `minBlocks`, an indexed page stays
 *     down to TODAY_EXIT_SLACK below it.
 *   - Inertia as /tonight/ (lib/evening-verdict.ts applyEveningInertia): an indexed page goes noindex only after 72 h and 3 builds below the
 *     bar, also when the OpenStreetMap read failed (`requireOpenTonightData`; Broomfield 23 Dec 2026).
 *   - The count is the `today` part of /evening-state.json, which every build already reads from the live site (Glasgow's challenge lets that
 *     address through, not /today/). Its `indexed` says whether the live page is indexed. A read that fails twice stops the build.
 *  It stays noindex before `indexFrom`. Pure functions but todayIndexingForTown; pages/today.astro fetches. */
import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { applyEveningInertia, EVENING_GRACE_BUILDS, EVENING_STATE_PATH, readTwice, type EveningState, type LiveRead } from './evening-verdict';
import { median, EVENING_NIGHTS } from './evening-threshold';
import { DAY_MS } from './units';
import type { WeatherPeriod, PlaceHoursRow, PlaceHoursException } from './db';
import { hoursOnDate, isPastStalenessThreshold } from './place-hours';
import { formatClock, isRoundTheClock } from './facility-hours';

export interface TodayPageConfig {
  /** Blocks with content on the median day before the page is indexable. */
  minBlocks: number;
  /** Keep the page noindex while the town has no Open tonight data (no fresh OpenStreetMap snapshot). */
  requireOpenTonightData: boolean;
  /** YYYY-MM-DD: noindex before this town date whatever else holds (Broomfield 2026-11-19, owner 2026-11-12: a week to watch the blocks). */
  indexFrom?: string;
}

export const TODAY_BLOCKS = ['weather', 'meetings', 'hours', 'traffic', 'events', 'openTonight'] as const;
export type TodayBlockId = (typeof TODAY_BLOCKS)[number];

export const TODAY_INDEX_DAYS = EVENING_NIGHTS;
/** An indexed page stays at a median half a block under the bar, as /tonight/'s groups do (in at 3, out below 2.5). */
export const TODAY_EXIT_SLACK = 0.5;

/** What is known about the coming days. Weather is written every day from a forecast read every day, so today's answer stands for all of
 *  them; an incident says nothing about tomorrow, so traffic counts today only. */
export interface TodayOutlook {
  firstIso: string;
  weather: boolean;
  trafficToday: boolean;
  /** Days ("YYYY-MM-DD") with a meeting, and with an event. */
  meetingDays: ReadonlySet<string>;
  eventDays: ReadonlySet<string>;
  hoursOn: (iso: string) => boolean;
  openTonightOn: (iso: string) => boolean;
}

/** The blocks with content on each of the next `days` days, today first. */
export function todayBlocksByDay(o: TodayOutlook, days = TODAY_INDEX_DAYS): TodayBlockId[][] {
  return Array.from({ length: days }, (_, i) => {
    const iso = new Date(Date.parse(`${o.firstIso}T00:00:00Z`) + i * DAY_MS).toISOString().slice(0, 10);
    const filled: Record<TodayBlockId, boolean> = {
      weather: o.weather, meetings: o.meetingDays.has(iso), hours: o.hoursOn(iso), traffic: i === 0 && o.trafficToday,
      events: o.eventDays.has(iso), openTonight: o.openTonightOn(iso),
    };
    return TODAY_BLOCKS.filter((b) => filled[b]);
  });
}

/** `indexed` = what the build that wrote it made the live page. */
export type TodayState = EveningState;

export interface TodayIndexVerdict {
  indexable: boolean;
  reason: 'before-index-date' | 'no-open-tonight-data' | 'too-few-blocks' | 'held' | 'ok';
  medianBlocks: number;
  state: TodayState;
}

export function todayIndexVerdict(o: {
  townId: string; cfg: TodayPageConfig; blocksByDay: TodayBlockId[][]; openTonightHasData: boolean; todayIso: string; now: Date; previous: TodayState | null;
}): TodayIndexVerdict {
  const medianBlocks = median(o.blocksByDay.map((b) => b.length));
  const answer = (indexable: boolean, reason: TodayIndexVerdict['reason'], state: EveningState): TodayIndexVerdict =>
    ({ indexable, reason, medianBlocks, state: { ...state, indexed: indexable } });
  if (o.cfg.indexFrom && o.todayIso < o.cfg.indexFrom) return answer(false, 'before-index-date', { townId: o.townId, belowSince: null, belowBuilds: 0 });
  const wasIndexed = o.previous?.indexed === true;
  const noData = o.cfg.requireOpenTonightData && !o.openTonightHasData;
  const enough = !noData && medianBlocks >= o.cfg.minBlocks - (wasIndexed ? TODAY_EXIT_SLACK : 0);
  const inertia = applyEveningInertia({ townId: o.townId, thresholdIndexable: enough, wasIndexed, state: o.previous, now: o.now });
  return answer(inertia.indexable, enough ? 'ok' : inertia.indexable ? 'held' : noData ? 'no-open-tonight-data' : 'too-few-blocks', inertia.state);
}

const LIVE_HEADERS = { 'user-agent': 'ViewMediaBuild/1.0' };

/** The `today` part of the live /evening-state.json. 404, or a file from before 25 Dec 2026 without that part = nothing known (the page then
 *  has to reach the entry bar). Any other failure, or another town's file = a failed read. */
export async function liveTodayState(siteUrl: string, townId: string, fetchImpl: typeof fetch = fetch): Promise<LiveRead<TodayState | null>> {
  const path = `/${EVENING_STATE_PATH}`;
  try {
    const res = await fetchImpl(new URL(path, siteUrl), { signal: AbortSignal.timeout(8000), headers: LIVE_HEADERS });
    if (res.status === 404) return { ok: true, value: null };
    if (res.status !== 200) return { ok: false, error: `${path} answered HTTP ${res.status}` };
    const s = await res.json();
    if (s?.townId !== townId) return { ok: false, error: `${path} is not a state file for ${townId}` };
    const t = s.today;
    if (t === undefined) return { ok: true, value: null };
    if (!(t?.belowSince === null || typeof t?.belowSince === 'string') || !Number.isInteger(t.belowBuilds) || typeof t.indexed !== 'boolean') {
      return { ok: false, error: `${path} has a malformed today part` };
    }
    return { ok: true, value: { townId, belowSince: t.belowSince, belowBuilds: t.belowBuilds, indexed: t.indexed } };
  } catch (e) { return { ok: false, error: `${path} could not be read (${e instanceof Error ? e.name : 'error'})` }; }
}

/** What the page calls: the live state, the verdict, the build log line and the file for the sitemap filter and the next build. */
export async function todayIndexingForTown(o: {
  townId: string; siteUrl: string; cfg: TodayPageConfig; blocksByDay: TodayBlockId[][]; openTonightHasData: boolean; todayIso: string; now: Date;
  fetchImpl?: typeof fetch; retryMs?: number; dir?: string;
}): Promise<TodayIndexVerdict> {
  const live = await readTwice(() => liveTodayState(o.siteUrl, o.townId, o.fetchImpl), o.retryMs);
  if (!live.ok) {
    throw new Error(`[today] ${o.townId}: could not read the live indexing state from ${o.siteUrl} (tried twice): ${live.error}. `
      + `Build stopped: ${o.townId} is not deployed, so the live /today/ keeps its robots tag.`);
  }
  const v = todayIndexVerdict({ ...o, previous: live.value });
  const count = v.state.belowSince ? `; below the bar since ${v.state.belowSince}, build ${v.state.belowBuilds} of >= ${EVENING_GRACE_BUILDS}` : '';
  console.log(`[build] /today/: ${v.indexable ? 'indexable' : 'noindex'} (${v.reason}), median ${v.medianBlocks} blocks over ${o.blocksByDay.length} days `
    + `(${o.blocksByDay.map((b) => b.length).join(' ')}), today: ${o.blocksByDay[0].join(', ') || 'none'}, was indexed ${live.value ? live.value.indexed : 'unknown'}${count}`);
  writeTodayVerdict(o.townId, v.indexable, v.state, o.dir);
  return v;
}

/** The town's calendar date: ISO for <time datetime>, and "Thursday, November 12" (en-US) / "Thursday 12 November" (en-GB). */
export function todayDate(now: Date, timezone: string, gb = false): { iso: string; label: string } {
  const iso = new Intl.DateTimeFormat('en-CA', { timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
  const label = new Intl.DateTimeFormat(gb ? 'en-GB' : 'en-US', { timeZone: timezone, weekday: 'long', month: 'long', day: 'numeric' }).format(now);
  return { iso, label };
}

/** The forecast periods that start on the town's today, in source order, as "This Afternoon: Sunny, high 67°F". Words are the source's
 *  (name, short); a daytime period's temperature is its high, a night's its low. A stale snapshot has no period for today: nothing shown. */
export function weatherToday(periods: WeatherPeriod[], now: Date, timezone: string): string[] {
  const { iso } = todayDate(now, timezone);
  return periods
    .filter((p) => p.start && todayDate(new Date(p.start), timezone).iso === iso)
    .map((p) => {
      const temp = p.temp === null ? '' : `, ${p.is_daytime ? 'high' : 'low'} ${p.temp}°${p.unit}`;
      return `${p.name}: ${p.short}${temp}`;
    });
}

export interface TodayHoursPlace {
  slug: string;
  name: string;
  /** places.verified_date: the Neon driver hands a DATE over as a Date (local midnight), not a string. */
  verified_date: string | Date | null;
  hours: PlaceHoursRow[];
  exceptions: PlaceHoursException[];
}

/** Today's hours for places with structured hours checked within `staleDays`: "9:00 AM–9:00 PM", "Open 24 hours" or "Closed today".
 *  A weekday nobody recorded is left out (unknown is not closed). On a public holiday and the day before it (`guard`) only the hours a place
 *  states for that very date count: "Closed today" on Christmas Day, never the usual hours (owner 25 Dec 2026: the block was hidden).
 *  `iso`: another day than today, for the count of the coming days. */
export function hoursToday(
  places: TodayHoursPlace[], now: Date, timezone: string, staleDays: number, gb = false, guard: readonly string[] = [], iso = todayDate(now, timezone).iso,
): { slug: string; name: string; text: string }[] {
  const weekday = new Date(`${iso}T12:00:00Z`).getUTCDay();
  const out: { slug: string; name: string; text: string }[] = [];
  for (const p of places) {
    if (p.hours.length === 0 || isPastStalenessThreshold(p.verified_date, staleDays, now)) continue;
    const day = hoursOnDate(iso, weekday, p.hours, p.exceptions, guard); // day before a holiday: exception rows only (holiday-guard.ts)
    if (day === null) continue;
    const text = day === 'closed'
      ? 'Closed today'
      : day.map((w) => (isRoundTheClock(w.opens, w.closes) ? 'Open 24 hours' : `${formatClock(w.opens, gb)}–${formatClock(w.closes, gb)}`)).join(', ');
    out.push({ slug: p.slug, name: p.name, text });
  }
  return out;
}

/** The page's verdict for the sitemap filter in astro.config.mjs (same hand-off file as lib/traffic-verdict.ts), so tag and sitemap agree;
 *  `state` goes into dist/evening-state.json. */
export const TODAY_VERDICT_FILE = '.today-verdict.json';
export function writeTodayVerdict(townId: string, indexable: boolean, state?: TodayState, dir = process.cwd()): void {
  try { writeFileSync(resolve(dir, TODAY_VERDICT_FILE), JSON.stringify({ townId, indexable, state })); } catch { /* read-only: the filter then falls back to its own rule */ }
}
