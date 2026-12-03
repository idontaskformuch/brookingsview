/** What Month in Review (Moreno Valley) still reads from property_sales. The /home-sales/ pages and their digests are gone
 *  (owner 3 dec (10), A2; the Worker answers 410). */

/** Matches ai_pipeline/home_sales_digest.py's OUTLIER_PRICE_FLOOR (duplicated across languages on purpose). */
export const OUTLIER_PRICE_FLOOR = 150_000;

/** The source name Month in Review cites for the sales sentence. */
export const PROPERTY_SALES_SOURCE_NAME = "Riverside County Assessor's Property Sales Report";

export function isOutlierSale(price: number | null): boolean {
  return price != null && price > 0 && price < OUTLIER_PRICE_FLOOR;
}
