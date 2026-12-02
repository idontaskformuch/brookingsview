/** /facilities/ week matrix, the browser half (designrunda c, owner 2026-12-02; standards.md "Tidsberoende ord räknas i webbläsaren").
 *  The build writes the week (components/facilities/WeekMatrix.astro, lib/facilities-week.ts); here, with the town's zone and a fresh
 *  `now` on every load and every minute: today's column is marked, each row says "Open now" / "Opens 1pm" / "Closed", and each group's
 *  digest line counts what is open now and names what is closed all day today. Without JavaScript none of this shows (the elements stay
 *  `hidden`); the week itself is plain HTML. */
import { computePlaceOpenStatus } from '../place-hours';
import type { PlaceHoursRow } from '../db';

/** The town's weekday now, 0 = Sunday (place_hours.day_of_week). */
export function townWeekday(now: Date, tz: string): number {
  const wd = new Intl.DateTimeFormat('en-US', { timeZone: tz, weekday: 'short' }).format(now).toLowerCase();
  return ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'].indexOf(wd.slice(0, 3));
}

export type RowState = { state: 'open' | 'opens' | 'closed'; text: string } | null;

/** The short status said under a place's name; null when the rows do not tell (nothing is shown). */
export function rowState(rows: PlaceHoursRow[], now: Date, tz: string, gb: boolean, coords: { lat: number; lon: number } | null): RowState {
  const s = computePlaceOpenStatus(rows, [], now, tz, gb, coords);
  if (!s.known) return null;
  if (s.isOpen) return { state: 'open', text: 'Open now' };
  if (s.opensAt && s.opensLabel === 'today') return { state: 'opens', text: `Opens ${s.opensAt}` };
  return { state: 'closed', text: 'Closed' };
}

export interface DigestRow { label: string; count: number; open: boolean | null; closedToday: boolean }
/** Closed-all-day names in the digest before "+N more" (the digest-line pattern, standards.md). */
export const DIGEST_MAX_CLOSED = 3;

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
export function applyFacilitiesWeek(doc: Document, now: Date, scroll = false): void {
  doc.querySelectorAll<HTMLElement>('[data-fwm]').forEach((root) => {
    const tz = root.dataset.tz;
    if (!tz) return;
    const gb = root.dataset.gb === '1';
    let coords: { lat: number; lon: number } | null = null;
    try { coords = root.dataset.sun ? JSON.parse(root.dataset.sun) : null; } catch { coords = null; }
    const wd = String(townWeekday(now, tz));
    root.querySelectorAll<HTMLElement>('[data-dow]').forEach((el) => el.classList.toggle('is-today', el.dataset.dow === wd));
    root.querySelectorAll<HTMLElement>('[data-fwm-today]').forEach((el) => { el.hidden = el.closest<HTMLElement>('[data-dow]')?.dataset.dow !== wd; });

    const digest: DigestRow[] = [];
    root.querySelectorAll<HTMLElement>('[data-fwm-row]').forEach((tr) => {
      let rows: PlaceHoursRow[] = [];
      try { rows = JSON.parse(tr.dataset.hours || '[]'); } catch { rows = []; }
      const st = rowState(rows, now, tz, gb, coords);
      const slot = tr.querySelector<HTMLElement>('[data-fwm-status]');
      const pill = slot?.querySelector<HTMLElement>('.ui-pill');
      if (slot && pill) {
        // ui/Pill's own tones: "Open now" ok, the rest neutral (the page's pill before the matrix did the same).
        pill.textContent = st?.text ?? '';
        pill.classList.toggle('ui-pill--ok', st?.state === 'open');
        pill.classList.toggle('ui-pill--neutral', st?.state !== 'open');
        slot.hidden = !st;
      }
      const todayCell = tr.querySelector<HTMLElement>(`td[data-dow="${wd}"]`);
      digest.push({
        label: tr.dataset.label ?? '', count: Number(tr.dataset.count) || 1,
        open: st ? st.state === 'open' : null, closedToday: todayCell?.dataset.cell === 'closed',
      });
    });

    const group = root.closest<HTMLElement>('[data-fwm-group]');
    const line = group?.querySelector<HTMLElement>('[data-fwm-digest]');
    if (line) {
      const text = digestText(digest);
      line.textContent = text;
      line.hidden = text === '';
    }

    // On a phone the week scrolls sideways: bring today's column into view once, beside the sticky names.
    if (scroll) {
      const box = root.querySelector<HTMLElement>('[data-fwm-scroll]');
      const th = root.querySelector<HTMLElement>(`thead th[data-dow="${wd}"]`);
      const corner = root.querySelector<HTMLElement>('thead th:first-child');
      if (box && th && corner && th.offsetLeft + th.offsetWidth > box.clientWidth) box.scrollLeft = th.offsetLeft - corner.offsetWidth;
    }
  });
}
