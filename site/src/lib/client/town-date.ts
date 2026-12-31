/** Dates that follow the TOWN's day in the visitor's browser (owner 31 Dec 2026: at 4:20 AM in Chicago the header still had the evening before, the build's
 *  day, while the lists had the right one). The build prints its own day; these write today's, on load and every minute (layouts/BaseLayout.astro).
 *
 *   - data-town-date            the header's date ("Thursday, December 31, 2026"); data-town-date="day": without the year (/today/).
 *   - data-forecast='[...]'     the forecast's next periods: the line is written again without the days that have passed, and hidden when none is left.
 *
 *  Never the visitor's own zone. Without JavaScript the build's date and weekday names stay. */
import { forecastLine, type FPeriod } from '../weather-format';

/** "Thursday, December 31, 2026" (en-US) / "Thursday 31 December 2026" (en-GB): the build and the browser write the same words. */
export function townDateLabel(now: Date, tz: string, locale: string, year = true): string {
  return new Intl.DateTimeFormat(locale, { timeZone: tz, weekday: 'long', month: 'long', day: 'numeric', ...(year ? { year: 'numeric' } : {}) }).format(now);
}

/** The town's own calendar date, "2026-12-31". */
const isoIn = (now: Date, tz: string): string => new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);

/** What a page carries for the line: enough periods that the day after the build still has one. */
export const forecastData = (periods: FPeriod[]): string =>
  JSON.stringify(periods.slice(0, 6).map(({ start, temp, unit, short, is_daytime }) => ({ start, temp, unit, short, is_daytime })));

export function applyTownDates(root: Pick<Document, 'querySelectorAll'>, now: Date, tz: string, locale: string): void {
  root.querySelectorAll<HTMLElement>('[data-town-date]').forEach((el) => {
    const label = townDateLabel(now, tz, locale, el.dataset.townDate !== 'day');
    if (el.textContent !== label) el.textContent = label;
    if (el.hasAttribute('datetime')) el.setAttribute('datetime', isoIn(now, tz));
  });
  root.querySelectorAll<HTMLElement>('[data-forecast]').forEach((el) => {
    let periods: FPeriod[];
    try { periods = JSON.parse(el.dataset.forecast || '[]'); } catch { return; }
    const line = forecastLine(periods, tz, now);
    if (el.textContent !== line) el.textContent = line;
    el.hidden = !line;
  });
}
