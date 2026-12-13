/** `{season}` in a seasonal answer page's title, H1 and description (lib/seasonal-errands.ts has the why). No imports but a type, so
 *  config/city-answers/index.ts can fill it without an import cycle. */
import type { AnswerPage, SeasonalErrand } from '../config/city-answers/types';

/** "2026–27" for a season over the new year, "2026" within one year. */
export function seasonLabel(s: Pick<SeasonalErrand, 'start' | 'end'>): string {
  const y1 = s.start.slice(0, 4);
  const y2 = s.end.slice(0, 4);
  return y1 === y2 ? y1 : `${y1}–${y2.slice(2)}`;
}

/** Fills `{season}` in a title, H1 or description; text without it is returned unchanged. */
export function fillSeason(text: string, s: SeasonalErrand | undefined): string {
  return s ? text.split('{season}').join(seasonLabel(s)) : text;
}

/** The page with `{season}` filled in its title, H1 and description. */
export function withSeason(page: AnswerPage): AnswerPage {
  const s = page.seasonal;
  if (!s) return page;
  return {
    ...page, h1: fillSeason(page.h1, s),
    ...(page.title ? { title: fillSeason(page.title, s) } : {}),
    ...(page.description ? { description: fillSeason(page.description, s) } : {}),
  };
}
