/** The one place that decides whether a website from OpenStreetMap is linked (owner 26 Dec 2026: Dugan's old domain led to a gambling page).
 *  Fail closed: a link nobody has checked is not shown; the row stays.
 *   1. the owner's own removals and replacements (config/osm-links.json), whatever OpenStreetMap says;
 *   2. a snapshot whose links the weekly read has checked (`link_checked`; scrapers/link_check.py keeps only those that may be shown);
 *   3. an older snapshot: only the links that passed on 26 Dec 2026, unchanged since. */
import links from '../config/osm-links.json';
import type { OverpassElement } from './osm-open-late';

const removed = links.removed as Record<string, string>;
const replaced = links.replaced as Record<string, string>;
const passed = links.passed as Record<string, string>;

/** The link as OpenStreetMap or the owner has it, or undefined. The caller still checks that it is http(s). */
export function osmLink(el: Pick<OverpassElement, 'type' | 'id' | 'tags' | 'link_checked'>): string | undefined {
  const id = `${el.type}/${el.id}`;
  if (removed[id]) return undefined;
  if (replaced[id]) return replaced[id];
  const url = el.tags?.website ?? el.tags?.['contact:website'];
  return url && (el.link_checked || passed[id] === url) ? url : undefined;
}
