/** /facilities/ week matrix (designrunda c, owner 2026-12-02): places down, the seven weekdays across, Monday first. Pure and DB-free;
 *  the page passes each place's effective hours (lib/hours-spec.ts effectiveHours, the same rows the open/closed status reads).
 *  - A cell is one line per window ("9:30am–8pm", split hours on two lines), "Closed" for a sourced closed day, or unknown ("–") when
 *    nothing is known for that weekday (never shown as closed). Each line stays within the matrix pattern's MAX_CELL (standards.md).
 *  - Repetition is said once (designprincip 4): MERGE_MIN or more places in a group with the very same week (same cells, same note,
 *    same rows the status reads) are one row, "18 places", and the places themselves are listed under the matrix.
 *  - A place without structured hours is not in the matrix: it is listed under it with the source's own text, or the link to its
 *    own page (hours-link-only), exactly as the place page says it.
 *  Today's column, open/closed and the group digest are worked out in the browser (lib/client/facilities-week.ts). */
import type { PlaceHoursRow } from './db';
import { clockWord } from './facility-lede';
import { isRoundTheClock } from './facility-hours';

/** Weekday numbers (0 = Sunday, place_hours.day_of_week) in column order: Monday first, like the weekly hours line. */
export const WEEK_ORDER = [1, 2, 3, 4, 5, 6, 0] as const;
export const WEEKDAY_ABBR = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;
/** This many places with the same week become one row. Two stay apart: one row saved is not worth hiding a name. */
export const MERGE_MIN = 3;

export type WeekCell =
  | { kind: 'hours'; lines: string[] }
  | { kind: 'closed' }
  | { kind: 'unknown' };

export interface MatrixPlace {
  slug: string;
  name: string;
  /** The week in force (EffectiveHours.rows). */
  rows: PlaceHoursRow[];
  /** What the open/closed status reads (EffectiveHours.pillRows), as JSON for the browser. */
  statusJson: string;
  /** Said under the name: the season ("Apr 1–Dec 31"), "Next 7 days" for dated rows, or the town's park rule. */
  note: string | null;
}

export interface WeekRow {
  /** The place's page, or null for a merged row. */
  href: string | null;
  label: string;
  note: string | null;
  /** In WEEK_ORDER. */
  cells: WeekCell[];
  statusJson: string;
  /** Places this row stands for (1, or the merged count): the digest counts places, not rows. */
  count: number;
  /** For a merged row: the slugs it stands for (listed under the matrix). */
  members: string[];
}

function windowText(opens: string, closes: string): string {
  if (isRoundTheClock(opens, closes)) return '24 hours';
  const o = clockWord(opens === 'sunrise' ? opens : opens.slice(0, 5));
  const text = `${o}–${clockWord(closes.slice(0, 5))}`;
  // The first word of a cell is capitalised ("Sunrise–11pm"); clock words start with a digit and are unchanged.
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** One cell per weekday in WEEK_ORDER from a week's rows (no valid_from: effectiveHours has already picked the week). */
export function weekCells(rows: PlaceHoursRow[]): WeekCell[] {
  return WEEK_ORDER.map((day) => {
    const today = rows.filter((r) => r.day_of_week === day);
    if (today.length === 0) return { kind: 'unknown' };
    const open = today
      .filter((r): r is PlaceHoursRow & { opens: string; closes: string } => r.opens !== null && r.closes !== null)
      .sort((a, b) => (a.opens === 'sunrise' ? -1 : b.opens === 'sunrise' ? 1 : a.opens.localeCompare(b.opens)));
    if (open.length === 0) return { kind: 'closed' };
    return { kind: 'hours', lines: open.map((r) => windowText(r.opens, r.closes)) };
  });
}

/** The matrix rows for one group, in the group's own order; a merged row sits where its first place was. */
export function weekMatrixRows(places: MatrixPlace[], mergeMin = MERGE_MIN): WeekRow[] {
  const keyed = places.map((p) => {
    const cells = weekCells(p.rows);
    return { p, cells, key: JSON.stringify([cells, p.note, p.statusJson]) };
  });
  const size = new Map<string, number>();
  for (const k of keyed) size.set(k.key, (size.get(k.key) ?? 0) + 1);
  const out: WeekRow[] = [];
  const mergedAt = new Map<string, WeekRow>();
  for (const { p, cells, key } of keyed) {
    const n = size.get(key)!;
    if (n < mergeMin) {
      out.push({ href: `/facilities/${p.slug}/`, label: p.name, note: p.note, cells, statusJson: p.statusJson, count: 1, members: [] });
      continue;
    }
    const row = mergedAt.get(key);
    if (row) { row.members.push(p.slug); continue; }
    const merged: WeekRow = { href: null, label: `${n} places`, note: p.note, cells, statusJson: p.statusJson, count: n, members: [p.slug] };
    mergedAt.set(key, merged);
    out.push(merged);
  }
  return out;
}

/** The rows the status reads, as JSON with only the hours fields: rows from the database also carry place_id, which made every
 *  place's week look different and kept six identical Glasgow museums apart (2026-12-02). */
export function statusRowsJson(rows: PlaceHoursRow[]): string {
  return JSON.stringify(rows.map(({ day_of_week, opens, closes, valid_from, valid_to }) => ({ day_of_week, opens, closes, valid_from, valid_to })));
}

/** Slugs that stand in a merged row (listed under the matrix, without an hours line of their own). */
export function mergedSlugs(rows: WeekRow[]): Set<string> {
  return new Set(rows.flatMap((r) => r.members));
}
