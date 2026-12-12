/** What Month in Review (Moreno Valley) still reads from property_sales. The /home-sales/ pages and their digests are gone
 *  (owner 3 dec (10), A2; the Worker answers 410). */

import { siteThresholds } from './thresholds.mjs';

/** Matches ai_pipeline/home_sales_digest.py's OUTLIER_PRICE_FLOOR (duplicated across languages on purpose). Market-specific:
 *  configs/<town>.json features.housing_market.outlier_price_floor (lib/thresholds.mjs housing). Read on use, so a town without
 *  housing values builds as long as it never prices a sale. */
export function outlierPriceFloor(): number {
  const h = siteThresholds().housing;
  if (!h) throw new Error('home sales: a sale price to check but no housing_market values in configs/<town>.json (outlier_price_floor)');
  return h.outlierPriceFloor;
}

/** The source name Month in Review cites for the sales sentence. */
export const PROPERTY_SALES_SOURCE_NAME = "Riverside County Assessor's Property Sales Report";

export function isOutlierSale(price: number | null, floor: number = outlierPriceFloor()): boolean {
  return price != null && price > 0 && price < floor;
}
