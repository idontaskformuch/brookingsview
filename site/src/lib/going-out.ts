/** What a big city's lists leave out (lib/city-days.ts, lib/events-town-view.ts). */
import type { TicketmasterFeedItem } from './ticketmaster';

/** Sport listings that are not an event to go and watch: stadium tours ("Vip Stadium Tour", Wrigley Field), and a game that may never be
 *  played ("Chicago Bears v TBD - NFC Championship Game"). */
const NOT_A_GAME = /\bstadium tour\b|\bTBD\b/i;
/** The listings an evening may show. Kinds of ticket, double listings and closed nights are already gone (lib/ticketmaster.ts
 *  normalizeTicketmasterRaw, every town). */
export function goingOut(items: TicketmasterFeedItem[]): TicketmasterFeedItem[] {
  return items.filter((i) => !(i.ticketmasterEvent.segment === 'Sports' && NOT_A_GAME.test(i.ticketmasterEvent.title)));
}
