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
import { shortDate } from './answer-facility';
import { weeklyHoursLine } from './facilities-hub';
import { isRoundTheClock } from './facility-hours';
import { DAY_MS } from './units';
import { FACILITIES_MERGE_MIN as MERGE_MIN, FACILITIES_MEMBER_NAMES_SHOWN as MEMBER_NAMES_SHOWN } from './constants';
export { MERGE_MIN, MEMBER_NAMES_SHOWN };

/** Weekday numbers (0 = Sunday, place_hours.day_of_week) in column order: Monday first, like the weekly hours line. */
export const WEEK_ORDER = [1, 2, 3, 4, 5, 6, 0] as const;
export const WEEKDAY_ABBR = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;

export type WeekCell =
  | { kind: 'hours'; lines: string[] }
  | { kind: 'closed' }
  | { kind: 'unknown' };

/** One dated exception as the browser reads it: opens null = closed that day. */
export interface DayException { date: string; opens: string | null; closes: string | null }

export interface MatrixPlace {
  slug: string;
  name: string;
  /** The week in force (EffectiveHours.rows). */
  rows: PlaceHoursRow[];
  /** What the open/closed status reads (EffectiveHours.pillRows), as JSON for the browser. */
  statusJson: string;
  /** The place's dated exceptions for the days the status can speak of (exceptionsJson); places with different ones never share a row. */
  exceptionsJson?: string;
  /** Said under the name: the season ("Apr 1–Dec 31"), "Next 7 days" for dated rows, or the town's park rule. */
  note: string | null;
}

export interface WeekRow {
  /** The place's page, or null for a merged row. */
  href: string | null;
  /** The place's name, or for a merged row a few of its places' names: "Arrowhead, Camelot, Central +16" (memberLabel). */
  label: string;
  note: string | null;
  /** In WEEK_ORDER, compact clock (cellClock). */
  cells: WeekCell[];
  /** The same window every day, in the full clock: "Sunrise–11pm" (shown as "Daily · Sunrise–11pm", one cell over the week). */
  daily: string | null;
  /** The week as one line ("Mon–Thu 10am–5pm, Fri 11am–5pm, …"), for a group that is shown as lines instead of a matrix. */
  line: string;
  /** Weekdays (0 = Sunday) the source says the place is closed: the browser's "closed today" in the digest. */
  closedDays: number[];
  statusJson: string;
  exceptionsJson: string;
  /** Places this row stands for (1, or the merged count): the digest counts places, not rows. */
  count: number;
  /** For a merged row: the slugs it stands for (listed under the matrix). */
  members: string[];
}

/** The matrix cells' clock (owner 3 Dec: the whole week in 375 px), one format everywhere in the cells: "9:30a", "8p", "12a" for
 *  midnight, "12p" for noon, "Sunrise". The key under the matrix says a = am, p = pm. */
export function cellClock(hhmm: string): string {
  if (hhmm === 'sunrise') return 'Sunrise';
  const [h, m] = hhmm.split(':').map(Number);
  const h24 = h % 24;
  return `${h24 % 12 || 12}${m ? `:${String(m).padStart(2, '0')}` : ''}${h24 < 12 ? 'a' : 'p'}`;
}

function windowText(opens: string, closes: string, compact: boolean): string {
  if (isRoundTheClock(opens, closes)) return compact ? '24h' : '24 hours';
  const clock = compact ? cellClock : clockWord;
  const text = `${clock(opens === 'sunrise' ? opens : opens.slice(0, 5))}–${clock(closes.slice(0, 5))}`;
  // The first word is capitalised ("Sunrise–11pm", "Noon–5pm"); clock words that start with a digit are unchanged.
  return text.charAt(0).toUpperCase() + text.slice(1);
}

function dayWindows(rows: PlaceHoursRow[], day: number) {
  return rows
    .filter((r): r is PlaceHoursRow & { opens: string; closes: string } => r.day_of_week === day && r.opens !== null && r.closes !== null)
    .sort((a, b) => (a.opens === 'sunrise' ? -1 : b.opens === 'sunrise' ? 1 : a.opens.localeCompare(b.opens)));
}

/** One cell per weekday in WEEK_ORDER from a week's rows (no valid_from: effectiveHours has already picked the week). */
export function weekCells(rows: PlaceHoursRow[]): WeekCell[] {
  return WEEK_ORDER.map((day) => {
    if (!rows.some((r) => r.day_of_week === day)) return { kind: 'unknown' };
    const open = dayWindows(rows, day);
    if (open.length === 0) return { kind: 'closed' };
    return { kind: 'hours', lines: open.map((r) => windowText(r.opens, r.closes, true)) };
  });
}

/** "Sunrise–11pm" when every day of the week has the same one window, else null. */
export function dailyWindow(rows: PlaceHoursRow[]): string | null {
  const texts = WEEK_ORDER.map((day) => {
    const w = dayWindows(rows, day);
    return w.length === 1 ? windowText(w[0].opens, w[0].closes, false) : null;
  });
  return texts[0] !== null && texts.every((t) => t === texts[0]) ? texts[0] : null;
}


const JOINING_WORDS = new Set(['and', '&', 'of', 'the', 'at', '-']);

/** A few of a merged row's names. When every shown name ends in the same word ("Park"), and at least half of all of them do, that
 *  word is left off, as the group heading already says it: "Arrowhead, Camelot, Central +16". Never when a name would then be empty
 *  or end in a joining word ("Kelvingrove Art Gallery and"): then every name stays whole. */
export function memberLabel(names: string[], shown = MEMBER_NAMES_SHOWN): string {
  const words = (n: string) => n.trim().split(/\s+/);
  const head = names.slice(0, shown);
  const tail = words(head[0] ?? '').pop() ?? '';
  const endsInTail = (n: string) => { const w = words(n); return w.length > 1 && w[w.length - 1] === tail; };
  const strip = head.length > 1 && head.every(endsInTail) && names.filter(endsInTail).length * 2 >= names.length
    && head.every((n) => !JOINING_WORDS.has(words(n).slice(-2, -1)[0]?.toLowerCase() ?? ''));
  const text = head.map((n) => (strip ? words(n).slice(0, -1).join(' ') : n.trim())).join(', ');
  return names.length > shown ? `${text} +${names.length - shown}` : text;
}

/** The matrix rows for one group, in the group's own order; a merged row sits where its first place was. */
export function weekMatrixRows(places: MatrixPlace[], mergeMin = MERGE_MIN): WeekRow[] {
  const keyed = places.map((p) => {
    const cells = weekCells(p.rows);
    // Grouped by the times shown, whatever their source (owner 3 Dec (2)): Dakota Nature Park's own 6am–11pm joins the five parks
    // under the town's park rule. The source is still said on each place's own page.
    return { p, cells, key: JSON.stringify(cells) + (p.exceptionsJson ?? '[]') };
  });
  const size = new Map<string, number>();
  for (const k of keyed) size.set(k.key, (size.get(k.key) ?? 0) + 1);
  const out: WeekRow[] = [];
  const mergedAt = new Map<string, { row: WeekRow; names: string[] }>();
  const base = (p: MatrixPlace, cells: WeekCell[]) => ({
    note: p.note, cells, daily: dailyWindow(p.rows), line: weeklyHoursLine(p.rows) ?? '',
    closedDays: WEEK_ORDER.filter((_, i) => cells[i].kind === 'closed') as number[], statusJson: p.statusJson, exceptionsJson: p.exceptionsJson ?? '[]',
  });
  for (const { p, cells, key } of keyed) {
    const n = size.get(key)!;
    if (n < mergeMin) {
      out.push({ href: `/facilities/${p.slug}/`, label: p.name, ...base(p, cells), count: 1, members: [] });
      continue;
    }
    const m = mergedAt.get(key);
    if (m) {
      m.row.members.push(p.slug); m.names.push(p.name); m.row.label = memberLabel(m.names);
      // A note ("City park hours", a season) only when every place in the row has it.
      if (m.row.note !== p.note) m.row.note = null;
      continue;
    }
    const row: WeekRow = { href: null, label: p.name, ...base(p, cells), count: n, members: [p.slug] };
    mergedAt.set(key, { row, names: [p.name] });
    out.push(row);
  }
  return out;
}

/** A matrix only when it compares something (owner 3 Dec): two or more rows, not all of them the same window every day. Otherwise
 *  the group is the digest and one line per row ("Arrowhead, Camelot, Central +16 · Daily · Sunrise–11pm"). */
export function showAsMatrix(rows: WeekRow[]): boolean {
  return rows.length >= 2 && !rows.every((r) => r.daily !== null);
}

/** The rows the status reads, as JSON with only the hours fields: rows from the database also carry place_id, which made every
 *  place's week look different and kept six identical Glasgow museums apart (2026-12-02). */
export function statusRowsJson(rows: PlaceHoursRow[]): string {
  return JSON.stringify(rows.map(({ day_of_week, opens, closes, valid_from, valid_to }) => ({ day_of_week, opens, closes, valid_from, valid_to })));
}

/** Days ahead of the build the browser may need an exception for: the status looks 7 days ahead, and a page can be a day old. */
const EXCEPTION_DAYS = 9;

/** A place's exceptions from the day before the build (a window past midnight) through EXCEPTION_DAYS, as JSON for the browser. */
export function exceptionsJson(list: readonly DayException[], buildDay: string): string {
  const at = Date.parse(`${buildDay}T00:00:00Z`);
  return JSON.stringify(list
    .filter((e) => { const d = (Date.parse(`${e.date}T00:00:00Z`) - at) / DAY_MS; return d >= -1 && d <= EXCEPTION_DAYS; })
    .map(({ date, opens, closes }) => ({ date, opens, closes })));
}

/** Slugs that stand in a merged row (listed under the matrix, without an hours line of their own). */
export function mergedSlugs(rows: WeekRow[]): Set<string> {
  return new Set(rows.flatMap((r) => r.members));
}

/** A row's dated exceptions from `today` on, in words: "Thu Dec 31 9am–5pm", "Fri Jan 1 closed". The week beside them is the usual one, so without
 *  this line the page said 8pm for a library that closes at 5 (owner 30 Dec 2026). The browser takes a day away once it has passed. */
export function exceptionDays(json: string, today: string, country: 'us' | 'gb'): { date: string; text: string }[] {
  const list = (JSON.parse(json) as DayException[]).filter((e) => e.date >= today).sort((a, b) => a.date.localeCompare(b.date) || (a.opens ?? '').localeCompare(b.opens ?? ''));
  return [...new Set(list.map((e) => e.date))].map((date) => {
    const windows = list.filter((e) => e.date === date && e.opens && e.closes).map((e) => windowText(e.opens!, e.closes!, false));
    return { date, text: `${shortDate(date, country)} ${windows.length > 0 ? windows.join(', ') : 'closed'}` };
  });
}
