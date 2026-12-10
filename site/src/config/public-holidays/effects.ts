/** What a public holiday changes in a town, beyond its holiday pages (/holidays/, search-fixes spec Phase 1, owner 2026-12-10).
 *  One rule per service whose OWN official source says which holidays change it; a town without such a source has no entry,
 *  and its /holidays/ rows show only what the holiday pages' confirmed rows say. Nothing here is written by a model.
 *
 *  `label` is shown in the row's "What changes" cell, linked to `href` (the town's own page that explains it); `matches` says
 *  whether the rule changes anything on that day (a day number, UTC midnight of the local date). */
import type { Source } from '../../lib/holiday-page';
import { BROOKINGS_TRASH_SOURCES } from '../city-answers/brookings_sd';
import { collectionHolidayMovingPickup } from '../../lib/trash-schedule';

export interface HolidayEffectRule {
  label: string;
  href: string;
  source: Source;
  matches: (day: number) => boolean;
}

export const HOLIDAY_EFFECT_RULES: Record<string, HolidayEffectRule[]> = {
  // City of Brookings: "These holidays change pickup" (config/city-answers/brookings_sd.ts, section `holidays`), with the
  // weekday rules in lib/trash-schedule.ts. A Wednesday holiday moves nothing, so it has no cell.
  brookings_sd: [
    { label: 'Trash pickup moves', href: '/trash-recycling/#holidays', source: BROOKINGS_TRASH_SOURCES[0], matches: (day) => collectionHolidayMovingPickup(day) !== null },
  ],
};

export function holidayEffectRules(townId: string): HolidayEffectRule[] {
  return HOLIDAY_EFFECT_RULES[townId] ?? [];
}
