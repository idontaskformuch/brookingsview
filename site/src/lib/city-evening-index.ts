/** The index decision of a big city's /tonight/ and /this-weekend/ (siteConfig.cityEvenings): the same verdict as the evening layer's pages
 *  (lib/evening-verdict.ts: threshold, inertia, live state, the sitemap file), over the city's own shows (lib/city-days.ts). */
import { indexingForTown } from './evening-verdict';
import type { EveningItem } from './evening-threshold';
import type { EveningEntry } from './evening-items';
import { siteConfig } from './site-config';

export async function cityIndexing(items: EveningItem[], now: Date): Promise<boolean> {
  // indexingForTown reads only start and group of an entry (evening-items.ts toThresholdItems).
  const entries = items as unknown as EveningEntry[];
  const layer = { mode: 'threshold' as const, indexApproved: siteConfig.cityEvenings?.indexApproved };
  return (await indexingForTown({ townId: siteConfig.townId, siteUrl: siteConfig.siteUrl, layer, entries, osm: [], now, tz: siteConfig.timezone })).indexable;
}
