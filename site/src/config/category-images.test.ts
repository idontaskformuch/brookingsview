import { describe, expect, it } from 'vitest';
import { CATEGORY_IMAGES } from './category-images';
import { THIS_WEEK_IMAGES } from './this-week-images';
import { HOLIDAY_IMAGES } from './holidays';

describe('category image pools', () => {
  it('every photo file belongs to its own town (no borrowing across towns)', () => {
    for (const [town, pools] of Object.entries(CATEGORY_IMAGES)) {
      for (const [category, images] of Object.entries(pools)) {
        if (category === 'movie_review') continue; // shared illustrations, not photos
        for (const img of images ?? []) {
          expect(img.path, `${town}/${category}`).toContain(`/${town}-`);
        }
      }
    }
  });

  it('no file path appears in two pools', () => {
    const seen = new Map<string, string>();
    for (const [town, pools] of Object.entries(CATEGORY_IMAGES)) {
      for (const [category, images] of Object.entries(pools)) {
        if (category === 'movie_review') continue;
        for (const img of images ?? []) {
          expect(seen.has(img.path), `${img.path} in ${town}/${category} and ${seen.get(img.path)}`).toBe(false);
          seen.set(img.path, `${town}/${category}`);
        }
      }
    }
  });

  it('Broomfield has its own pool for each section it renders a hero for', () => {
    for (const category of ['city_hall', 'events', 'jobs', 'traffic', 'workplace_watch', 'weather_alert'] as const) {
      expect(CATEGORY_IMAGES.broomfield_co[category]?.length ?? 0, category).toBeGreaterThanOrEqual(3);
    }
  });

  // Owner 1 Jan 2027: 'Civic buildings in Moreno Valley.' was the Beverly Hills Civic Center. A stock photo's text says what it shows.
  it('no stock photo claims a town, and Moreno Valley has no city hall photo', () => {
    const towns = ['brookings_sd', 'moreno_valley_ca', 'broomfield_co'] as const;
    const stock = [
      ...towns.flatMap((t) => Object.values(CATEGORY_IMAGES[t]).flat()),
      ...THIS_WEEK_IMAGES, ...HOLIDAY_IMAGES,
    ].filter((i) => /Pexels/.test(i!.attributionText ?? '') && /brookings_sd|moreno_valley_ca|broomfield_co/.test(i!.path));
    expect(stock.length).toBeGreaterThan(200);
    for (const i of stock) expect(i!.alt, i!.path).not.toMatch(/Brookings|Moreno|Broomfield|Dakota|California|Colorado|Jackrabbits/);
    expect(CATEGORY_IMAGES.moreno_valley_ca.city_hall).toBeUndefined();
  });
});
