/** The launched towns whose "This week" photos for the season now, or 30 days ahead, are fewer than the 60-day rule needs. Prints JSON;
 *  scripts/check_season_images.py turns each row into an issue. A build never stops on it (lib/city-face.ts neutralWeekImage). */
import { THIS_WEEK_IMAGES } from '../src/config/this-week-images';
import { ALL_CONFIGS } from '../src/lib/site-config';
import { seasonPoolSizes, MIN_POOL_SIZE_FOR_60_DAY_RULE } from '../src/lib/this-week-images';
import { SEASON_POOL_SHIFT_WARNING_DAYS } from '../src/lib/constants';
import { localDateParts } from '../src/lib/events';
import { buildNow } from '../src/lib/build-clock.mjs';

const launched = ALL_CONFIGS.filter((c) => !c.noindexSite);
const gaps = launched.flatMap((c) => {
  const today = localDateParts(buildNow(), c.timezone);
  return seasonPoolSizes(THIS_WEEK_IMAGES, c.townId, today.m, today.d, SEASON_POOL_SHIFT_WARNING_DAYS)
    .filter((s) => s.poolSize < MIN_POOL_SIZE_FOR_60_DAY_RULE)
    .map((s) => ({ town: c.townId, season: s.season, have: s.poolSize, need: MIN_POOL_SIZE_FOR_60_DAY_RULE }));
});
console.log(JSON.stringify({ towns: launched.map((c) => c.townId), gaps }));
