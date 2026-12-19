/** Every /this-week/<week>/ page's props, built once per build: this-week/[week].astro builds one page per entry, and
 *  this-week/index.astro renders the current week's entry at the rolling /this-week/ URL (F18, owner 2026-11-13). */
import {
  getAllWeeklyStories, getStoriesForWeekly, getAllArtsEvents, getAllProjectUpdatesForWeekly,
  getSeasonGames, getRegionalSports, getWorthKnowingCandidatesInRange, getPortalEventStories,
} from './db';
import type { Story } from './db';
import {
  weekInfoForInstant, currentWeekInfo, previousWeekInfo, buildWeekDays, selectWeeklyLead,
  recentWeekSlugs, type WeekInfo, type DayBucket,
} from './this-week';
import { siteConfig } from './site-config';
import { sportTerms } from './sport-strings';
import { countWeekItems, isThinWeek } from './week-count.mjs';
import { sportsHref } from './sections';
import { getTicketmasterEventsForTown } from './ticketmaster';
import { ticketmasterForTown } from './events-town-view';
import { buildNow } from './build-clock.mjs';

export interface ThisWeekProps {
  week: WeekInfo; days: DayBucket[]; lead: Story | null;
  weeklyStory: Story | null; prevWeek: WeekInfo | null;
  isCurrent: boolean; isRecent: boolean; isThin: boolean;
}

let pages: Promise<ThisWeekProps[]> | null = null;

/** One entry per week that gets a page (see this-week/[week].astro's docstring for which weeks). */
export function getThisWeekPages(): Promise<ThisWeekProps[]> {
  pages ??= loadThisWeekPages();
  return pages;
}

/** The current week's entry; [week].astro always builds it. */
export async function getCurrentThisWeekPage(): Promise<ThisWeekProps> {
  return (await getThisWeekPages()).find((p) => p.isCurrent)!;
}

async function loadThisWeekPages(): Promise<ThisWeekProps[]> {
  const university = siteConfig.university;
  const [weeklyStories, eventStories, meetingStories, artsEvents, projectUpdates, games, regionalGames, ticketmasterAll] =
    await Promise.all([
      getAllWeeklyStories(),
      getStoriesForWeekly(['event']),
      getStoriesForWeekly(['meeting', 'meeting_followup']),
      university?.artsCalendar ? getAllArtsEvents() : Promise.resolve([]),
      getAllProjectUpdatesForWeekly(),
      university?.seasonGames ? getSeasonGames() : Promise.resolve([]),
      university?.seasonGames ? Promise.resolve([]) : getRegionalSports(),
      // The same listings as What's On (one fetch per build, cached), sport included; the town's rule filters below (owner 2026-11-26).
      getTicketmasterEventsForTown(siteConfig, { includeSports: true }),
    ]);
  const ticketmaster = ticketmasterForTown(ticketmasterAll, buildNow());
  // City Data Portal listings (owner 19 Dec 2026): rows only, like Ticketmaster never in the week's count (the sitemap filter's
  // lib/week-count.mjs reads stories only), so the count below and the sitemap cannot disagree.
  const portalStories = await getPortalEventStories();
  const town = { cityName: siteConfig.cityName, townId: siteConfig.townId, townCenter: siteConfig.townCenter };

  const weekInfos = new Map<string, WeekInfo>();
  const weeklyBySlug = new Map<string, Story>();
  for (const s of weeklyStories) {
    if (!s.occurs_at) continue;
    const info = weekInfoForInstant(new Date(s.occurs_at), siteConfig.timezone);
    weekInfos.set(info.slug, info);
    weeklyBySlug.set(info.slug, s);
  }
  const current = currentWeekInfo(siteConfig.timezone);
  weekInfos.set(current.slug, current); // "week ahead" -- real data, narrative may not exist yet
  const recentSlugs = recentWeekSlugs(weekInfos.keys(), undefined, current.slug);
  // Same count the sitemap filter uses (lib/week-count.mjs), so a week's noindex and its sitemap entry cannot disagree.
  const weekCounts = countWeekItems({
    stories: [...eventStories, ...meetingStories], artsEvents, projectUpdates,
    gameStarts: games.map((g) => g.starts_at), regionalGameDates: regionalGames.map((g) => g.game_date),
  }, siteConfig.timezone, siteConfig.meetingsHaveTime);

  return Promise.all([...weekInfos.values()].map(async (week) => {
    const days = buildWeekDays(week, siteConfig.timezone, {
      eventStories: [...eventStories, ...portalStories], meetingStories, artsEvents, projectUpdates, games, regionalGames, exhibitionLabel: sportTerms(siteConfig.country).exhibition,
      meetingsHaveTime: siteConfig.meetingsHaveTime, sportsHref: sportsHref(siteConfig), ticketmaster, town,
    });
    const leadCandidates = await getWorthKnowingCandidatesInRange(week.start, week.end);
    const prev = previousWeekInfo(week, siteConfig.timezone);
    return {
      week, days, lead: selectWeeklyLead(leadCandidates),
      weeklyStory: weeklyBySlug.get(week.slug) ?? null,
      prevWeek: weekInfos.has(prev.slug) ? prev : null,
      isCurrent: week.slug === current.slug,
      isRecent: recentSlugs.has(week.slug),
      isThin: isThinWeek(weekCounts.get(week.slug) ?? 0),
    };
  }));
}
