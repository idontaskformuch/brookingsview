/** CityStatus -- "<Town> Right Now", the front-page condensed status strip.
 *  See lib/cityStatus.ts's own module contract (handoff: CityStatus).
 *
 *  Every module is a pure function of already-existing data -- no new
 *  scraper, no new table.
 *
 *  KNOWN OPEN DIVERGENCE, not silently accepted: this file replaced
 *  TodayBlock's mount on the FRONT PAGE (index.astro), which sat in the
 *  exact same position and covered nearly the same ground -- but
 *  `/today` (pages/today.astro) still mounts TodayBlock with its own,
 *  separate resolvers, unchanged. The two therefore do NOT share one data
 *  layer yet, which is precisely the divergence the handoff's own
 *  "same data function so they can never disagree" line exists to
 *  prevent. Not closed here because it isn't a small port: TodayBlock
 *  renders real surface CityStatusModule's flat {value, tone} contract
 *  has no equivalent for at all -- a TOMORROW bucket (no `tomorrow`
 *  module exists in this file), full StoryCard event listings for both
 *  buckets (events_today here is one summarized line), the complete
 *  clickable alert list and TrafficWidget incident list (alerts/traffic
 *  here are each one summarized line), and cityHallFacility open/closed
 *  status (deliberately out of CityStatus entirely, backlogged behind
 *  the structured-hours migration). Closing this for real means either
 *  designing an expanded, array-carrying resolver shape today.astro can
 *  consume alongside this compact one, or accepting a reduced /today --
 *  a genuine design task, not something to force through as a side
 *  effect of this handoff. Until then, CityStatus's own resolvers
 *  independently call the same lib/db.ts functions today.astro already
 *  trusts, so at least the underlying FACTS can't drift even though the
 *  two pages don't yet share one code path.
 *
 *  Config-driven, not town-hardcoded: which modules render for a town
 *  lives ENTIRELY in site-config.ts's `statusModules` array. A hand-
 *  maintained prose availability matrix was wrong about Broomfield's
 *  traffic source twice in this project's history -- the fix is deriving
 *  availability from the same config every other feature flag already
 *  lives in (trafficSource, hasClosureWatch, hasEventsSource), never a
 *  third copy of the same claim.
 */
import {
  getWeather, getActiveAlerts, getClosureWatchStatus, getActiveTrafficIncidents,
  getUpcomingStories, getUpcomingArtsEvents, getNextMeeting, getNextSdsuMarqueeEvent,
  formatMeetingWhen, isSandboxUrl,
} from './db';
import { buildEventFeed, itemEnd, todayUtcMidnight, selectBucketCandidates } from './events';
import { computeHeatTier } from './heat-advisory';
import { mayClaimNoClosure } from './closure-watch';
import { statusWeatherText } from './weather-format';
import { siteConfig, type SiteConfig } from './site-config';
import { getTicketmasterEventsForTown, distanceLabel, newDateNote, type TicketmasterFeedItem } from './ticketmaster';
import { rankTicketmasterEvents, collapseMarqueeRuns } from './whats-on';
import { normalizeSportTitle } from './week-groups';
import { ownPageHref } from './ai-text';
import { ELECTION_BY_TOWN } from '../config/election';
import { buildElectionStatus } from './election';
import { loadRestrictionViews } from './restrictions-data';
import type { RestrictionKind, RestrictionView } from './restrictions';
import { buildNow } from './build-clock.mjs';

export type StatusTone = 'quiet' | 'notice' | 'alert';

export interface CityStatusModule {
  id: string;
  icon: string;
  label: string;
  value: string;
  tone: StatusTone;
  href?: string;
  asOf: Date;
  /** ISO instant after which the module is stale (alerts: the LATEST end among
   *  the active ones). Written as data-ends; the browser hides it once passed. */
  expiresAt?: string;
  /** The browser replaces text + link with these once `at` (ISO instant) has passed -- used by the
   *  election row so "How to vote" turns into the results link at 20:00 without a rebuild. */
  swapAt?: { at: string; value: string; href: string };
  /** Modules whose text depends on "now" (Tonight count) ship the underlying
   *  event instants instead; the browser computes the text and reveals the row. */
  clientEvents?: { start: string; end: string | null }[];
  /** worker_pulse: the active alert titles behind the tier, so the browser can redo computeHeatTier with /api/weather's temperature. */
  heatAlerts?: string[];
}

type ModuleResolver = () => Promise<CityStatusModule | null>;

// Resolved from a central map, not passed by callers -- see the module
// contract's own `icon` field comment. Deliberately not one-emoji-per-row
// (see handoff's "Presentation notes"): CityStatus.astro renders `icon` as
// a CSS class hook for a small inline SVG set / accent treatment, not as
// literal emoji text.
const ICONS: Record<string, string> = {
  weather: 'weather',
  alerts: 'alert',
  closures: 'school',
  traffic: 'traffic',
  events_today: 'calendar',
  next_meeting: 'gavel',
  worker_pulse: 'heat',
  university: 'athletics',
  whats_on: 'ticket',
  election: 'vote',
  fire_restrictions: 'fire',
  water_restrictions: 'water',
};

const CLOSURE_LABEL: Record<'confirmed' | 'watch' | 'clear', string> = {
  confirmed: 'Schools closed',
  watch: 'Watch — no closure announced yet',
  clear: 'Schools open, no closures reported',
};

// 2026-10-02, item E2: this is NWS's own 12-hour forecast period data
// (getWeather() -- confirmed, no live-current-conditions feed exists
// anywhere in this pipeline, see weather.astro's own module comment), so
// the number is a forecast HIGH (daytime period) or LOW (nighttime
// period), never an actual current reading. Labeling it plainly as
// "Weather" without that distinction reads as a live temperature it isn't.
// Checked both branches, not just the common daytime case -- showing
// "High" on a genuine nighttime fallback period would be its own,
// different overclaim.
export function weatherValueLabel(current: { temp: number | null; unit: string; short: string; is_daytime: boolean }): string {
  return statusWeatherText({ temp: current.temp!, unit: current.unit, isDaytime: current.is_daytime, conditions: current.short });
}

async function resolveWeather(): Promise<CityStatusModule | null> {
  const periods = await getWeather();
  const current = periods.find((p) => p.is_daytime) ?? periods[0] ?? null;
  if (!current || current.temp === null) return null;
  return {
    id: 'weather', icon: ICONS.weather, label: 'Weather',
    value: weatherValueLabel(current),
    tone: 'quiet', href: '/weather/', asOf: new Date(current.start),
  };
}

async function resolveAlerts(): Promise<CityStatusModule | null> {
  const alerts = await getActiveAlerts();
  if (alerts.length === 0) {
    return {
      id: 'alerts', icon: ICONS.alerts, label: 'Alerts',
      value: 'No active alerts', tone: 'quiet', href: '/weather/', asOf: buildNow(),
    };
  }
  const value = alerts.length === 1 ? alerts[0].title : `${alerts.length} active alerts`;
  return {
    id: 'alerts', icon: ICONS.alerts, label: 'Alerts', value, tone: 'alert',
    href: ownPageHref(alerts[0]) ?? '/weather/', asOf: new Date(alerts[0].published_at),
    expiresAt: alerts.map((a) => a.ends_at).filter(Boolean).sort().at(-1) ?? undefined,
  };
}

async function resolveClosures(): Promise<CityStatusModule | null> {
  const status = await getClosureWatchStatus();
  // Owner 2026-12-05 p2: the district was not read -> no "Schools open" claim, the module is the district's own link.
  if (status.state !== 'confirmed' && !mayClaimNoClosure(status)) {
    return {
      id: 'closures', icon: ICONS.closures, label: 'Schools', value: status.source.label, tone: 'quiet', href: status.source.url,
      asOf: status.source.lastGoodReadAt ? new Date(status.source.lastGoodReadAt) : buildNow(),
    };
  }
  const tone: StatusTone = status.state === 'confirmed' ? 'alert' : status.state === 'watch' ? 'notice' : 'quiet';
  return {
    id: 'closures', icon: ICONS.closures, label: 'Schools',
    value: CLOSURE_LABEL[status.state], tone, href: '/closures/',
    asOf: status.state !== 'confirmed' && status.source.lastGoodReadAt ? new Date(status.source.lastGoodReadAt) : buildNow(),
  };
}

async function resolveTraffic(): Promise<CityStatusModule | null> {
  const incidents = await getActiveTrafficIncidents();
  if (incidents.length === 0) {
    return {
      id: 'traffic', icon: ICONS.traffic, label: 'Traffic',
      value: 'No active incidents', tone: 'quiet', href: '/traffic/', asOf: buildNow(),
    };
  }
  // Specificity where the data allows (handoff's own "2 incidents on SR-60"
  // example) -- only when every active incident shares one road, otherwise
  // naming one road would misrepresent the others.
  const roads = new Set(incidents.map((i) => i.road).filter(Boolean));
  const value = roads.size === 1
    ? `${incidents.length} incident${incidents.length === 1 ? '' : 's'} on ${[...roads][0]}`
    : `${incidents.length} active incident${incidents.length === 1 ? '' : 's'}`;
  const asOf = incidents.reduce((latest, i) =>
    new Date(i.last_seen_at) > latest ? new Date(i.last_seen_at) : latest, new Date(0));
  return { id: 'traffic', icon: ICONS.traffic, label: 'Traffic', value, tone: 'notice', href: '/traffic/', asOf };
}

async function resolveEventsToday(): Promise<CityStatusModule | null> {
  const [upcomingStories, artsEvents] = await Promise.all([
    getUpcomingStories(['event'], 200),
    getUpcomingArtsEvents(60),
  ]);
  const { items } = buildEventFeed(upcomingStories, artsEvents, siteConfig.timezone);
  const today = todayUtcMidnight(siteConfig.timezone);
  const clientEvents = selectBucketCandidates(items, today, siteConfig.timezone, 200).map((i) => ({
    start: new Date(i.occurs_at as string).toISOString(),
    end: itemEnd(i) ? new Date(itemEnd(i) as string).toISOString() : null,
  }));
  return {
    id: 'events_today', icon: ICONS.events_today, label: 'Tonight',
    // Placeholder only: the browser replaces it with a count computed from
    // the real clock (clientEvents); the row stays hidden until then.
    value: 'Events tonight', tone: 'quiet', href: '/today/', asOf: buildNow(),
    clientEvents,
  };
}

async function resolveNextMeeting(): Promise<CityStatusModule | null> {
  const meeting = await getNextMeeting();
  if (!meeting) return null;
  return {
    id: 'next_meeting', icon: ICONS.next_meeting, label: 'Next meeting',
    value: `${meeting.body}, ${formatMeetingWhen(meeting)}`, tone: 'quiet',
    href: isSandboxUrl(meeting.agenda_url) ? '/city-hall/' : (meeting.agenda_url ?? '/city-hall/'), asOf: buildNow(),
  };
}

async function resolveWorkerPulse(): Promise<CityStatusModule | null> {
  const [periods, alerts] = await Promise.all([getWeather(), getActiveAlerts()]);
  const current = periods.find((p) => p.is_daytime) ?? periods[0] ?? null;
  const { tier, label } = computeHeatTier(current?.temp ?? null, alerts.map((a) => a.title));
  const tone: StatusTone = tier === 'high-risk' ? 'alert' : tier === 'caution' ? 'notice' : 'quiet';
  return {
    id: 'worker_pulse', icon: ICONS.worker_pulse, label: 'Worker Pulse',
    value: label, tone, href: '/workplace-watch/', asOf: buildNow(),
    heatAlerts: alerts.map((a) => a.title),
  };
}

async function resolveUniversity(): Promise<CityStatusModule | null> {
  const event = await getNextSdsuMarqueeEvent();
  if (!event) return null; // no event, no row (owner 2026-11-07: no empty messages)
  return {
    id: 'university', icon: ICONS.university, label: 'SDSU',
    value: normalizeSportTitle(event.title), tone: 'quiet', href: '/university/',
    asOf: event.starts_at ? new Date(event.starts_at) : buildNow(),
  };
}

/** REVISED to a true 1-event marquee after the human review gate (Step 6):
 *  first built as a 3-entry joined line ("a small set of two or three" was
 *  the handoff's own other named option), but the real Brookings dataset
 *  produced a 180-character value -- roughly 2.3x this site's own longest
 *  existing CityStatus value (Weather's 77-character forecast string,
 *  itself already the outlier) -- visibly wrapping across several lines
 *  next to one-line siblings like "Events tonight". That's
 *  exactly the failure mode the handoff named: "a marquee that visually
 *  outweighs the actual local news... would be the wrong outcome even if
 *  every individual element is correct." A single top pick lands at ~70
 *  characters on the same real data -- in line with Weather's own
 *  precedent, not an outlier. Reported here rather than silently reverted,
 *  per the handoff's own "decisions to make and report" instruction.
 *
 *  Still routed through collapseMarqueeRuns() rather than a bare
 *  `ranked[0]`, even though for exactly one slot the two are PROVABLY
 *  identical (collapsing only ever merges LATER same-key items into
 *  whichever one was encountered first, and the top-ranked item is always
 *  encountered first) -- this is the same data pipeline /whats-on and its
 *  Marquee section use, and keeping it means a future change to show more
 *  than one entry doesn't need to re-derive this wiring. */
export function buildWhatsOnStatus(items: TicketmasterFeedItem[], cfg: SiteConfig): CityStatusModule | null {
  if (!cfg.hasWhatsOn) return null;

  const ranked = rankTicketmasterEvents(items, cfg.townId);
  const entries = collapseMarqueeRuns(ranked);
  if (entries.length === 0) return null;

  const top = entries[0];
  const e = top.primary.ticketmasterEvent;
  const distance = distanceLabel(e.venueDistanceMiles, cfg.cityName);
  const value = [distance ? `${e.title} (${distance})` : e.title, newDateNote(e)].filter(Boolean).join(' · ');

  return {
    id: 'whats_on', icon: ICONS.whats_on, label: "What's On", value, tone: 'quiet',
    href: '/whats-on/', asOf: top.primary.occurs_at ? new Date(top.primary.occurs_at) : buildNow(),
  };
}

async function resolveWhatsOn(): Promise<CityStatusModule | null> {
  if (!siteConfig.hasWhatsOn) return null;
  const items = await getTicketmasterEventsForTown(siteConfig);
  return buildWhatsOnStatus(items, siteConfig);
}

async function resolveElection(): Promise<CityStatusModule | null> {
  const cfg = ELECTION_BY_TOWN[siteConfig.townId];
  if (!cfg?.enabled) return null;
  const built = buildElectionStatus(cfg.election_date, siteConfig.timezone, cfg.polls_close_local);
  if (!built) return null;
  const { then, href, ...rest } = built;
  return { id: 'election', icon: ICONS.election, label: 'Election', tone: 'notice', href: href ?? '/vote/', swapAt: then, ...rest };
}

/** Fire/water restriction row (Fas 5 source 1, lib/restrictions.ts). Tillägg C (owner 2026-11-20): an unknown status is not a
 *  row at all -- no "Status unknown", no "see the source" text; the City's page stays in the page's own sources. A known row
 *  carries expiresAt = the 48 h mark (data-ends), so the browser removes it once the check is too old, no rebuild. Never replaced
 *  by "no restrictions". Exported and pure for the unit test. */
export function buildRestrictionStatus(v: RestrictionView): CityStatusModule | null {
  if (v.state === 'unknown' || !v.checkedAt) return null;
  const id = `${v.kind}_restrictions`;
  return {
    id, icon: ICONS[id], label: v.label,
    value: v.more ? `${v.text} (${v.more})` : v.text,
    tone: v.tone,
    href: '/safety/#restrictions',
    asOf: new Date(v.checkedAt),
    expiresAt: v.staleAt ?? undefined,
  };
}

function restrictionResolver(kind: RestrictionKind): ModuleResolver {
  return async () => {
    const view = (await loadRestrictionViews(siteConfig, buildNow())).find((v) => v.kind === kind);
    return view ? buildRestrictionStatus(view) : null;
  };
}

// Always rendered: their quiet state is still informative (handoff's own
// "Visibility rules"). `university`/`next_meeting` weren't explicitly
// classified in the handoff's Always/Conditional split -- both follow the
// SAME "a real 'nothing scheduled' is still worth a line" reasoning
// events_today/weather were given, so they're grouped here too, disclosed
// rather than silently assumed.
const ALWAYS_RENDERED = new Set(['weather', 'events_today', 'next_meeting', 'university', 'fire_restrictions', 'water_restrictions']);

interface ModuleDef {
  resolve: ModuleResolver;
  /** Real capability check derived from siteConfig -- NOT a hand-written
   *  matrix (see this file's own module docstring for why). Only checked
   *  for ALWAYS_RENDERED modules: a conditional module with no real source
   *  configured for a town simply isn't listed in that town's
   *  `statusModules` in the first place, so there's nothing to validate --
   *  but an always-rendered module's quiet state must be a REAL "nothing
   *  right now", never a stand-in for "we never actually checked", so its
   *  presence in the array is a claim this function enforces. */
  hasSource: (cfg: SiteConfig) => boolean;
}

const MODULES: Record<string, ModuleDef> = {
  weather: { resolve: resolveWeather, hasSource: () => true },
  alerts: { resolve: resolveAlerts, hasSource: () => true },
  closures: { resolve: resolveClosures, hasSource: (cfg) => !!cfg.hasClosureWatch },
  traffic: { resolve: resolveTraffic, hasSource: (cfg) => !!cfg.trafficSource },
  events_today: { resolve: resolveEventsToday, hasSource: (cfg) => !!cfg.hasEventsSource },
  next_meeting: { resolve: resolveNextMeeting, hasSource: () => true },
  worker_pulse: { resolve: resolveWorkerPulse, hasSource: (cfg) => cfg.hasHeatAdvisory === true },
  university: { resolve: resolveUniversity, hasSource: (cfg) => cfg.university != null },
  // NOT in ALWAYS_RENDERED, deliberately: unlike university/next_meeting
  // (whose real capability is unconditional per town), this module's real
  // capability IS the same hasWhatsOn flag that's false everywhere today --
  // marking it always-rendered would make validateStatusModules() throw
  // the instant it's added to a town's statusModules while the flag is
  // still off, which is exactly the state this module ships in (see Step
  // 3 of the handoff: gated by hasWhatsOn, not absence from this config).
  // hasSource is still real and checked here for documentation parity with
  // every other module, even though only an ALWAYS_RENDERED id actually
  // has it enforced by validateStatusModules().
  whats_on: { resolve: resolveWhatsOn, hasSource: (cfg) => !!cfg.hasWhatsOn },
  // Election 2026 (/vote): not ALWAYS_RENDERED -- null outside the window, rendered as a normal row.
  election: { resolve: resolveElection, hasSource: (cfg) => !!ELECTION_BY_TOWN[cfg.townId]?.enabled },
  fire_restrictions: { resolve: restrictionResolver('fire'), hasSource: (cfg) => !!cfg.restrictions?.fire },
  water_restrictions: { resolve: restrictionResolver('water'), hasSource: (cfg) => !!cfg.restrictions?.water },
};

/** Validates a town's `statusModules` config against real capability --
 *  throws (fails the build loudly) rather than silently degrading, per the
 *  handoff's own two explicit rules: an unknown id is always an error, and
 *  an ALWAYS_RENDERED module configured for a town with no real source
 *  behind it is also an error (this is the "regression made impossible"
 *  check the corrected Broomfield lineup asked for). Exported separately
 *  from getCityStatus() so a unit test can call it without a live DB. */
export function validateStatusModules(cfg: SiteConfig): void {
  for (const id of cfg.statusModules ?? []) {
    const def = MODULES[id];
    if (!def) {
      throw new Error(`CityStatus: unknown module id "${id}" in ${cfg.townId}'s statusModules`);
    }
    if (ALWAYS_RENDERED.has(id) && !def.hasSource(cfg)) {
      throw new Error(
        `CityStatus: "${id}" is an always-rendered module (its quiet state must be a real ` +
        `signal, not a stand-in for "no source") but ${cfg.townId} has no real source for it. ` +
        `Remove it from statusModules, or add the capability flag it depends on.`);
    }
  }
}

// Conditional (handoff's own "Visibility rules"): rendered only when
// non-quiet. The resolver ALWAYS returns a real module even when quiet
// (see resolveAlerts/resolveClosures/resolveTraffic/resolveWorkerPulse
// above) -- hiding is a RENDERING decision applied here, not baked into
// the resolver, so applyVisibilityRules() has real quiet modules to
// consolidate rather than nothing at all.
const CONDITIONAL = new Set(['alerts', 'closures', 'traffic', 'worker_pulse']);

/** Applies the handoff's "Visibility rules": always-rendered modules pass through untouched; a conditional module is rendered only when
 *  it is not quiet. When every conditional module is quiet nothing replaces them (owner 2026-11-07: no empty messages, a section
 *  without data does not render; the "All clear / No alerts..." line is gone). Exported and pure (no I/O) so it is unit-testable. */
export function applyVisibilityRules(modules: CityStatusModule[]): CityStatusModule[] {
  return modules.filter((m) => !CONDITIONAL.has(m.id) || m.tone !== 'quiet');
}

/** The strip's "Updated 14:05" line -- the OLDEST asOf among the modules
 *  actually rendered (post-applyVisibilityRules, so a hidden quiet module
 *  doesn't drag the timestamp down), never build start time (handoff's
 *  own "Be honest about it" instruction). null when there's nothing
 *  rendered to date at all. */
export function oldestAsOf(modules: CityStatusModule[]): Date | null {
  if (modules.length === 0) return null;
  return modules.reduce((min, m) => (m.asOf < min ? m.asOf : min), modules[0].asOf);
}

/** Resolves every configured module for the current town (siteConfig).
 *  A resolver that throws is caught here and treated as null -- one dead
 *  feed must never break the front page or fail the build (handoff's own
 *  rule; contrast with validateStatusModules() above, which fails the
 *  build for a CONFIG mistake, not a runtime data failure). */
export async function getCityStatus(): Promise<CityStatusModule[]> {
  validateStatusModules(siteConfig);
  const ids = siteConfig.statusModules ?? [];

  const settled = await Promise.all(
    ids.map(async (id) => {
      try {
        return await MODULES[id].resolve();
      } catch {
        return null;
      }
    }),
  );
  return settled.filter((m): m is CityStatusModule => m !== null);
}
