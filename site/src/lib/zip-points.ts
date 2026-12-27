/** A point for each ZIP code of a town, for the ZIP box on /help/ (siteConfig.help.zipSearch). Written into the page, so the visitor's ZIP code is
 *  never sent anywhere. */
import chicago from '../data/zip-points/chicago_il.json';

const POINTS: Record<string, Record<string, number[]>> = { chicago_il: chicago.points };
export const zipPointsFor = (townId: string): Record<string, number[]> | null => POINTS[townId] ?? null;
