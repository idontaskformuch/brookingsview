/** Chicago's 77 community areas as AreaRecords (A9 C1; decisions C-1, C-3, C-5, C-6 in .claude/specs/chicago-a9-plan.md).
 *  Data: data/area-boundaries/chicago_il.json, made by scripts/build_chicago_areas.py from the City of Chicago Data Portal
 *  (Boundaries - Community Areas, igwz-8jzy). Aliases (C-3): data/area-aliases/chicago_il.json, every alias with a cited source;
 *  they appear in the area's title (at most ALIAS_TITLE_MAX) and first line (all), never as pages. The site config (C2) takes its `areas.list` from here. */
import boundaries from '../data/area-boundaries/chicago_il.json';
import aliasFile from '../data/area-aliases/chicago_il.json';
import type { AreaRecord } from './site-config';
import type { AreaFeatureCollection } from './client/area-lookup-us';

export const CHICAGO_AUTHORITY_ID = 'chi_city';
export const CHICAGO_COUNCIL = 'the City of Chicago';

export interface AreaAlias {
  /** what residents call it: 'Wicker Park' */
  name: string;
  /** where the alias -> area link is published (a URL or a dataset id with its date); required */
  source: string;
}

interface BoundaryFeature { properties: { slug: string; name: string; number: number } }

export const chicagoAliases = (aliasFile as { aliases: Record<string, AreaAlias[]> }).aliases;

/** Every community area in the portal's order (area number 1..77). */
export function chicagoAreaRecords(): AreaRecord[] {
  return (boundaries.features as unknown as BoundaryFeature[]).map((f) => ({
    slug: f.properties.slug,
    name: f.properties.name,
    council: CHICAGO_COUNCIL,
    authorityId: CHICAGO_AUTHORITY_ID,
  }));
}

/** The same file as polygons (A9 C3): a venue's area by its coordinates (lib/areas.ts areaOfPlace). */
export function chicagoAreaPolygons(): AreaFeatureCollection {
  return boundaries as unknown as AreaFeatureCollection;
}

/** C-3 (owner 17 Dec, second message): the title carries at most this many aliases; the alias file lists them largest overlap first. */
export const ALIAS_TITLE_MAX = 3;

/** C-3: the first line, every alias: "Near North Side (River North, Streeterville, Old Town, Gold Coast, Rush & Division)". */
export function nameWithAliases(name: string, aliases: readonly AreaAlias[] | undefined, max = Infinity): string {
  const names = (aliases ?? []).slice(0, max).map((a) => a.name);
  return names.length ? `${name} (${names.join(', ')})` : name;
}

/** C-3: the title, the first ALIAS_TITLE_MAX aliases: "Near North Side (River North, Streeterville, Old Town)". */
export function titleWithAliases(name: string, aliases: readonly AreaAlias[] | undefined): string {
  return nameWithAliases(name, aliases, ALIAS_TITLE_MAX);
}
