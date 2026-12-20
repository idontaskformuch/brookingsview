/** Manchester View's meetings table (M2 skeleton, 20 Dec 2026). No meetings source runs yet: GMCA (the one reachable ModernGov host)
 *  arrives in M7b with its bodies. The ten councils are link-only (site-config areas[].meetingsUrl, never fetched). */
import type { MeetingsTownConfig } from '../../lib/meetings-view';

export const MANCHESTER_MEETINGS: MeetingsTownConfig = {
  bodies: {},
  hidden: [],
  groupRules: [],
  collapsedGroups: [],
  topicLabels: false,
  locale: 'gb',
  comment: null,
  place: { locality: 'Manchester', region: 'England', country: 'GB' },
  authority: 'Greater Manchester Combined Authority',
  portal: null,
  extraLinks: [],
};
