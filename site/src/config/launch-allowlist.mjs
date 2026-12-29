// Launch allowlist (A9 C4, owner 19 Dec 2026, eighteenth message; plan .claude/specs/chicago-a9-plan.md "C4 launch checklist" item 1).
// While a town has a list here, a page NOT on it is noindex in the page itself (layouts/BaseLayout.astro) and stays out of the
// sitemap (astro.config.mjs filter) and out of llms.txt (which follows the sitemap). A page ON the list still has to pass its own
// rules (thin pages, quiet sections, ...): the list only holds pages back, it never makes one indexable.
// A later batch = add its paths here (at most 30 new per deploy: scripts/new-indexable.mjs). Remove the town's entry when every
// page may follow its own rules. Plain .mjs so astro.config.mjs and the pages read the same list (no hand-kept mirror).

/** Batch 1 for Chicago (approved 19 Dec, fifteenth message: the Loop instead of New City): 17 site pages + /area/ + 12 hubs = 30. */
const CHICAGO_BATCH_1 = [
  // 17 site pages
  '/', '/today/', '/events/', '/city-hall/', '/city-hall/archive/', '/traffic/', '/facilities/', '/holidays/', '/new-year/',
  '/about/', '/contact/', '/privacy/', '/cookies/', '/terms/', '/corrections/', '/editorial-policy/', '/how-we-gather-this/',
  // the neighborhoods index
  '/area/',
  // 12 hubs (events shown, then places; the Loop swapped in for New City)
  '/area/rogers-park/', '/area/austin/', '/area/lake-view/', '/area/humboldt-park/', '/area/lincoln-park/', '/area/near-west-side/',
  '/area/west-town/', '/area/logan-square/', '/area/near-north-side/', '/area/west-ridge/', '/area/grand-boulevard/', '/area/loop/',
];

/** After batch 1 (owner 23 Dec 2026): /sports/ (home games by team), /weather/ (NWS forecast), /school-calendar/ (CPS). */
const CHICAGO_ADDED = ['/sports/', '/weather/', '/school-calendar/',
  // Owner 23 Dec 2026: on the list, each with its own switch (site-config.ts chicago_il cityEvenings): the two evening pages are on since
  // 24 Dec (indexApproved), /whats-on/ since 25 Dec (whatsOnIndexApproved).
  '/tonight/', '/this-weekend/', '/whats-on/',
  // Owner 25 Dec 2026; indexable since 26 Dec (warmingCenters.indexApproved).
  '/warming-centers/',
  // Owner 26 Dec 2026, text read before the push.
  '/open-late/',
  // Owner 26 Dec 2026, text read before the push.
  '/live-music/',
  // Owner 26 Dec 2026, text read before the push.
  '/winter-parking-ban/',
  // Owner 26 Dec 2026, text approved.
  '/christmas-tree-recycling/',
  // Owner 26 Dec 2026.
  '/help/',
  // Owner 27 Dec 2026, text approved: the teams with their own page (config/home-teams/chicago_il.ts); noindex by themselves with no game listed.
  '/sports/chicago-bulls/', '/sports/chicago-blackhawks/', '/sports/chicago-fire-fc/', '/sports/chicago-sky/', '/sports/chicago-wolves/',
  // Owner 28 Dec 2026, read live and approved: the sports in the parks (lib/park-sports.ts PARK_SPORTS).
  '/sports/adaptive/', '/sports/pickleball/', '/sports/table-tennis/', '/sports/boxing/', '/sports/archery/',
  // Owner 28 Dec 2026, read live and approved (lib/small-sports-page.ts); curling 29 Dec 2026, its five class times read live.
  '/sports/bowling/', '/sports/roller-derby/', '/sports/curling/',
  // Owner 28 Dec 2026, the whole list read: five more sports in the parks. A sport with no session left is noindex by itself (lib/park-sports-page.ts).
  '/sports/veterans/', '/sports/open-swim/', '/sports/volleyball/', '/sports/badminton/', '/sports/floor-hockey/'];

/** townId -> the pathnames that may be indexable. A town without an entry has no allowlist (every page follows its own rules). */
export const LAUNCH_ALLOWLIST = {
  chicago_il: [...CHICAGO_BATCH_1, ...CHICAGO_ADDED],
  // Manchester M2 skeleton (20 Dec 2026): empty until M10 = nothing may be indexable, on top of the site-wide noindex (L1).
  greater_manchester: [],
};

/** '/area/loop' -> '/area/loop/'; a file path ('/llms.txt') is left alone. */
export function normalizeLaunchPath(pathname) {
  const p = String(pathname || '/');
  if (p.endsWith('/')) return p;
  const last = p.slice(p.lastIndexOf('/') + 1);
  return last.includes('.') ? p : `${p}/`;
}

/** true when the town has no allowlist or the path is on it. */
export function launchAllowed(townId, pathname) {
  const list = LAUNCH_ALLOWLIST[townId];
  if (!list) return true;
  return list.includes(normalizeLaunchPath(pathname));
}
