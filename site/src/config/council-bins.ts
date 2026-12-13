/** Council bin-day finders: one link per council, never fetched (A7, D10; www.glasgow.gov.uk is behind a Cloudflare challenge,
 *  CLAUDE.md 13). Shared by the area hubs (SiteConfig.areas) and the holiday pages, so the two can never name different pages. */
export interface BinFinder { name: string; url: string }

export const GLASGOW_CITY_BINS: BinFinder = { name: 'Glasgow City Council: bin collection days', url: 'https://www.glasgow.gov.uk/article/1524/Bin-Collection-Days' };
