/** Related links the US holiday pages share (multi-authority A5d). A link to a section page is offered only where the town
 *  builds that section (lib/sections.ts isSectionBuilt), not by a town check. */
import { ALL_CONFIGS } from '../../lib/site-config';
import { isSectionBuilt } from '../../lib/sections';

/** "Road incidents" -> /traffic/, or nothing in a town without a traffic page (Brookings has no traffic source). */
export function roadIncidentsLink(townId: string): { label: string; href: string }[] {
  const config = ALL_CONFIGS.find((c) => c.townId === townId);
  return config && isSectionBuilt('traffic', config) ? [{ label: 'Road incidents', href: '/traffic/' }] : [];
}
