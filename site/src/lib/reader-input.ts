/** Whether the site takes reader input: comments or poll votes (owner 3 dec (10), D). Today the only place is Worker Pulse
 *  (/workplace-watch/: the comment form for every town with the page, the shift poll for Moreno Valley), so this follows
 *  SiteConfig.hasWorkplaceWatch, the flag that builds that page. /terms/ and /privacy/ show their "Comments and polls"
 *  sections only when this is true. A new comment or poll feature must be added here. */
import type { SiteConfig } from './site-config';

export function hasCommentsOrPolls(c: Pick<SiteConfig, 'hasWorkplaceWatch'>): boolean {
  return Boolean(c.hasWorkplaceWatch);
}
