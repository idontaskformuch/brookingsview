/** llms.txt "## Neighborhoods" (owner 19 Dec 2026, Chicago launch): the /area/ index and every hub whose own rule makes it indexable
 *  (lib/areas.ts hubIndexDecision), A-Z. llms.txt follows the sitemap (lib/llms-sitemap-filter.mjs), so while the launch allowlist
 *  holds Chicago back only the batch-1 hubs survive the build. Chicago only (areas.lookup 'us-chicago'): the other towns' llms.txt is
 *  unchanged until the owner asks for the same section there. */
import type { AreasConfig } from './site-config';

export interface LlmsAreaHub { slug: string; name: string; indexable: boolean }

export function llmsAreaLines(areas: AreasConfig | undefined, hubs: readonly LlmsAreaHub[], cityName: string, abs: (path: string) => string): string[] {
  if (!areas || areas.lookup !== 'us-chicago') return [];
  const listed = hubs.filter((h) => h.indexable).sort((a, b) => a.name.localeCompare(b.name, 'en'));
  if (listed.length === 0) return [];
  return [
    '', `## ${areas.label}`, '',
    `- [${areas.label}](${abs('/area/')}): Find your neighborhood by ZIP code or location, or pick it from ${cityName}'s ${areas.list.length} community areas.`,
    ...listed.map((h) => `- [${h.name}](${abs(`/area/${h.slug}/`)}): Upcoming events and places in ${h.name}.`),
  ];
}
