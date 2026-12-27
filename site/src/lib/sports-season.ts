/** Two small helpers for game rows: the calendar date in either shape the driver gives, and how old a result may be. */
import { SPORTS_OFF_SEASON_DAYS as OFF_SEASON_DAYS } from './constants';
export { OFF_SEASON_DAYS };

/** YYYY-MM-DD for either shape of game_date. */
export function ymd(value: string | Date): string {
  if (typeof value === 'string') return value.slice(0, 10);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${value.getFullYear()}-${pad(value.getMonth() + 1)}-${pad(value.getDate())}`;
}
