/** What's On Phase 5 -- ranks Ticketmaster events for the Marquee/Also-on
 *  split, reusing Phase 2's venue-tier concept (venueTierFor/venueTierRank)
 *  rather than forcing TicketmasterFeedItem through Phase 1/2's FeedItem-
 *  typed rankEvents(). Kept standalone for the same reason lib/
 *  ticketmaster.ts's own TicketmasterFeedItem stayed out of the FeedItem
 *  union: rankEvents() operates on EventFeedResult.items (FeedItem[]), and
 *  unioning Ticketmaster in would force type-narrowing changes onto Phase
 *  1's real page consumers for no benefit here -- this page never merges
 *  its list with the story/arts feed.
 *
 *  Venue tiers for the real Sioux Falls-area venues in Brookings' 75-mile
 *  Ticketmaster inventory (Denny Sanford PREMIER Center, Washington
 *  Pavilion, Orpheum Theater, ...) were curated in the Phase 5 human
 *  review follow-up, reversing Phase 3's earlier "don't guess" deferral
 *  once real review showed the gap was load-bearing, not cosmetic -- see
 *  lib/venue-tiers.ts's own VENUE_TIERS_BY_ID for the real, checked
 *  capacity figures behind each tier. Passes the Ticketmaster venue's own
 *  stable id through to venueTierFor() (preferred over the display name,
 *  which can drift -- arena sponsorship renames are common). A venue not
 *  yet observed in a live response still falls back to the default tier,
 *  same as before -- see venue-tiers.ts's own DEFAULT_VENUE_TIER comment
 *  and scripts/dump-event-ranking.ts's "unmapped venues" section for how
 *  that's now surfaced at review time instead of staying invisible. */
import { venueTierFor, venueTierRank } from './venue-tiers';
import { sameVenue, tmSeriesKey, type TicketmasterFeedItem, type TicketmasterEvent } from './ticketmaster';
import type { ResolvableStory } from './images';
import { WHATS_ON_ENDED_AFTER_MS as ENDED_AFTER_MS } from './constants';
import { siteThresholds } from './thresholds.mjs';
export { ENDED_AFTER_MS };

/** Title alone collides -- confirmed live: "Goosebumps: The Musical" is a
 *  real touring show with 5 separate Sioux Falls dates in Brookings' own
 *  75-mile feed, same title every time. Always suffixed with Ticketmaster's
 *  own event id (already unique, confirmed by Discovery API's own data
 *  model) rather than truncated, so two different events can never collide
 *  and the same event always resolves to the same slug across rebuilds. */
export function ticketmasterSlug(event: Pick<TicketmasterEvent, 'id' | 'title'>): string {
  const base = event.title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return `${base}-${event.id}`;
}

/** Where a Ticketmaster card links: the event's own ticket page (SPEC Fas 13a, owner B8 2026-11-16). There is no /whats-on/<id>/ page;
 *  it only repeated the card. Null when Discovery gave no URL: the card then shows its title without a link. */
export function ticketmasterHref(event: Pick<TicketmasterEvent, 'ticketUrl'>): string | null {
  return /^https?:\/\//i.test(event.ticketUrl) ? event.ticketUrl : null;
}

/** rel for every link to a ticket page: it leaves the site and is a seller's page, not a source. */
export const TICKET_LINK_REL = 'noopener nofollow';

/** Adapts a TicketmasterFeedItem into resolveImage()'s ResolvableStory
 *  shape -- source_type: 'event' is a real, already-meaningful SourceType
 *  (see lib/db.ts), used here only as a plausible fallback category if the
 *  Ticketmaster image tier (Phase 4) somehow didn't fire; in practice it
 *  always does for an item with ticketmasterImageUrl set, since that tier
 *  outranks article/venue/category unconditionally. */
export function ticketmasterResolvableImage(item: TicketmasterFeedItem): ResolvableStory & { slug: string } {
  const e = item.ticketmasterEvent;
  return {
    slug: ticketmasterSlug(e),
    title: e.title,
    source_type: 'event',
    image_path: null,
    image_alt: null,
    venue_raw: null,
    ticketmasterImageUrl: e.imageUrl,
    ticketmasterImageWidth: e.imageWidth ?? undefined,
    ticketmasterImageHeight: e.imageHeight ?? undefined,
  };
}

// Ticketmaster items carry the title on their own payload, not through
// events.ts's itemTitle() (that only knows story/arts) -- see below.
function ticketmasterItemTitle(item: TicketmasterFeedItem): string {
  return item.ticketmasterEvent.title;
}

export interface RankedTicketmasterEvent {
  item: TicketmasterFeedItem;
  score: number;
  venueTier: ReturnType<typeof venueTierFor>;
}

/** Deterministic: same input -> same output, same tie-breaking discipline
 *  as lib/event-ranking.ts's rankEvents() (soonest occurs_at, then title --
 *  never input-array order). */
export function rankTicketmasterEvents(items: TicketmasterFeedItem[], townId: string): RankedTicketmasterEvent[] {
  const ranked = items.map((item) => {
    const venueTier = venueTierFor(townId, item.ticketmasterEvent.venueName, item.ticketmasterEvent.venueId);
    return { item, score: venueTierRank(venueTier), venueTier };
  });

  ranked.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    const aTime = a.item.occurs_at ? new Date(a.item.occurs_at).getTime() : Infinity;
    const bTime = b.item.occurs_at ? new Date(b.item.occurs_at).getTime() : Infinity;
    if (aTime !== bTime) return aTime - bTime;
    return ticketmasterItemTitle(a.item).localeCompare(ticketmasterItemTitle(b.item));
  });

  return ranked;
}

/** Provisional starting cutoff (per the Phase 5 handoff's own instruction:
 *  "treat it as provisional... review against the real dataset"), not a
 *  final decision -- see the Phase 5 human-review report for whether this
 *  held up against the real ~40-event Brookings dataset. Deliberately left
 *  at 6 in the "Tour-Run Collapsing" follow-up (per that handoff's own
 *  instruction: run collapsing addresses the crowding directly, so the
 *  cutoff itself isn't the first thing to touch). */
export const MARQUEE_SIZE = siteThresholds().ticketmaster.marqueeSize;

/** One Marquee slot -- either a standalone event (`members.length === 1`)
 *  or a collapsed run of the SAME real production at the SAME venue across
 *  multiple dates (confirmed live: 6 separate "Disney On Ice presents Find
 *  Your Hero" dates at Denny Sanford PREMIER Center, all sharing one
 *  Discovery API attraction id). `primary` is the best-ranked member (in
 *  practice, since tier dominates score and every member of a run shares a
 *  venue and thus a tier, this is the SOONEST date) -- used for the card's
 *  image/title/link. See collapseMarqueeRuns() below for how a run is
 *  identified. */
export interface MarqueeEntry {
  primary: TicketmasterFeedItem;
  members: TicketmasterFeedItem[];
}

/** Marquee deck sentences follow-up: a stable key for looking up a cached
 *  deck sentence for this entry, mirroring ai_pipeline/event_deck_digest.py's
 *  own digest_key() exactly. Deliberately NOT always `primary.ticketmasterEvent.id`
 *  -- for a collapsed multi-date run, WHICH member becomes `primary`
 *  (collapseMarqueeRuns()'s own "first member encountered wins" rule) depends
 *  on the order Discovery API happens to return results in, which is NOT
 *  guaranteed stable across two separate live fetches (this page's own build-
 *  time fetch vs. event_deck_digest.py's independent one) -- confirmed live:
 *  a real deck sentence went missing on a real build because of exactly this,
 *  the primary member differed between the two fetches. The fix uses the
 *  SAME attractionId::venueId pair collapseMarqueeRuns() itself already uses
 *  to decide grouping -- intrinsic to the show, not fetch-order-dependent. A
 *  standalone event (no attractionId, never collapsed) keeps its own plain
 *  event id, which IS stable (only one id exists for it). */
export function marqueeDigestKey(entry: MarqueeEntry): string {
  const e = entry.primary.ticketmasterEvent;
  return e.attractionId ? `${e.attractionId}::${e.venueId ?? e.venueName ?? ''}` : e.id;
}

/**
 * Groups already-ranked items into Marquee entries, collapsing a run of
 * events that share BOTH the same primary attraction id AND the same
 * venue id (or venue name, if no id) into one entry -- venue is part of
 * the key on purpose: the same touring production at two different venues
 * is two separate bookings, not one run, even though Discovery API would
 * give them the same attraction id.
 *
 * Never collapses on attraction id alone, and NEVER collapses when
 * attractionId is absent -- an event with no attraction data always gets
 * its own entry. Collapsing is a structural match (a real, stable
 * Discovery API id), never a title/name guess -- the same discipline
 * isNonEventListing() applies to filtering.
 *
 * `ranked` is assumed already sorted (rankTicketmasterEvents()'s own
 * output) -- since every member of a run shares a venue, and therefore a
 * tier, a run's members are contiguous in score and differ only by date;
 * the FIRST occurrence encountered is always the soonest date, which
 * becomes `primary` without needing a separate re-sort here.
 */
export function collapseMarqueeRuns(ranked: RankedTicketmasterEvent[]): MarqueeEntry[] {
  const entries: MarqueeEntry[] = [];
  const entryIndexByKey = new Map<string, number>();

  for (const { item } of ranked) {
    const e = item.ticketmasterEvent;
    const key = e.attractionId ? `${e.attractionId}::${e.venueId ?? e.venueName ?? ''}` : null;

    const existingIndex = key ? entryIndexByKey.get(key) : undefined;
    if (existingIndex !== undefined) {
      entries[existingIndex].members.push(item);
      continue;
    }

    if (key) entryIndexByKey.set(key, entries.length);
    entries.push({ primary: item, members: [item] });
  }

  return entries;
}

export interface MarqueeSplit {
  /** One card per entry -- a collapsed run still occupies exactly ONE
   *  Marquee slot, per the "Tour-Run Collapsing" handoff's own instruction
   *  not to let a six-date run count as six times as notable as a
   *  one-night show. */
  marquee: MarqueeEntry[];
  /** Deliberately NOT collapsed -- every individual date/listing appears
   *  on its own here, including the non-primary members of a run that DID
   *  collapse in Marquee (e.g. Disney On Ice's other 5 dates, once its
   *  earliest date is used as the Marquee entry). A dense list of repeated
   *  titles is a smaller visual cost here than in Marquee's large-image
   *  cards, and each one is still a real, individually bookable date with
   *  its own detail page -- so showing it is more honest than hiding it. */
  alsoOn: TicketmasterFeedItem[];
  /** The part of `alsoOn` that would have a card but for its venue having one already or its date being too far ahead: listed whatever its date
   *  (Brookings: Garth Brooks in April, Luke Combs in June), or it would be gone from the page. */
  gaveUpCard: Set<TicketmasterFeedItem>;
}

/** How far ahead a card may be (owner 25 Dec 2026: Luke Combs on 19 June and Oasis on 21 May had cards in December). */
export interface MarqueeWindow { now: Date; days: number }

/** Whether a listing starts within the window. One without a start time does not: nothing says it is near. */
const startsWithin = (i: TicketmasterFeedItem, w: MarqueeWindow): boolean =>
  !!i.occurs_at && Date.parse(i.occurs_at) <= w.now.getTime() + w.days * 86_400_000;

/** One card per venue, in date order (owner 25 Dec 2026, every town, as Chicago's cityMarquee): the venue's first entry in rank order, among the
 *  entries whose next date is within `window` (60 days in the US, 30 in Glasgow, the page's own list). Fewer than `marqueeSize`: fewer cards.
 *  A venue's other shows are under "Also on". A venue under two names is one ("Toyota Arena", "Toyota Arena-CA"). */
export function splitMarquee(ranked: RankedTicketmasterEvent[], marqueeSize: number = MARQUEE_SIZE, window?: MarqueeWindow): MarqueeSplit {
  const entries = collapseMarqueeRuns(ranked);
  const onePerVenue = (from: MarqueeEntry[]) => {
    const cards: MarqueeEntry[] = [];
    for (const entry of from) {
      if (cards.length === marqueeSize) break;
      if (!cards.some((m) => sameVenue(m.primary.ticketmasterEvent, entry.primary.ticketmasterEvent))) cards.push(entry);
    }
    return cards;
  };
  const marquee = onePerVenue(window ? entries.filter((e) => startsWithin(e.primary, window)) : entries);
  const gaveUpCard = new Set([...entries.slice(0, marqueeSize), ...onePerVenue(entries)].filter((e) => !marquee.includes(e)).flatMap((e) => e.members));
  const at = (e: MarqueeEntry) => (e.primary.occurs_at ? Date.parse(e.primary.occurs_at) : Infinity);
  marquee.sort((a, b) => (at(a) === at(b) ? 0 : at(a) - at(b)));
  // Owner 2026-10-23: nothing appears in BOTH Marquee and Also on. A Marquee card stands for the whole run (its label says
  // "6 dates, ..."), so every date of that run leaves Also on, not only the date shown on the card.
  const inMarquee = new Set(marquee.flatMap((entry) => entry.members.map((m) => m.ticketmasterEvent.id)));
  const alsoOn = ranked
    .map((r) => r.item)
    .filter((item) => !inMarquee.has(item.ticketmasterEvent.id));
  return { marquee, alsoOn, gaveUpCard };
}

/** The "Also on" rows the page prints: within the window, without a date, or listed whatever the date because they gave up a card. */
export function alsoOnShown(rows: SeriesRow[], gaveUpCard: Set<TicketmasterFeedItem>, window: MarqueeWindow): SeriesRow[] {
  return rows.filter((r) => !r.primary.occurs_at || startsWithin(r.primary, window) || r.members.some((m) => gaveUpCard.has(m)));
}

/** Drops listings that have already happened (owner 2026-10-28, Q3: a run's first date from August was still listed on 28 October).
 *  A listing with no start time is kept: nothing says it is over. */
export function dropEnded<T extends { occurs_at: string | null; ticketmasterEvent?: Pick<TicketmasterEvent, 'sets' | 'run'> }>(items: T[], now: Date): T[] {
  return items.filter((i) => !i.occurs_at || Date.parse(i.ticketmasterEvent?.sets?.endsAt ?? i.ticketmasterEvent?.run?.dayEndsAt ?? '') > now.getTime() || new Date(i.occurs_at).getTime() >= now.getTime() - ENDED_AFTER_MS);
}

/** One "Also on" row: a single listing, or a series (the same title at the same venue on `minRun` or more dates) folded into one row. */
export interface SeriesRow {
  /** The next date of the series (the soonest member), shown as the row's date. */
  primary: TicketmasterFeedItem;
  members: TicketmasterFeedItem[];
}

const seriesKey = (e: TicketmasterEvent): string => tmSeriesKey(e);

/** Folds daily and repeated rows (Glasgow 2026-10-28: "The Irn-Bru Carnival" 22 days in a row, a Christmas panto 65 times, ...) into one
 *  row each: title, venue, the first-to-last date range and the next date. Same title AND same venue, `minRun` or more members;
 *  a title that merely repeats at two venues, or twice, stays as it is. Keeps the position of a series' first member. Ended listings
 *  must be dropped first (dropEnded) so the range and "next date" are about what is still to come. */
export function collapseSeriesRows(items: TicketmasterFeedItem[], minRun = 3): SeriesRow[] {
  const groups = new Map<string, TicketmasterFeedItem[]>();
  for (const item of items) {
    const key = seriesKey(item.ticketmasterEvent);
    (groups.get(key) ?? groups.set(key, []).get(key)!).push(item);
  }
  const rows: SeriesRow[] = [];
  const seen = new Set<string>();
  for (const item of items) {
    const key = seriesKey(item.ticketmasterEvent);
    const group = groups.get(key)!;
    if (group.length < minRun) { rows.push({ primary: item, members: [item] }); continue; }
    if (seen.has(key)) continue;
    seen.add(key);
    const members = [...group].sort((a, b) => (a.occurs_at ?? '').localeCompare(b.occurs_at ?? ''));
    rows.push({ primary: members[0], members });
  }
  return rows;
}

/** What's On Phase 6b: is a stored weekly-intro row (identified by its own
 *  ISO year/week -- see lib/db.ts's WhatsOnIntroRow and
 *  ai_pipeline/whats_on_intro.py's week_bounds()) still describing the
 *  CURRENT week, per lib/this-week.ts's currentWeekInfo()? A block
 *  describing last week's events above this week's listing is worse than no
 *  block at all (handoff's own Step 4) -- kept as a separate, pure,
 *  synchronous function (rather than folded into the DB query itself) so
 *  this specific "is it stale" decision is unit-testable without a live DB,
 *  the same testability reason buildWhatsOnStatus() in lib/cityStatus.ts
 *  takes its data as a parameter instead of reaching for siteConfig/db.ts
 *  itself. */
export interface IsoWeek { isoYear: number; isoWeek: number }

export function isWhatsOnIntroFresh(introWeek: IsoWeek, currentWeek: IsoWeek): boolean {
  return introWeek.isoYear === currentWeek.isoYear && introWeek.isoWeek === currentWeek.isoWeek;
}

/** The weekend a "This weekend" list covers (owner 2026-11-20, What's On rail): from Friday to Sunday, as calendar days "YYYY-MM-DD".
 *  On a Friday, Saturday or Sunday it is the rest of this weekend (from today); Monday to Thursday the coming one. */
export function weekendWindow(todayYmd: string): { from: string; to: string } {
  const d = new Date(`${todayYmd}T12:00:00Z`);
  const wd = d.getUTCDay(); // 0 Sun .. 6 Sat
  const add = (n: number) => new Date(d.getTime() + n * 86_400_000).toISOString().slice(0, 10);
  if (wd === 0) return { from: todayYmd, to: todayYmd };
  if (wd === 5 || wd === 6) return { from: todayYmd, to: add(7 - wd) };
  return { from: add(5 - wd), to: add(7 - wd) };
}

/** The shows of that weekend, by the venue's own date (localDate, never re-derived from UTC), soonest first; the same title at the same
 *  venue counted once (its first date); at most `max`. Listings without a localDate are left out (no day can be claimed). */
export function weekendShows(items: TicketmasterFeedItem[], todayYmd: string, max = 6): TicketmasterFeedItem[] {
  const { from, to } = weekendWindow(todayYmd);
  const seen = new Set<string>();
  return items
    .filter((i) => { const day = i.ticketmasterEvent.localDate; return !!day && day >= from && day <= to; })
    .sort((a, b) => `${a.ticketmasterEvent.localDate}T${a.ticketmasterEvent.localTime ?? ''}`.localeCompare(`${b.ticketmasterEvent.localDate}T${b.ticketmasterEvent.localTime ?? ''}`)
      || a.ticketmasterEvent.title.localeCompare(b.ticketmasterEvent.title))
    .filter((i) => { const k = seriesKey(i.ticketmasterEvent); if (seen.has(k)) return false; seen.add(k); return true; })
    .slice(0, max);
}
