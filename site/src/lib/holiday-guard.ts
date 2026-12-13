/** Holiday badge safeguard (owner 13 Dec 2026, specs/broomfield-search-data.md "Owner decisions after Phase 0"): on a public holiday
 *  and the day before it, an open/closed status is never computed from the weekly hours. Only a verified exception row for that exact
 *  date (place_hours_exceptions, with its source) may speak for the day; without one no badge is shown. Paul Derda had 7 weekly rows
 *  and no exception, so its page would have said "Open now" on Dec 25 while /christmas/ and broomfield.org/1452 said closed.
 *
 *  Client-safe: only lib/units (no imports of its own). The guarded dates are worked out at build time (lib/public-holidays.ts holidayGuardDates, the same list
 *  /holidays/ shows) and handed to the browser with the hours. */

import { DAY_MS } from './units';

/** Each holiday and the day before it, sorted, without duplicates. */
export function guardDatesFrom(holidays: readonly string[]): string[] {
  const out = new Set<string>();
  for (const iso of holidays) {
    out.add(iso);
    out.add(new Date(Date.parse(`${iso}T00:00:00Z`) - DAY_MS).toISOString().slice(0, 10));
  }
  return [...out].sort();
}

/** True when `isoDate` is guarded and no exception row speaks for it: then nothing about that day may come from the weekly hours.
 *  `hasException` is the caller's own date test (place-hours compares dates through calendarDateParts). */
export function isUnverifiedHoliday(isoDate: string, guard: readonly string[] | undefined, hasException: (iso: string) => boolean): boolean {
  return !!guard && guard.includes(isoDate) && !hasException(isoDate);
}
