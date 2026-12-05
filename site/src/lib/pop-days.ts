/** Flat day rows (further out, nearby, coming up) grouped by their local day, in the order given, so the same date-tile list can print them:
 *  the tile sits on the first row of each day. A pure reshaping; nothing is added or dropped. */
import type { DayGroup, DayRow } from './event-day-view';
import type { FeedItem } from './events';
import { driveLabel, distanceText, type EveningEntry } from './evening-items';
import { eveningCategory } from './pop-categories';
import { showTimeGb } from './whats-on-dates';
import type { WeekRow } from './week-groups';
import type { CityLabel } from './tonight-cards';
import { TICKET_LINK_REL } from './whats-on';

/** What the date-tile list prints for one row. A DayRow is one (its link comes from `item`); a big show is built straight into one (its link is `href`). */
export type PopRow = Pick<DayRow, 'dayKey' | 'timeLabel' | 'title' | 'venue' | 'area' | 'free' | 'kids' | 'teens' | 'cat' | 'start' | 'end' | 'recurrence'>
  & Partial<Pick<DayRow, 'seriesLabel'>>
  & { /** Where the date tile starts when that is earlier than `start` (a week row that repeats over several days; `start`/`end` stay the LAST occurrence, which is what decides when the row is over). */ tileFrom?: string; item?: FeedItem; href?: string; /** rel for an external `href` when it is not plain "noopener" (a ticket page: TICKET_LINK_REL). */ rel?: string; note?: string; /** "Denver · 15 mi" on its own line under the meta line (/tonight on towns with cityLabels; the title is the tooltip saying it is a straight-line distance). */ label?: CityLabel; tags?: string[]; /** Extra attributes on the row's <li> (the page's own hooks, e.g. data-group, data-card for /tonight's filters). */ attrs?: Record<string, string | undefined> };
export interface PopDay { dayKey: string; rows: PopRow[] }

export function groupRowsByDay(rows: DayRow[]): DayGroup[] {
  const out: DayGroup[] = [];
  for (const r of rows) {
    const last = out[out.length - 1];
    if (last && last.dayKey === r.dayKey) { last.rows.push(r); last.count++; continue; }
    out.push({ offset: r.offset, dayKey: r.dayKey, label: '', weekday: '', dateLabel: r.dateLabel, count: 1, rows: [r] });
  }
  return out;
}

/** /tonight and /this-weekend entries as rows of the time-tile list: one day, so one group; "venue · neighbourhood · distance · about N min" as on the old rows.
 *  With `labelOf` (/tonight on towns with cityLabels) the distance and drive time are left out of the meta line and the city label takes their place on its own line, as on the old cards. */
export function eveningPopDays(entries: EveningEntry[], tz: string, country: string, attrsOf?: (e: EveningEntry) => Record<string, string | undefined>, labelOf?: (e: EveningEntry) => CityLabel | null): PopDay[] {
  const key = new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' });
  const days: PopDay[] = [];
  for (const e of [...entries].sort((a, b) => a.start.localeCompare(b.start))) {
    const dayKey = key.format(new Date(e.start));
    // A sports-hub game outside the city names its town even without coordinates for a distance (the Arena at Playsport, East Kilbride:
    // live /this-weekend/ 2026-12-05 showed only the venue). In the city venueCity is null (evening-items sportEntry): the neighbourhood
    // when known, never "· Glasgow" (owner 2026-12-06, the hub's rule).
    const place = e.source === 'sport' ? e.venueCity ?? e.area : e.area;
    const row: PopRow = {
      dayKey, timeLabel: e.hours ?? '', title: e.title, venue: e.venue, area: (labelOf ? place : [place, distanceText(e.distanceMiles, country), driveLabel(e.driveMinutes)].filter(Boolean).join(' · ')) || null,
      free: e.labels.includes('Free'), kids: false, teens: false, cat: eveningCategory(e.group), start: e.start, end: e.end, recurrence: 'one_off',
      href: e.href ?? undefined, rel: e.source === 'ticketmaster' ? TICKET_LINK_REL : undefined, tags: e.labels.filter((l) => l !== 'Free'),
      note: e.laterStarts?.length ? `Also ${e.laterStarts.map((t) => showTimeGb(t, tz)).join(', ')}` : undefined,
      attrs: attrsOf?.(e), label: labelOf?.(e) ?? undefined,
    };
    const last = days[days.length - 1];
    if (last && last.dayKey === dayKey) last.rows.push(row); else days.push({ dayKey, rows: [row] });
  }
  return days;
}

/** What the old "when" text said about a row on several days: "Fri–Sun 8am" -> "through Sun", "Mon, Wed, Fri 8am" -> "Mon, Wed, Fri"; nothing for a one-day row. */
export function daysNote(when: string): string {
  const days = when.replace(/\s*(\d{1,2}(?::\d{2})?\s?(?:am|pm)|all day)\s*$/i, '').trim();
  const range = /[–-]\s*([A-Z][a-z]{2})$/.exec(days);
  if (range) return `through ${range[1]}`;
  return days.includes(',') ? days : '';
}

/** A theme group of the week roundup / university digest as rows of the date-tile list (the tile carries the day, the meta line the clock time). */
export function weekPopDays(rows: WeekRow[], tz: string): PopDay[] {
  const key = new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' });
  return groupPop(rows.map((r) => {
    const time = [/\b\d{1,2}(?::\d{2})?\s?(?:am|pm)\b|\ball day\b/i.exec(r.when)?.[0] ?? '', daysNote(r.when)].filter(Boolean).join(' · ');
    return {
      dayKey: key.format(new Date(r.firstStart)), timeLabel: time, tileFrom: r.firstStart !== r.start ? r.firstStart : undefined, title: r.title, venue: r.venue, area: null, free: false, kids: false, teens: false, cat: null,
      start: r.start, end: r.end, recurrence: 'one_off' as const, href: r.href ?? undefined,
    };
  }));
}

function groupPop(rows: PopRow[]): PopDay[] {
  const out: PopDay[] = [];
  for (const r of rows) {
    const last = out[out.length - 1];
    if (last && last.dayKey === r.dayKey) last.rows.push(r); else out.push({ dayKey: r.dayKey, rows: [r] });
  }
  return out;
}
