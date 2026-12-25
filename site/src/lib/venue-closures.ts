/** Is a program's building open when the program is listed? (owner 25 Dec 2026)
 *
 *  Glasgow Life lists "every Monday" without leaving out the holidays, while its own festive hours page has the libraries closed on
 *  25-28 Dec and 1-4 Jan and shut from 1:30pm on 31 Dec. One rule for every surface: db.ts hides a story dated then from every list
 *  query, and the program's own page says when the building is closed. The dates are in config/venue-closures/<town>.json, which
 *  ai_pipeline/venue_closures.py also reads when it picks a series' next date (the same rule). */
import glasgow from '../config/venue-closures/glasgow.json';
import { listWords } from './holiday-page';
import { DAY_MS } from './units';
import type { PlaceHoursException } from './db';

type Hours = [string, string] | null;
type Venues = Record<string, Record<string, Hours>>;
const TOWNS: Record<string, Venues> = { glasgow: glasgow.venues as unknown as Venues };

export const hasVenueClosures = (townId: string): boolean => townId in TOWNS;

function venueDays(townId: string, venue: string | null | undefined): Record<string, Hours> | null {
  const key = (venue ?? '').trim().toLowerCase();
  const hit = Object.entries(TOWNS[townId] ?? {}).find(([name]) => name.toLowerCase() === key);
  return hit ? hit[1] : null;
}

function local(instant: string | Date, tz: string): { iso: string; clock: string } {
  const p = new Intl.DateTimeFormat('en-CA', {
    timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).formatToParts(new Date(instant));
  const get = (t: string) => p.find((x) => x.type === t)!.value;
  return { iso: `${get('year')}-${get('month')}-${get('day')}`, clock: `${get('hour')}:${get('minute')}` };
}

/** A place's exception rows plus the operator's holiday hours for the dates no row covers. Only for hours by the day (/today/). */
export function withVenueDays(townId: string, venue: string, rows: PlaceHoursException[]): PlaceHoursException[] {
  const covered = new Set(rows.map((r) => String(r.date).slice(0, 10)));
  const added = Object.entries(venueDays(townId, venue.replace(/^the\s+/i, '')) ?? venueDays(townId, venue) ?? {})
    .filter(([iso]) => !covered.has(iso))
    .map(([iso, h]): PlaceHoursException => ({ date: iso, opens: h?.[0] ?? null, closes: h?.[1] ?? null, reason: null, source_url: null, last_verified_at: null }));
  return [...rows, ...added];
}

/** True when the venue is closed that day, or the start is outside the hours it keeps that day. A date-only row (local midnight) is
 *  judged by the day alone. An unknown venue or a day not in the file is never called closed. */
export function venueClosedAt(townId: string, venue: string | null | undefined, startsAt: string | Date | null, tz: string): boolean {
  const days = venueDays(townId, venue);
  if (!days || !startsAt) return false;
  const { iso, clock } = local(startsAt, tz);
  if (!(iso in days)) return false;
  const hours = days[iso];
  if (!hours) return true;
  return clock !== '00:00' && !(hours[0] <= clock && clock < hours[1]);
}

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

/** "Closed 25 to 28 December and 1 to 4 January." from `todayIso` on; null when the venue has no closed day left. */
export function venueClosedLine(townId: string, venue: string | null | undefined, todayIso: string): string | null {
  const days = Object.entries(venueDays(townId, venue) ?? {}).filter(([iso, h]) => h === null && iso >= todayIso).map(([iso]) => iso).sort();
  const runs: string[][] = [];
  for (const iso of days) {
    const last = runs.at(-1);
    const joins = last && Date.parse(iso) - Date.parse(last.at(-1)!) === DAY_MS;
    if (joins) last.push(iso); else runs.push([iso]);
  }
  if (runs.length === 0) return null;
  const month = (iso: string) => MONTHS[Number(iso.slice(5, 7)) - 1];
  const day = (iso: string) => Number(iso.slice(8));
  const words = runs.map((r) => {
    const [a, b] = [r[0], r.at(-1)!];
    if (a === b) return `${day(a)} ${month(a)}`;
    return month(a) === month(b) ? `${day(a)} to ${day(b)} ${month(b)}` : `${day(a)} ${month(a)} to ${day(b)} ${month(b)}`;
  });
  return `Closed ${listWords(words)}.`;
}
