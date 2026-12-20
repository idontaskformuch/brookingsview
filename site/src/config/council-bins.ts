/** Council bin-day finders: one link per council, never fetched (A7, D10; www.glasgow.gov.uk is behind a Cloudflare challenge,
 *  CLAUDE.md 13). Shared by the area hubs (SiteConfig.areas) and the holiday pages, so the two can never name different pages. */
export interface BinFinder { name: string; url: string }

export const GLASGOW_CITY_BINS: BinFinder = { name: 'Glasgow City Council: bin collection days', url: 'https://www.glasgow.gov.uk/article/1524/Bin-Collection-Days' };

/** Greater Manchester (M2, 20 Dec 2026): the recon's bin-day links (specs/multi-authority-a8-recon.md section 1, found by search,
 *  never fetched). Bury and Oldham are the councils' bins hub pages, not the finder itself. The owner checks each one by hand in the
 *  M8 preview (owner 20 Dec, answer 6) before launch. */
export const GM_BINS: Record<string, BinFinder> = {
  bolton: { name: 'Bolton Council: next bin collection', url: 'https://www.bolton.gov.uk/next-bin-collection' },
  bury: { name: 'Bury Council: recycling and bins', url: 'https://www.bury.gov.uk/recycling' },
  manchester: { name: 'Manchester City Council: bin collections', url: 'https://www.manchester.gov.uk/bincollections' },
  oldham: { name: 'Oldham Council: bins and waste', url: 'https://www.oldham.gov.uk/waste' },
  rochdale: { name: 'Rochdale Borough Council: bins collected', url: 'https://www.rochdale.gov.uk/bins-recycling/bins-collected' },
  salford: { name: 'Salford City Council: bin collection days', url: 'https://www.salford.gov.uk/bins-and-recycling/bin-collection-days' },
  stockport: { name: 'Stockport Council: find your collection day', url: 'https://www.stockport.gov.uk/find-your-collection-day' },
  tameside: { name: 'Tameside Council: bin collections', url: 'https://www.tameside.gov.uk/collections' },
  trafford: { name: 'Trafford Council: bin collections', url: 'https://www.trafford.gov.uk/bincollections' },
  wigan: { name: 'Wigan Council: my bin collection', url: 'https://www.wigan.gov.uk/Resident/Bins-Recycling/My-Bin-Collection/index.aspx' },
};
