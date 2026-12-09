import { describe, expect, it } from 'vitest';
import { familyFilter } from './free-family-filter';
import { init } from './client/free-family-filter';
import type { FeedItem } from './events';
import type { Story } from './db';

// /events/free/ Kids & families filter (help-resources Phase 3, owner 2026-12-09). Rows verbatim from the live DB, read 2026-12-09
// (read-only), brookings_sd stories: 4099 Merry & Bright Ornament Workshop, 3493 Teen Snack Club, 4254 Charcuterie 101, 4431 Conducting
// Family History Interviews (all Brookings Public Library), 4355 American Legion Family Pancake Breakfast. A case that changes a field says which.
const item = (id: number, title: string, body: string): FeedItem => ({
  sourceKind: 'story', occurs_at: null,
  story: { id, title, slug: `s-${id}`, body, source_type: 'event', source_url: null, occurs_at: null, published_at: '2026-12-01T12:00:00Z',
    generated_by: 'scraper', byline: null, image_path: null, image_alt: null, rating: null, ingredients: null, instructions: null } as Story,
});
const ORNAMENT = item(4099, 'Merry & Bright Ornament Workshop', 'Paint and glitter come together for an ornament workshop at the library. Participants assemble a merry and bright orname');
const TEEN = item(3493, 'Teen Snack Club', 'Teens receive a bag of international snacks and goodies. Sign-ups begin July 6. Pick up starts July 13 and continues mon');
const CHARCUTERIE = item(4254, 'Charcuterie 101', 'Charcuterie 101 at library.');
const GENEALOGY = item(4431, 'Conducting Family History Interviews', 'Conducting Family History Interviews.');
const PANCAKE = item(4355, 'American Legion Family Pancake Breakfast', 'American Legion Family Pancake Breakfast at 1229 Western Ave, 1229 Western Ave, Brookings, SD, 57006');

describe('familyFilter', () => {
  it('marks the family events with the Kids & family rule; a family history talk is not one', () => {
    expect(familyFilter([ORNAMENT, TEEN, CHARCUTERIE, GENEALOGY, PANCAKE]).family).toEqual([false, true, false, false, true]);
  });
  it('not drawn under the chip minimum: 2 hits', () => {
    expect(familyFilter([ORNAMENT, TEEN, CHARCUTERIE, GENEALOGY, PANCAKE]).show).toBe(false);
  });
  it('drawn with 3 hits among more events (changed: 4099 title "Kids Merry & Bright Ornament Workshop")', () => {
    const kidsOrnament = item(4099, 'Kids Merry & Bright Ornament Workshop', 'Paint and glitter come together for an ornament workshop at the library.');
    expect(familyFilter([kidsOrnament, TEEN, CHARCUTERIE, PANCAKE]).show).toBe(true);
  });
  it('not drawn when every event is a family event (the filter would change nothing), nor with no events', () => {
    const kidsOrnament = item(4099, 'Kids Merry & Bright Ornament Workshop', 'Paint and glitter come together for an ornament workshop at the library.');
    expect(familyFilter([kidsOrnament, TEEN, PANCAKE]).show).toBe(false);
    expect(familyFilter([]).show).toBe(false);
  });
});

/** A minimal document: the chip row and three cells, the middle one not a family event. */
function fakeDoc() {
  const listeners = new Map<object, () => void>();
  const el = (attrs: Record<string, string>) => {
    const a = { ...attrs };
    return {
      hidden: false, dataset: {} as Record<string, string>,
      hasAttribute: (k: string) => k in a, getAttribute: (k: string) => a[k] ?? null, setAttribute: (k: string, v: string) => { a[k] = v; },
      addEventListener: function (_t: string, f: () => void) { listeners.set(this, f); },
    };
  };
  const all = el({}), fam = el({});
  all.dataset.freeChip = ''; fam.dataset.freeChip = 'Kids & families';
  const cells = [el({ 'data-free-cell': '', 'data-family': '' }), el({ 'data-free-cell': '' }), el({ 'data-free-cell': '', 'data-family': '' })];
  const nav = { querySelectorAll: () => [all, fam] };
  const doc = { querySelector: () => nav, querySelectorAll: () => cells } as unknown as Document;
  return { doc, cells, all, fam, click: (b: object) => listeners.get(b)!() };
}

describe('free family filter in the browser', () => {
  it('the chip keeps only the family cells; All brings every cell back', () => {
    const d = fakeDoc();
    init(d.doc, '');
    expect(d.cells.map((c) => c.hidden)).toEqual([false, false, false]);
    d.click(d.fam);
    expect(d.cells.map((c) => c.hidden)).toEqual([false, true, false]);
    expect([d.all.getAttribute('aria-pressed'), d.fam.getAttribute('aria-pressed')]).toEqual(['false', 'true']);
    d.click(d.all);
    expect(d.cells.map((c) => c.hidden)).toEqual([false, false, false]);
  });
  it('opened at #families (the link from /help/), the filter starts on', () => {
    const d = fakeDoc();
    init(d.doc, '#families');
    expect(d.cells.map((c) => c.hidden)).toEqual([false, true, false]);
  });
  it('no chip row on the page: nothing happens', () => {
    expect(() => init({ querySelector: () => null } as unknown as Document, '#families')).not.toThrow();
  });
});
