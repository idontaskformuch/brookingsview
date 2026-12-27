/** /christmas-tree-recycling/ as a page of its own, and the block on the area pages (Chicago, owner 26 Dec 2026). Resident question: "Where do I
 *  take my Christmas tree, and when?" Sites and dates: the city's page, copied by the owner on 26 Dec 2026 (www.chicago.gov refuses our reader);
 *  areas: scripts/build_chicago_tree_areas.py. Broomfield's page is an answer page (config/city-answers/broomfield_co.ts).
 *
 *  After the last day, as Broomfield's: the page stays, indexable, with the dates it has; the link in the All menu and the footer and the blocks
 *  on other pages go (owner 26 Dec 2026). New dates and sites are entered when the city has them. */
import chicago from '../data/tree-recycling/chicago_il.json';
import type { SeasonalErrand } from '../config/city-answers/types';
import type { WarmingPlace } from './warming-centers';

export interface TreeSite { name: string; address: string; area: string; mulch?: boolean }
export const TREE_PATH = '/christmas-tree-recycling/';

const PAGES: Record<string, { errand: SeasonalErrand; sites: TreeSite[]; checked: string }> = {
  chicago_il: {
    errand: {
      start: '2027-01-09', end: '2027-01-23', linkLabel: 'Christmas tree recycling: drop-off sites',
      source: { name: 'City of Chicago, Holiday Tree Recycling', url: 'https://www.chicago.gov/city/en/sites/chicago-recycles/home/holiday-tree-recycling.html' },
    },
    sites: chicago.sites,
    checked: '2026-12-26',
  },
};

export const treePageFor = (townId: string) => PAGES[townId] ?? null;
export const treeErrandFor = (townId: string): SeasonalErrand | null => PAGES[townId]?.errand ?? null;

/** The link in the All menu and the footer: through the last drop-off day. */
export const treeLinkShown = (townId: string, today: string): boolean => { const p = PAGES[townId]; return !!p && today <= p.errand.end; };

/** A site as a row of components/WarmingPlaces.astro. */
export function treeRow(s: TreeSite, areaName: string | null): WarmingPlace {
  return { name: s.name, href: null, area: areaName, address: s.address, phone: null, hours: s.mulch ? 'Free mulch from January 12' : null, status: null, closed: [] };
}

/** The sites in one area, for its page: through the last day, then none. */
export function treeSitesInArea(townId: string, slug: string, today: string): TreeSite[] {
  const p = PAGES[townId];
  return p && today <= p.errand.end ? p.sites.filter((s) => s.area === slug) : [];
}
