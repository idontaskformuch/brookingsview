/** Which /s/[slug]/ stories should carry noindex,follow -- AdSense "low
 *  value content" remediation, Phase A2/A3. Two independent reasons:
 *
 *   1. The story's source_type is inherently thin/derivative scraped-feed
 *      content -- an individually-formatted civic meeting, event, or
 *      weather alert is redundant against its original source no matter
 *      how well it reads. These stay fully visible and linked from their
 *      list views (/events, /this-week, /city-hall, the homepage) -- only
 *      the standalone permalink is de-indexed.
 *   2. A word-count safety net: ANY story under the threshold gets
 *      noindexed regardless of type, so an unusually thin editorial,
 *      essay, or digest doesn't slip through unnoticed.
 *
 *  Deliberately does NOT cover job listings, traffic incidents, or school
 *  closure notices -- confirmed live (2026-08-29) that none of those exist
 *  as individual permalinks in this codebase (jobs.astro/[category].astro
 *  are tables with no per-job route; traffic.astro and closures.astro are
 *  single live-status pages, not per-incident/per-notice routes) -- there
 *  is nothing to noindex there today.
 *
 *  2026-10-07, AdSense remediation Phase 0: the six generic AI content-
 *  track types (editorials/columns/reviews/recipes -- see db.ts's
 *  CONTENT_TRACK_TYPES) joined this list. Generation stopped and every
 *  other surface (nav, footer, homepage, RSS, related-content) was
 *  unlinked from them, but the existing rows and their /s/[slug]/ pages
 *  stay up per the "keep data, stop rendering" rule -- noindex,follow is
 *  how a page that still legitimately exists (and should still pass link
 *  equity to whatever it links out to) tells Google to drop it from the
 *  index without a 410. Same treatment as a thin meeting/event/alert
 *  permalink, reason 1 above, just for a different kind of thinness
 *  (content-farm perception, not scraped-feed redundancy). */
import type { SourceType, Story } from './db';
import { isAiText, publicBody } from './ai-text';
import { THIN_CONTENT_WORD_THRESHOLD, THIN_FACILITY_MIN_OWN_WORDS } from './constants';
export { THIN_CONTENT_WORD_THRESHOLD, THIN_FACILITY_MIN_OWN_WORDS };

export const THIN_SCRAPED_SOURCE_TYPES: SourceType[] = [
  'meeting', 'meeting_followup', 'event', 'alert',
  'culture_essay', 'editorial', 'vetenskap_kronika', 'kvick_essa', 'media_recension', 'vardagsmiddag',
];

export function countWords(body: string): number {
  return body.split(/\s+/).filter(Boolean).length;
}

let wordCountNoindexTally = 0;
let exitHandlerRegistered = false;

/** Node fires 'exit' once the whole `astro build` process is about to end
 *  -- the only reliable "build finished" hook reachable from here, since a
 *  page component is invoked once per story with no visibility into how
 *  many other stories exist or when the last one renders. Registered at
 *  most once, regardless of how many stories trip the word-count rule. */
function scheduleWordCountSummaryLog(): void {
  if (exitHandlerRegistered) return;
  exitHandlerRegistered = true;
  process.on('exit', () => {
    console.log(`[build] ${wordCountNoindexTally} page(s) noindexed by word-count rule (<${THIN_CONTENT_WORD_THRESHOLD} words)`);
  });
}

/** Test-only escape hatch -- vitest runs many independent test files that
 *  would otherwise share this module's counter state across unrelated
 *  assertions. */
export function resetWordCountNoindexTally(): void {
  wordCountNoindexTally = 0;
  exitHandlerRegistered = false;
}

export function getWordCountNoindexTally(): number {
  return wordCountNoindexTally;
}

/**
 * Whether a story's own page should carry noindex. Only word-count hits
 * NOT already explained by source_type get tallied for the build-time
 * summary -- a thin meeting/event/alert is expected and would just
 * inflate the number with non-actionable hits; an unexpectedly thin
 * editorial, essay, or digest is the real signal this safety net exists
 * to catch.
 *
 * A third, independent reason: published_at === null. "Unpublishing" a row
 * (e.g. scripts/scan_contamination.py's quarantine flow, see
 * NEEDS-HUMAN-REVIEW.md) sets published_at back to NULL, but confirmed live
 * 2026-09-03 that nothing in getStaticPaths gates page generation on it --
 * the page still builds and would otherwise stay fully indexable. This is
 * the ONE signal that actually keeps such a row out of Google once it's
 * already been crawled; the listing/homepage queries in lib/db.ts separately
 * filter `published_at IS NOT NULL` to delink it from the front page,
 * archive, and related-content -- see those queries' own comments. Deliberate
 * `=== null` (not `!story.published_at`, which would also strip a real but
 * falsy-looking value) -- see the `published_at?: string | null` widening
 * below, kept narrow so real Story callers (published_at typed as plain
 * `string`, though nullable at runtime) still satisfy it, while tests that
 * omit the field entirely (published_at undefined) are unaffected.
 */
export function shouldNoindexStory(
  story: Pick<Story, 'source_type' | 'body'> & {
    published_at?: string | null;
    // AI-written text is never printed (lib/ai-text.ts), so the permalink would be an empty shell: noindex it.
    generated_by?: string | null;
    // Recipe SEO handoff: a vardagsmiddag row's real content isn't just
    // `body` -- content/recept/vardagsmiddag.py extracts ingredients and
    // instructions OUT of body into these separate structured arrays (see
    // extract_marked_list()), leaving body as just a short 2-4 sentence
    // intro by design ("Kom till saken" -- get to the point, its own system
    // prompt says). Confirmed live: that intro alone is routinely under
    // 250 words even for a genuinely substantial recipe, which was
    // silently noindexing EVERY recipe permalink via this word-count net --
    // a net built to catch an unexpectedly thin editorial/essay/digest, not
    // to penalize a recipe for keeping its real content in the fields
    // designed for it. Optional and absent for every other source_type, so
    // this has no effect on any story that doesn't carry them.
    ingredients?: string[] | null;
    instructions?: string[] | null;
  },
): boolean {
  const isThinType = THIN_SCRAPED_SOURCE_TYPES.includes(story.source_type);
  const structuredText = [...(story.ingredients ?? []), ...(story.instructions ?? [])].join(' ');
  // University digest (owner 2026-10-23): the model writes only a short introduction; the week's events are listed
  // below it by the page itself (/s/university-digest-*), so the stored body is short by design.
  const listIsRenderedByThePage = story.source_type === 'university_digest';
  // Substance is the text the page prints (publicBody: nothing for a model-written row), not the stored body.
  const isThinByWordCount = !listIsRenderedByThePage && countWords(`${publicBody(story)} ${structuredText}`) < THIN_CONTENT_WORD_THRESHOLD;
  const isUnpublished = story.published_at === null;
  // A model-written row is noindexed for that reason (isAiText below), so it is no "unexpectedly thin" signal for the tally.
  if (isThinByWordCount && !isThinType && !isAiText(story)) {
    wordCountNoindexTally += 1;
    scheduleWordCountSummaryLog();
  }
  return isThinType || isThinByWordCount || isUnpublished || isAiText(story);
}

/** A Chicago Public Library branch page is not text-thin when it lists the branch's own upcoming events AND has its hours AND its
 *  street address (owner 19 Dec 2026, option (a)): the page then answers "when is it open, where is it, what is on there" from the
 *  source's own data, though the branch has no description or services of its own. Only cpl_portal places (Data Portal branches);
 *  every other facility keeps THIN_FACILITY_MIN_OWN_WORDS alone. The sitemap follows the built page (lib/index-decision.mjs); the
 *  database mirror in astro.config.mjs stays the stricter fallback for an URL with no built page. */
export function cplBranchListedEnough(f: { verificationMethod: string | null; listings: number; hasHours: boolean; hasStreetAddress: boolean }): boolean {
  return f.verificationMethod === 'cpl_portal' && f.listings > 0 && f.hasHours && f.hasStreetAddress;
}
