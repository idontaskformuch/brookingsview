/** Browser side of a big city's front page (components/evening/CityFront.astro): rows that are over go, and a block whose last day has passed
 *  in the TOWN's zone goes with its heading (data-until="YYYY-MM-DD"): the page can be hours old, and "Tonight" is wrong after midnight. */
import { applyEventPop } from '../event-pop-client';
import { daysFromToday } from './time-status';

export function isPastUntil(until: string, now: Date, tz: string): boolean {
  const n = daysFromToday(until, now, tz);
  return n !== null && n < 0;
}

/** Sweeps the page now and every minute, on the town's clock. */
export function startCityFrontSweep(): void {
  const tick = () => sweepCityFront(document, new Date(), document.documentElement.dataset.timezone || 'America/Chicago');
  tick();
  setInterval(tick, 60_000);
}

export function sweepCityFront(doc: Document, now: Date, tz: string): void {
  applyEventPop(doc, now, tz);
  // After the row sweep, which shows a group again that still has rows.
  doc.querySelectorAll<HTMLElement>('[data-until]').forEach((el) => { if (isPastUntil(el.dataset.until!, now, tz)) el.hidden = true; });
}
