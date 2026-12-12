/** The "Part of an ongoing story" banner on a meeting page (owner 13 Dec 2026): a meeting on more than one project names every
 *  linked project, in the order each was first linked to the meeting (getProjectsForMeetingId in lib/db.ts), at most
 *  MAX_THREAD_PROJECTS. Moreno meeting-2026-08-13-13784 is on three: Edgemont Commerce Center, the Cactus Ave & Indian St
 *  convenience store and Brodiaea Residential Development. */

export const MAX_THREAD_PROJECTS = 3;

export interface ThreadProject { slug: string; title: string }

export interface ThreadBanner {
  lead: string;
  projects: (ThreadProject & { href: string })[];
}

/** Null when the meeting is on no project. `projects` must already be in first-linked order. */
export function threadBanner(projects: readonly ThreadProject[]): ThreadBanner | null {
  const shown = projects.slice(0, MAX_THREAD_PROJECTS);
  if (shown.length === 0) return null;
  return {
    lead: shown.length === 1 ? 'Part of an ongoing story:' : 'Part of ongoing stories:',
    projects: shown.map((p) => ({ ...p, href: `/city-hall/projects/${p.slug}/` })),
  };
}
