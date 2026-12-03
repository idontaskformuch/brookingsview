/** The `/s/<slug>/` path for a story. Use this (not a hand-built template) everywhere a story link, canonical URL,
 *  sitemap loc or RSS link is built.
 *
 *  The old Swedish-prefix translation (vardagsmiddag- -> recipe- and three more) is gone with the content track
 *  (owner 3 dec (10), A1): those stories are never built, and the Worker answers 410 for every such prefix
 *  (RETIRED_STORY_PREFIXES in server/_shared.ts). Every slug that is built is its own public path. */
export function storyHref(slug: string): string {
  return `/s/${slug}/`;
}
