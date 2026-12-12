/** Town-only pages (multi-authority A5d, owner 12 dec): the pages one town builds and the others redirect to /, named as data
 *  in each town's SiteConfig.townPages instead of a `townId === '<town>'` check in the page, the menu, the clusters and the
 *  related links. One gate, hasTownPage(), for all of them. Types only from site-config.ts (no import cycle). */
import type { SiteConfig } from './site-config';

export type TownPageId =
  | 'play'
  | 'game-day'
  | 'farm-report'
  | 'university'
  | 'university/weeks'
  | 'sdsu-campus-open-to-public'
  | 'how-city-council-works'
  | 'winter-guide'
  | 'jackrabbits'
  | 'burro-bonanza'
  | 'month'
  | 'sports-regional';

export function hasTownPage(c: Pick<SiteConfig, 'townPages'>, id: TownPageId): boolean {
  return c.townPages?.includes(id) ?? false;
}
