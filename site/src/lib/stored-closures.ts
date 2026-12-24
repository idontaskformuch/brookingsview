/** Days a whole system of places is closed, from the stored closure days (place_hours_exceptions), for /new-year/ and /holidays/
 *  (Chicago gap, owner 23 Dec 2026). Today that is the Chicago Public Library: its "Library Closures" records in the City Data Portal say
 *  "All CPL Locations Closed Friday, January 1", one record per day. Pure; the read is db.ts getSystemClosureRows().
 *
 *  Resident question: is my library open over New Year?
 *
 *  Only a record that itself says ALL locations are closed counts: a day some branches close is on those branches' pages, never "the
 *  library is closed" here. A day without a record is not said to be open. */
import type { MatrixView } from './holiday-festive';
import type { ChangeLink } from './public-holidays';
import { PORTAL_SOURCES } from './data-portal';

export interface ClosureRow { date: string; reason: string | null; branches: number; checked: string }
export interface SystemClosures { name: string; short: string; href: string; days: string[]; checked: string; source: { name: string; href: string } }

const ALL_CLOSED = /^\s*all\b.*\blocations?\s+closed\b/i;

export function systemClosures(rows: ClosureRow[]): SystemClosures | null {
  const all = rows.filter((r) => ALL_CLOSED.test(r.reason ?? ''));
  const lib = PORTAL_SOURCES.find((s) => s.kind === 'cpl_portal_events');
  if (all.length === 0 || !lib) return null;
  return {
    name: `${lib.name}, all locations`, short: `all ${lib.name} locations`, href: '/facilities/',
    days: [...new Set(all.map((r) => r.date))].sort(),
    checked: all.map((r) => r.checked).sort().pop()!,
    source: { name: `${lib.name} (via the City of Chicago Data Portal)`, href: lib.datasetUrl },
  };
}

const WD = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** The closure table of /new-year/: the days with a record, and the `check` days (Dec 24 and 31, owner 24 Dec 2026), whose hours the record
 *  does not hold: those say "Check", so no cell claims "Normal". Null without a record in the window. */
export function closureMatrix(c: SystemClosures | null, window: { from: string; to: string }, check: string[] = []): MatrixView | null {
  const closed = (c?.days ?? []).filter((d) => d >= window.from && d <= window.to);
  if (!c || closed.length === 0) return null;
  const days = [...new Set([...closed, ...check])].sort();
  return {
    days: days.map((iso) => {
      const d = new Date(`${iso}T00:00:00Z`);
      return { iso, weekday: WD[d.getUTCDay()], label: `${MON[d.getUTCMonth()]} ${d.getUTCDate()}`, name: null };
    }),
    rows: [{ name: c.name, href: c.href, cells: days.map((d) => (closed.includes(d) ? { kind: 'closed' as const, text: 'Closed' } : { kind: 'unconfirmed' as const, text: 'Check' })) }],
    notes: [], checked: c.checked,
    ...(check.length > 0 ? { key: 'Check = the closure list has no entry for this day. See the branch’s own page for its hours.' } : {}),
  };
}

/** /holidays/: what the stored closure says about one day, as a "What changes" line, or null. */
export function closureChange(c: SystemClosures | null, iso: string): ChangeLink | null {
  return c?.days.includes(iso) ? { line: `Closed: ${c.short}.`, label: 'Library branches and hours', href: c.href } : null;
}
