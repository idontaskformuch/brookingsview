/** Answer pages per town (Fas 3). A town without pages has no /how-do-i/ hub and no answer routes. */
import type { AnswerPage } from './types';
import { withSeason } from '../../lib/season-label';
import { MORENO_VALLEY_ANSWERS } from './moreno_valley_ca';
import { BROOKINGS_ANSWERS } from './brookings_sd';
import { BROOMFIELD_ANSWERS } from './broomfield_co';

export const CITY_ANSWERS: Record<string, AnswerPage[]> = {
  moreno_valley_ca: MORENO_VALLEY_ANSWERS,
  brookings_sd: BROOKINGS_ANSWERS,
  broomfield_co: BROOMFIELD_ANSWERS,
};

/** The town's pages; drafts only when `withDrafts` (PREVIEW_DRAFTS=1 locally). */
export function answerPagesFor(townId: string, withDrafts = false): AnswerPage[] {
  // A seasonal page's `{season}` is filled here, so every reader (route, /how-do-i/, front page) gets the same words.
  return (CITY_ANSWERS[townId] ?? []).filter((p) => withDrafts || !p.draft).map(withSeason);
}
