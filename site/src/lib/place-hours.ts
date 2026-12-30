/** Broomfield place-layer handoff, Step 4: "open now or not" for the new
 *  `place_hours`/`place_hours_exceptions` schema (db/migrations/045).
 *
 *  Deliberately a SEPARATE module from lib/facility-hours.ts, not an
 *  extension of it -- that file's computeOpenStatus() reads the OLD
 *  hours_structured JSONB (one [open,close] tuple per day, no split-hours,
 *  no exceptions), which every existing /facilities/ route in all three
 *  towns still depends on unchanged. This module reads real rows from
 *  `place_hours` (day_of_week 0=Sunday..6=Saturday, multiple rows per day
 *  allowed for split hours) and `place_hours_exceptions` (always overrides
 *  the regular weekly rows for its own date), per the handoff's own 3.3/3.4
 *  rules.
 *
 *  REVISED 2026-10-15 (Open/Closed badge client-side move): the original
 *  comment here said this must run server-side at build time, "never in
 *  browser JS from a hardcoded offset" -- citing a past Neon DATE/
 *  local-time bug. That bug was about hardcoding a UTC offset instead of
 *  using the real IANA timezone; this module never did that either way --
 *  it uses Intl.DateTimeFormat with the town's real timeZone string
 *  (localParts() below), which resolves DST and offset correctly in a
 *  browser exactly the same way it does in Node. The REAL problem with
 *  running this at build time is the opposite one: a static site rebuilt
 *  only when new data arrives bakes in "now" at build time, so the badge can be
 *  stale for hours after a place actually closes. facilities/
 *  [slug].astro, facilities/index.astro and TodayBlock.astro now import
 *  this module from an inline client <script> instead (same pattern as
 *  components/ShareButton.astro) and call it with a freshly-made `now` on
 *  every page load. That's exactly why calendarDateParts() was pulled out
 *  into its own dependency-free lib/calendar-date.ts (2026-10-15) -- this
 *  module must never import a VALUE from lib/db.ts, which calls
 *  neon(import.meta.env.DATABASE_URL) at module load time and would drag
 *  that into the client bundle. */
import type { PlaceHoursRow, PlaceHoursException } from './db';
import { calendarDateIso, calendarDateParts } from './calendar-date';
import { formatClock, isRoundTheClock } from './facility-hours';
import { sunriseHHMM } from './sun';
import { isUnverifiedHoliday } from './holiday-guard';

/** Where the town is, for an opening time of "sunrise" (order D 3): the window opens at that day's computed sunrise. */
export interface SunContext { lat: number; lon: number; timezone: string }

export type PlaceOpenStatus =
  | { known: false }
  | { known: true; isOpen: true; closesAt: string }
  | { known: true; isOpen: false; opensAt: string; opensLabel: string }
  | { known: true; isOpen: false; opensAt: null; opensLabel: null };

function toMinutes(hhmmss: string): number {
  const [h, m] = hhmmss.split(':').map(Number);
  return h * 60 + m;
}

/** A window that closes at or before its opening time ends the next day: 11:00-02:00, or 10:00-00:00 for "midnight" (The Old Man Bar
 *  and Chipper's Lanes, Broomfield, 2026-11-13). A round-the-clock window is one whole day, as before. */
function endsNextDay(w: { opens: string; closes: string }): boolean {
  return toMinutes(w.closes) <= toMinutes(w.opens) && !isRoundTheClock(w.opens, w.closes);
}

function localParts(instant: Date, timezone: string): { weekday: number; isoDate: string; minutesOfDay: number } {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone, weekday: 'short', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: 'numeric', minute: '2-digit', hour12: false,
  }).formatToParts(instant);
  const get = (t: string) => parts.find((p) => p.type === t)!.value;
  const weekdayShort = get('weekday').toLowerCase();
  // 0=Sunday..6=Saturday, matching place_hours.day_of_week's own convention.
  const weekday = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'].indexOf(weekdayShort);
  const isoDate = `${get('year')}-${get('month')}-${get('day')}`;
  let hour = Number(get('hour'));
  if (hour === 24) hour = 0;
  const minute = Number(get('minute'));
  return { weekday, isoDate, minutesOfDay: hour * 60 + minute };
}

/** Compares two calendar dates by their actual Y/M/D, never by raw string
 *  equality -- the exact "sometimes a string, sometimes already a Date
 *  object" Neon driver ambiguity calendarDateParts() (lib/db.ts) already
 *  exists to solve, confirmed live to matter here too: a naive `date ===
 *  isoDate` string check silently never matched a real
 *  place_hours_exceptions row fetched through the actual TS/neon query
 *  path, even though the exact same value round-tripped fine through
 *  formatFullCalendarDate() elsewhere on the same page (that function
 *  already normalizes through calendarDateParts() too) -- confirmed on a
 *  real build: the Depot Museum's "Upcoming exceptions" list correctly
 *  named Sept 19 as closed while the answer-first paragraph above it,
 *  using the old naive comparison, still claimed "Opens ... Saturday". */
function sameCalendarDate(a: string | Date, isoDate: string): boolean {
  return compareCalendarDates(a, isoDate) === 0;
}

/** -1/0/1, comparing by actual Y/M/D -- never `<`/`<=` on the raw values
 *  directly, which is exactly as unsafe for `valid_from`/`valid_to` as the
 *  naive `===` above was for exceptions (same driver ambiguity, same
 *  fix). Not yet exercised by any real seeded row (every place today has
 *  `valid_from`/`valid_to` NULL), but latent until the first seasonal
 *  place actually uses them -- fixed proactively rather than waiting for
 *  a second live incident to prove it out. */
function compareCalendarDates(a: string | Date, b: string | Date): number {
  const partsA = calendarDateParts(a)!;
  const partsB = calendarDateParts(b)!;
  if (partsA.y !== partsB.y) return partsA.y - partsB.y;
  if (partsA.m !== partsB.m) return partsA.m - partsB.m;
  return partsA.d - partsB.d;
}

/** A given calendar date's windows: the day's exception if one exists
 *  (always wins, per the handoff's own "exceptions always override" rule --
 *  an exception with both opens/closes NULL means closed all day, a real,
 *  sourced fact, not "unknown"), otherwise every regular place_hours row
 *  for that weekday whose valid_from/valid_to (if set) covers the date. */
function windowsForDate(
  isoDate: string, weekday: number, hours: PlaceHoursRow[], exceptions: PlaceHoursException[], sun: SunContext | null = null,
): { opens: string; closes: string }[] {
  const exception = exceptions.find((e) => sameCalendarDate(e.date, isoDate));
  if (exception) {
    return exception.opens && exception.closes ? [{ opens: exception.opens, closes: exception.closes }] : [];
  }
  return hours
    .filter((h) => h.day_of_week === weekday)
    .filter((h) => (!h.valid_from || compareCalendarDates(h.valid_from, isoDate) <= 0)
                && (!h.valid_to || compareCalendarDates(h.valid_to, isoDate) >= 0))
    // opens===closes===null is a real, sourced "closed this day" row (see
    // PlaceHoursRow's own doc comment) -- the SAME "no window" result as no
    // row at all for this weekday, just for a different reason (confirmed
    // closed vs. never asked). Without this filter, a null/null row would
    // reach toMinutes()/formatClock() below and crash on `.split(':')` of
    // null -- unexercised until facilities/[slug].astro's hours_structured
    // backfill (2026-10-03) became the first real data to ever store one;
    // place_hours_exceptions already had the equivalent guard above.
    .filter((h) => h.opens !== null && h.closes !== null)
    .map((h) => ({ opens: resolveOpens(h.opens as string, isoDate, sun), closes: h.closes as string }))
    // "sunrise" without the town's coordinates (or on a day the sun does not rise) is unknown, never a guessed time.
    .filter((w): w is { opens: string; closes: string } => w.opens !== null);
}

function resolveOpens(opens: string, isoDate: string, sun: SunContext | null): string | null {
  if (opens !== 'sunrise') return opens;
  return sun ? sunriseHHMM(isoDate, sun.lat, sun.lon, sun.timezone) : null;
}

/** One calendar date's hours for /today/ (Broomfield AdSense plan F3, 2026-11-12): the windows, 'closed' when a sourced row or exception
 *  says closed that day, or null when nothing is known for that weekday (never shown as closed). */
export function hoursOnDate(
  isoDate: string, weekday: number, hours: PlaceHoursRow[], exceptions: PlaceHoursException[], guard: readonly string[] = [],
): { opens: string; closes: string }[] | 'closed' | null {
  // A public holiday or the day before it without an exception row: the weekly hours say nothing about it (lib/holiday-guard.ts).
  if (isUnverifiedHoliday(isoDate, guard, (iso) => exceptions.some((e) => sameCalendarDate(e.date, iso)))) return null;
  const windows = windowsForDate(isoDate, weekday, hours, exceptions);
  if (windows.length > 0) return windows;
  const known = exceptions.some((e) => sameCalendarDate(e.date, isoDate)) || hours.some((h) => h.day_of_week === weekday
    && (!h.valid_from || compareCalendarDates(h.valid_from, isoDate) <= 0) && (!h.valid_to || compareCalendarDates(h.valid_to, isoDate) >= 0));
  return known ? 'closed' : null;
}

/** hours.length === 0 is the caller's own signal for "no structured data at
 *  all" (hours_confidence !== 'structured') -- returns `known: false`
 *  before ever touching exceptions, same "absent data is not evidence"
 *  principle lib/facility-hours.ts's own computeOpenStatus() already
 *  states. Scans up to 7 days ahead for the next real opening, same bound
 *  as the existing facility version, for the same reason (a place open
 *  exactly one day a week is still found). Exceptions ARE applied across
 *  the whole 7-day scan, not just to `now`'s own date -- confirmed live
 *  this mattered: the Broomfield Depot Museum (Saturdays only, closed for
 *  construction through two upcoming Saturdays) would otherwise have its
 *  answer-first paragraph claim "opens Saturday" while the page's own
 *  "Upcoming exceptions" section, directly below, said that exact
 *  Saturday is closed -- a real, visible contradiction on the same page,
 *  not a hypothetical one. If every window within the 7-day scan is
 *  excepted away, the result is honestly "not open this week" rather
 *  than a wrong date -- the exceptions list itself still tells the
 *  reader when it actually reopens. */
export function computePlaceOpenStatus(
  hours: PlaceHoursRow[], exceptions: PlaceHoursException[], now: Date, timezone: string, gb = false,
  coords: { lat: number; lon: number } | null = null, guard: readonly string[] = [],
): PlaceOpenStatus {
  const sun: SunContext | null = coords ? { ...coords, timezone } : null;
  if (hours.length === 0) return { known: false };

  // Holiday safeguard (owner 13 Dec 2026, lib/holiday-guard.ts): on a public holiday and the day before it, only an exception row
  // speaks for the day. Without one there is no badge, and the weekly hours never carry into such a day.
  const unverified = (iso: string) => isUnverifiedHoliday(iso, guard, (d) => exceptions.some((e) => sameCalendarDate(e.date, d)));
  const { weekday, isoDate, minutesOfDay } = localParts(now, timezone);
  if (unverified(isoDate)) return { known: false };
  const todayWindows = windowsForDate(isoDate, weekday, hours, exceptions, sun);

  // Yesterday's window that runs past midnight is still open in the small hours.
  const yesterday = localParts(new Date(now.getTime() - 86_400_000), timezone);
  for (const w of windowsForDate(yesterday.isoDate, yesterday.weekday, hours, exceptions, sun)) {
    if (endsNextDay(w) && minutesOfDay < toMinutes(w.closes)) {
      if (unverified(yesterday.isoDate)) return { known: false };
      return { known: true, isOpen: true, closesAt: formatClock(w.closes, gb) };
    }
  }
  for (const w of todayWindows) {
    if (minutesOfDay >= toMinutes(w.opens) && (endsNextDay(w) || minutesOfDay < toMinutes(w.closes))) {
      return { known: true, isOpen: true, closesAt: formatClock(w.closes, gb) };
    }
  }

  for (let offset = 0; offset < 7; offset++) {
    const future = new Date(now.getTime() + offset * 86_400_000);
    const futureParts = localParts(future, timezone);
    const windows = offset === 0 ? todayWindows : windowsForDate(futureParts.isoDate, futureParts.weekday, hours, exceptions, sun);
    // An unverified holiday ahead: closed now, but no next opening is claimed (it could be that very day, or not). A day the place never
    // opens says nothing either way, so the search goes on past it (owner 30 Dec 2026: Larson Nature Center, open Sat and Sun only).
    if (offset > 0 && windows.length > 0 && unverified(futureParts.isoDate)) return { known: true, isOpen: false, opensAt: null, opensLabel: null };
    for (const w of windows) {
      if (offset === 0 && toMinutes(w.opens) <= minutesOfDay) continue; // today's window already passed
      const label = offset === 0 ? 'today'
        : offset === 1 ? 'tomorrow'
        : new Intl.DateTimeFormat('en-US', { weekday: 'long', timeZone: timezone }).format(future); // the TOWN's weekday, not the reader's or the build machine's
      return { known: true, isOpen: false, opensAt: formatClock(w.opens, gb), opensLabel: label };
    }
  }

  return { known: true, isOpen: false, opensAt: null, opensLabel: null };
}

const SCHEMA_DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

/** Handoff Section 5.2: `openingHoursSpecification` from real `place_hours`
 *  rows -- the caller (place/[slug].astro) only calls this when
 *  hours_confidence === 'structured' AND the data is inside its staleness
 *  threshold, per the handoff's own explicit rule ("emitting stale hours
 *  as schema is worse than emitting none"); this function itself doesn't
 *  re-check either condition, it just converts whatever rows it's given.
 *  One spec entry per row (not collapsed by shared hours across days) --
 *  schema.org allows an array for dayOfWeek, but place_hours already
 *  stores one row per day, so collapsing would be a lossy round-trip for
 *  no real benefit here.
 *
 *  `exceptions` (owner 23 Dec 2026): each dated exception as an entry of its own with validFrom = validThrough = that date, a closed day
 *  as 00:00-00:00. Google documents holidays this way in openingHoursSpecification; its page does not mention specialOpeningHoursSpecification. */
export function buildPlaceOpeningHoursSpecification(hours: PlaceHoursRow[], exceptions: PlaceHoursException[] = []): Record<string, unknown>[] {
  // A confirmed-closed row (opens===closes===null, see PlaceHoursRow's own
  // doc comment) has nothing to emit -- schema.org's openingHoursSpecification
  // has no "closed" value; the day's absence from this array IS the closed
  // signal, same as a weekday with no row at all.
  const regular = hours
    .filter((h) => h.opens !== null && h.closes !== null && h.opens !== 'sunrise')
    .map((h) => ({
      '@type': 'OpeningHoursSpecification',
      dayOfWeek: `https://schema.org/${SCHEMA_DAY_NAMES[h.day_of_week]}`,
      opens: (h.opens as string).slice(0, 5),
      closes: (h.closes as string).slice(0, 5),
      ...(h.valid_from ? { validFrom: h.valid_from } : {}),
      ...(h.valid_to ? { validThrough: h.valid_to } : {}),
    }));
  const dated = exceptions.map((e) => {
    const day = calendarDateIso(e.date);
    const open = e.opens !== null && e.closes !== null;
    return {
      '@type': 'OpeningHoursSpecification',
      opens: open ? e.opens!.slice(0, 5) : '00:00',
      closes: open ? e.closes!.slice(0, 5) : '00:00',
      validFrom: day, validThrough: day,
    };
  });
  return [...regular, ...dated];
}

/** Handoff Section 4: staleness. `verifiedDate` is places.verified_date, a DATE (not TIMESTAMPTZ -- see
 *  NEEDS-HUMAN-REVIEW.md #68 for why that's the real, existing field this
 *  reads, not a separately-added last_verified_at). Compares in UTC calendar
 *  days, not town-local time -- a staleness THRESHOLD measured in whole
 *  days doesn't need town-timezone precision the open/closed check above
 *  does; a day's difference either way at a 45- or 180-day threshold
 *  changes nothing real. */
export function isPastStalenessThreshold(verifiedDate: string | Date | null, thresholdDays: number, now: Date): boolean {
  // The Neon driver hands a DATE over as a Date at local midnight, not a "YYYY-MM-DD" string; `${date}T00:00:00Z` of that was
  // an Invalid Date, so nothing was ever stale (found 2026-11-12 on Broomfield's /today/). calendarDateParts reads either.
  const parts = calendarDateParts(verifiedDate);
  if (!parts) return true; // never verified is at least as stale as "too old"
  const ageDays = (now.getTime() - Date.UTC(parts.y, parts.m, parts.d)) / 86_400_000;
  return ageDays > thresholdDays;
}
