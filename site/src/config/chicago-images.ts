/** Chicago's approved photo pools (Wikimedia Commons). Written by scripts/activate_chicago_images.py from the owner-approved
 *  ids in data/chicago_image_candidates.json; every entry carries the photographer, the licence and a link to the Commons page.
 *  Spread into THIS_WEEK_IMAGES (config/this-week-images.ts) and, grouped per category, CATEGORY_IMAGES
 *  (config/category-images.ts). */
import type { ThisWeekImage } from './this-week-images';
import type { ImageCategory, ImageRef } from '../lib/images';

export const CHICAGO_THIS_WEEK_IMAGES: ThisWeekImage[] = [
];

export const CHICAGO_CATEGORY_IMAGES: (ImageRef & { category: ImageCategory })[] = [
];
