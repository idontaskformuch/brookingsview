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
import type { LibraryEarlyClose } from '../config/library-early-close';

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

/** The closure table of /new-year/: the days with a record, and the days every branch closes early
 *  (config/library-early-close.ts: Dec 24 and 31, owner 24 Dec 2026), so no cell claims "Normal". Null without a record in the window. */
export function closureMatrix(c: SystemClosures | null, window: { from: string; to: string }, early: LibraryEarlyClose | null = null): MatrixView | null {
  const closed = (c?.days ?? []).filter((d) => d >= window.from && d <= window.to);
  if (!c || closed.length === 0) return null;
  const days = [...new Set([...closed, ...(early?.days ?? []).filter((d) => d >= window.from && d <= window.to)])].sort();
  const closes = early ? `Closes ${early.hour > 12 ? early.hour - 12 : early.hour} ${early.hour >= 12 ? 'PM' : 'AM'}` : '';
  return {
    days: days.map((iso) => {
      const d = new Date(`${iso}T00:00:00Z`);
      return { iso, weekday: WD[d.getUTCDay()], label: `${MON[d.getUTCMonth()]} ${d.getUTCDate()}`, name: null };
    }),
    rows: [{ name: c.name, href: c.href, cells: days.map((d) => (closed.includes(d) ? { kind: 'closed' as const, text: 'Closed' } : { kind: 'hours' as const, text: closes })) }],
    notes: [], checked: c.checked,
    key: 'Days not in the table: see the branch’s own page.',
  };
}

/** /holidays/: what the stored closure says about one day, as a "What changes" line, or null. */
export function closureChange(c: SystemClosures | null, iso: string): ChangeLink | null {
  return c?.days.includes(iso) ? { line: `Closed: ${c.short}.`, label: 'Library branches and hours', href: c.href } : null;
}
