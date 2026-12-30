/** /facilities/ week matrix, the browser half (designrunda c, owner 2026-12-02; standards.md "Tidsberoende ord räknas i webbläsaren").
 *  The build writes the week (components/facilities/WeekMatrix.astro, lib/facilities-week.ts); here, with the town's zone and a fresh
 *  `now` on every load and every minute: today's column is marked, each row says "Open now" / "Opens 1pm" / "Closed", and each group's
 *  digest line counts what is open now and names what is closed all day today. Without JavaScript none of this shows (the elements stay
 *  `hidden`); the week itself is plain HTML. */
import { computePlaceOpenStatus } from '../place-hours';
import type { PlaceHoursException, PlaceHoursRow } from '../db';
import type { DayException } from '../facilities-week';
import { FACILITIES_DIGEST_MAX_CLOSED as DIGEST_MAX_CLOSED } from '../constants';
export { DIGEST_MAX_CLOSED };

/** The town's weekday now, 0 = Sunday (place_hours.day_of_week). */
export function townWeekday(now: Date, tz: string): number {
  const wd = new Intl.DateTimeFormat('en-US', { timeZone: tz, weekday: 'short' }).format(now).toLowerCase();
  return ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'].indexOf(wd.slice(0, 3));
}

const asExceptions = (list: readonly DayException[]): PlaceHoursException[] =>
  list.map((e) => ({ ...e, reason: null, source_url: null, last_verified_at: null }));

/** Closed all day today: a dated exception decides; without one the weekly hours do, except on a guarded day, where nothing is said. */
export function closedToday(todayIso: string, weekday: string, closedDays: string, guarded: boolean, exceptions: readonly DayException[]): boolean {
  const own = exceptions.filter((e) => e.date === todayIso);
  if (own.length > 0) return own.every((e) => e.opens === null);
  return !guarded && closedDays.split(',').includes(weekday);
}

export type RowState = { state: 'open' | 'opens' | 'closed'; text: string } | null;

/** The status said under a place's name; null when the rows do not tell (nothing is shown). Closed says the next opening (owner
 *  3 Dec): "Closed · opens 1pm" later today, "Closed · opens Thu 9:30am" on another day, plain "Closed" when nothing opens within
 *  the week. The time is always "9:30am" / "12pm" (one clock in every town). */
export function rowState(rows: PlaceHoursRow[], now: Date, tz: string, coords: { lat: number; lon: number } | null, guard: readonly string[] = [], exceptions: readonly DayException[] = []): RowState {
  const s = computePlaceOpenStatus(rows, asExceptions(exceptions), now, tz, true, coords, guard);
  if (!s.known) return null;
  if (s.isOpen) return { state: 'open', text: 'Open now' };
  if (!s.opensAt) return { state: 'closed', text: 'Closed' };
  if (s.opensLabel === 'today') return { state: 'opens', text: `Closed · opens ${s.opensAt}` };
  const day = s.opensLabel === 'tomorrow'
    ? new Intl.DateTimeFormat('en-US', { weekday: 'short', timeZone: tz }).format(new Date(now.getTime() + 86_400_000))
    : s.opensLabel.slice(0, 3);
  return { state: 'closed', text: `Closed · opens ${day} ${s.opensAt}` };
}

export interface DigestRow { label: string; count: number; open: boolean | null; closedToday: boolean }

/** "4 open now · Gorbals Library closed today", "6 open now · Closed today: A, B, C · +2 more". Counts places (a merged row counts
 *  every place in it). '' when fewer than two places have a known status: a group of one says it on its own row. */
export function digestText(rows: DigestRow[]): string {
  const known = rows.filter((r) => r.open !== null);
  const places = known.reduce((n, r) => n + r.count, 0);
  if (places < 2) return '';
  const open = known.filter((r) => r.open).reduce((n, r) => n + r.count, 0);
  const parts = [open > 0 ? `${open} open now` : 'None open now'];
  const closed = rows.filter((r) => r.closedToday).map((r) => r.label);
  if (closed.length === 1) parts.push(`${closed[0]} closed today`);
  else if (closed.length > 1) {
    parts.push(`Closed today: ${closed.slice(0, DIGEST_MAX_CLOSED).join(', ')}`);
    if (closed.length > DIGEST_MAX_CLOSED) parts.push(`+${closed.length - DIGEST_MAX_CLOSED} more`);
  }
  return parts.join(' · ');
}

/** Fills every [data-fwm] matrix on the page and its group's [data-fwm-digest]. */
export function applyFacilitiesWeek(doc: Document, now: Date): void {
  doc.querySelectorAll<HTMLElement>('[data-fwm]').forEach((root) => {
    const tz = root.dataset.tz;
    if (!tz) return;
    let coords: { lat: number; lon: number } | null = null;
    try { coords = root.dataset.sun ? JSON.parse(root.dataset.sun) : null; } catch { coords = null; }
    const wd = String(townWeekday(now, tz));
    let guard: string[] = [];
    try { guard = root.dataset.guard ? JSON.parse(root.dataset.guard) : []; } catch { guard = []; }
    // A public holiday or the day before it (lib/holiday-guard.ts): no row status and no "closed today" from the weekly hours.
    // A dated exception (place_hours_exceptions) still speaks for its day, as on the place's own page (owner 24 Dec 2026).
    const todayIso = new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
    const guarded = guard.includes(todayIso);
    root.querySelectorAll<HTMLElement>('[data-dow]').forEach((el) => el.classList.toggle('is-today', el.dataset.dow === wd));
    root.querySelectorAll<HTMLElement>('[data-fwm-date]').forEach((el) => { el.hidden = (el.dataset.fwmDate ?? '') < todayIso; });
    root.querySelectorAll<HTMLElement>('[data-fwm-today]').forEach((el) => { el.hidden = el.closest<HTMLElement>('[data-dow]')?.dataset.dow !== wd; });

    const digest: DigestRow[] = [];
    root.querySelectorAll<HTMLElement>('[data-fwm-row]').forEach((tr) => {
      let rows: PlaceHoursRow[] = [];
      try { rows = JSON.parse(tr.dataset.hours || '[]'); } catch { rows = []; }
      let exceptions: DayException[] = [];
      try { exceptions = JSON.parse(tr.dataset.exceptions || '[]'); } catch { exceptions = []; }
      const st = rowState(rows, now, tz, coords, guard, exceptions);
      const slot = tr.querySelector<HTMLElement>('[data-fwm-status]');
      const pill = slot?.querySelector<HTMLElement>('.ui-pill');
      if (slot && pill) {
        // ui/Pill's own tones: "Open now" ok, the rest neutral (the page's pill before the matrix did the same).
        pill.textContent = st?.text ?? '';
        pill.classList.toggle('ui-pill--ok', st?.state === 'open');
        pill.classList.toggle('ui-pill--neutral', st?.state !== 'open');
        slot.hidden = !st;
      }
      digest.push({
        label: tr.dataset.label ?? '', count: Number(tr.dataset.count) || 1,
        open: st ? st.state === 'open' : null, closedToday: closedToday(todayIso, wd, tr.dataset.closedDays ?? '', guarded, exceptions),
      });
    });

    const group = root.closest<HTMLElement>('[data-fwm-group]');
    const line = group?.querySelector<HTMLElement>('[data-fwm-digest]');
    if (line) {
      const text = digestText(digest);
      line.textContent = text;
      line.hidden = text === '';
    }

  });
}
