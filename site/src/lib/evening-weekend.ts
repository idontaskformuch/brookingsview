/** /this-weekend (step 4, spec .claude/specs/weekend-layer.md T3): Friday evening to Sunday night from the same EveningEntry rows and
 *  components as /tonight. Pure functions. Groups follow the spec (Nights out & live music, Sport, Markets & food, Family, Free) and are
 *  derived from the entry's own group, so no source is classified twice. Saturday and Sunday run all day, Friday from 17:00. */
import type { EveningEntry } from './evening-items';
import { localDayNumber, localHourOf, TONIGHT_FROM_HOUR } from './local-day';
import { pickHighlights, isNearEntry, seasonGroups, type EveningListGroup } from './evening-page';
import { onEveningFrom } from './evening-threshold';
import { siteThresholds } from './thresholds.mjs';

export type WeekendKind = 'friday' | 'saturday' | 'sunday';
/** Theatre that starts before the evening does: a panto at 12 noon is no night out (owner 25 Dec 2026). */
export const DAYTIME_THEATRE = 'Daytime theatre'; // gb-spelling: a key, printed through evening-items.ts groupLabel
export const WEEKEND_GROUP_ORDER = ['Nights out & live music', DAYTIME_THEATRE, 'Sport', 'Markets & food', 'Family', 'Free', 'Also on'] as const;
/** Rows shown per group and day; the rest are counted and pointed to the full lists. */
export const WEEKEND_ROWS_PER_GROUP = siteThresholds().evening.weekendRowsPerGroup;

export function weekendGroupOf(e: EveningEntry, tz: string): string {
  if (e.season) return e.season.label;
  if (e.group === 'Theatre' && localHourOf(new Date(e.start), tz) < TONIGHT_FROM_HOUR) return DAYTIME_THEATRE;
  switch (e.group) {
    case 'Sport': return 'Sport';
    case 'Festivals & fairs': return 'Markets & food';
    case 'Family': return 'Family';
    case 'Live music': case 'Comedy & shows': case 'Theatre': case 'Quiz & pub nights': case 'Clubs & late': case 'Film': return 'Nights out & live music';
    default: return e.labels.includes('Free') ? 'Free' : 'Also on';
  }
}

/** ISO weekday of a local day number (1 = Monday). 1970-01-01 was a Thursday. */
const isoWeekday = (day: number) => ((((day + 3) % 7) + 7) % 7) + 1;

/** Friday of the weekend a visitor wants: this week's Friday from Friday on (Saturday and Sunday still show the running weekend),
 *  otherwise the coming one. */
export function weekendFriday(now: Date, tz: string): number {
  const today = localDayNumber(now, tz);
  const wd = isoWeekday(today);
  return wd >= 5 ? today - (wd - 5) : today + (5 - wd);
}

export interface WeekendSection {
  day: number;
  kind: WeekendKind;
  highlights: EveningEntry[];
  groups: Array<EveningListGroup & { more: number }>;
  /** Rows beyond nearMiles, under "Nearby this weekend" (same per-group cap). */
  farGroups: Array<EveningListGroup & { more: number }>;
  count: number;
  /** Rows within nearMiles (in the town): the number an "in {Town}" heading may use. */
  nearCount: number;
}

export function buildWeekendSections(entries: EveningEntry[], now: Date, tz: string, perGroup = WEEKEND_ROWS_PER_GROUP, nearMiles?: number): WeekendSection[] {
  const friday = weekendFriday(now, tz);
  const kinds: WeekendKind[] = ['friday', 'saturday', 'sunday'];
  return kinds.map((kind, i) => ({ ...daySection(entries, friday + i, tz, kind === 'friday' ? TONIGHT_FROM_HOUR : 0, perGroup, nearMiles), kind }));
}

/** One local day's rows in the weekend groups (also /new-year/'s days, lib/new-year-events.ts): rows on `day` from `from` o'clock. */
export function daySection(entries: EveningEntry[], day: number, tz: string, from = 0, perGroup = WEEKEND_ROWS_PER_GROUP, nearMiles?: number): Omit<WeekendSection, 'kind'> {
  const dayEntries = entries.filter((e) => localDayNumber(new Date(e.start), tz) === day && onEveningFrom({ start: e.start, end: e.end, open: !!e.hours }, tz, from));
  const near = dayEntries.filter((e) => isNearEntry(e, nearMiles));
  // With a near/far split the highlights are in-town rows only: a regional show never headlines an "in {Town}" page.
  const highlights = pickHighlights(nearMiles != null ? near : dayEntries);
  // holiday groups (lib/evening-season.ts) after the fixed ones and before Free, each linking to its holiday page
  const seasons = seasonGroups(dayEntries);
  const order = [...WEEKEND_GROUP_ORDER.slice(0, -2), ...seasons.map((s) => s.name), ...WEEKEND_GROUP_ORDER.slice(-2)];
  const groupsOf = (list: EveningEntry[]) => {
    const byName = new Map<string, EveningEntry[]>();
    for (const e of list) byName.set(weekendGroupOf(e, tz), [...(byName.get(weekendGroupOf(e, tz)) ?? []), e]);
    return order.filter((n) => byName.has(n)).map((name) => {
      const all = byName.get(name)!.sort((a, b) => a.start.localeCompare(b.start));
      const href = seasons.find((s) => s.name === name)?.href;
      return { name, entries: all.slice(0, perGroup), more: Math.max(0, all.length - perGroup), ...(href ? { href } : {}) };
    });
  };
  const rest = dayEntries.filter((e) => !highlights.includes(e));
  return { day, highlights, groups: groupsOf(rest.filter((e) => isNearEntry(e, nearMiles))), farGroups: groupsOf(rest.filter((e) => !isNearEntry(e, nearMiles))), count: dayEntries.length, nearCount: near.length };
}

/** The rows /this-weekend/ prints, in page order: the days that are not over, the town's own rows. The regional ones (farGroups) are not printed,
 *  so they are not in the page's Event list either (owner 25 Dec 2026). */
export function weekendPrinted(sections: WeekendSection[], now: Date, tz: string): EveningEntry[] {
  return sections.filter((s) => !weekendDayHidden(s.day, now, tz)).flatMap((s) => [...s.highlights, ...s.groups.flatMap((g) => g.entries)]);
}

/** A day that is over is hidden by the browser (the build can be a day old). */
export function weekendDayHidden(day: number, now: Date, tz: string): boolean {
  return day < localDayNumber(now, tz);
}
