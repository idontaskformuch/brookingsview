/** The "Part of an ongoing story" banner on a meeting page (owner 13 Dec 2026): a meeting on more than one project names every
 *  linked project, in the order each was first linked to the meeting (getProjectsForMeetingId in lib/db.ts), at most
 *  MAX_THREAD_PROJECTS. Moreno meeting-2026-08-13-13784 is on three: Edgemont Commerce Center, the Cactus Ave & Indian St
 *  convenience store and Brodiaea Residential Development. */

export const MAX_THREAD_PROJECTS = 3;

export interface ThreadProject { slug: string; title: string }

export interface ThreadBanner {
  lead: string;
  /** `label` is the link text; `title` (the full project title) goes on the link's title attribute when they differ. */
  projects: (ThreadProject & { href: string; label: string })[];
}

/** The part of a project title before " — " (owner 13 Dec 2026: three full titles wrapped to six lines at 390 px on
 *  meeting 13784). A title without " — " is its own short name. */
export function shortProjectName(title: string): string {
  const i = title.indexOf(' — ');
  return i > 0 ? title.slice(0, i) : title;
}

/** Null when the meeting is on no project. `projects` must already be in first-linked order. */
export function threadBanner(projects: readonly ThreadProject[]): ThreadBanner | null {
  const shown = projects.slice(0, MAX_THREAD_PROJECTS);
  if (shown.length === 0) return null;
  return {
    lead: shown.length === 1 ? 'Part of an ongoing story:' : 'Part of ongoing stories:',
    // One project keeps its full title; two or more show short names, full title in the title attribute.
    projects: shown.map((p) => ({
      ...p,
      href: `/city-hall/projects/${p.slug}/`,
      label: shown.length === 1 ? p.title : shortProjectName(p.title),
    })),
  };
}
