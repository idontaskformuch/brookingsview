/** The "Kids & families" filter on /events/free/ (help-resources Phase 3, owner 2026-12-09): one filter on the page, no new page. Which
 *  events it keeps is isKidsEvent (lib/events.ts), the rule the Kids & family facet and the event-row pill already use: in gb the source's
 *  own "Kids & families" tag, in US towns the tested keyword rule. The filter is drawn only when it has hits and changes the list: at least
 *  CHIP_MIN_ITEMS family events (the design system's chip minimum) and at least one free event that is not one. */
import { isKidsEvent, type FeedItem } from './events';
import { CHIP_MIN_ITEMS } from './ui/ui-helpers';

export const FAMILY_FILTER_LABEL = 'Kids & families';
/** The page anchor that opens the page with the filter on (/help/ links to it). */
export const FAMILY_FILTER_HASH = '#families';

export function familyFilter(items: FeedItem[]): { family: boolean[]; show: boolean } {
  const family = items.map((item) => isKidsEvent(item));
  const n = family.filter(Boolean).length;
  return { family, show: n >= CHIP_MIN_ITEMS && n < items.length };
}
