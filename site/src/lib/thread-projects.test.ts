// Owner 13 Dec 2026: a meeting on more than one project names them all, first-linked first, at most three.
// Rows: Moreno meeting-2026-08-13-13784 (meetings.id 13784) is linked by project_updates 46, 47, 48 to projects 14, 1, 15
// (titles verbatim from projects). The four-project case is that meeting plus project 9 (Aquabella, linked by project_updates 25
// to meeting 2192): the ONE changed field is that row's meeting_id, 2192 -> 13784, which makes Aquabella first-linked (25 < 46).
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { MAX_THREAD_PROJECTS, shortProjectName, threadBanner } from './thread-projects';

const EDGEMONT = { slug: 'edgemont-commerce-center', title: 'Edgemont Commerce Center — Change of Zone & Light Industrial Plot Plan' };
const CACTUS = { slug: 'cactus-indian-convenience-store-fueling-car-wash', title: 'Convenience Store, Fueling Station & Car Wash — Cactus Ave & Indian St' };
const BRODIAEA = { slug: 'brodiaea-residential-development', title: 'Brodiaea Residential Development — 134-Lot Subdivision' };
const AQUABELLA = { slug: 'aquabella-tract-map-39549', title: 'Aquabella Specific Plan — Vesting Tentative Tract Map No. 39549' };

describe('threadBanner', () => {
  it('a meeting on no project has no banner', () => {
    expect(threadBanner([])).toBeNull();
  });

  it('one project: the singular lead, as before', () => {
    expect(threadBanner([EDGEMONT])).toEqual({
      lead: 'Part of an ongoing story:',
      projects: [{ ...EDGEMONT, href: '/city-hall/projects/edgemont-commerce-center/', label: EDGEMONT.title }],
    });
  });

  it('meeting 13784: all three projects, in first-linked order, under the plural lead', () => {
    const b = threadBanner([EDGEMONT, CACTUS, BRODIAEA])!;
    expect(b.lead).toBe('Part of ongoing stories:');
    expect(b.projects.map((p) => p.href)).toEqual([
      '/city-hall/projects/edgemont-commerce-center/',
      '/city-hall/projects/cactus-indian-convenience-store-fueling-car-wash/',
      '/city-hall/projects/brodiaea-residential-development/',
    ]);
  });

  it('two or more projects: each link shows the short name, the full title stays on the project (title attribute)', () => {
    // Owner 13 Dec 2026: the three full titles on meeting 13784 wrapped to six lines at 390 px.
    const b = threadBanner([EDGEMONT, CACTUS, BRODIAEA])!;
    expect(b.projects.map((p) => p.label)).toEqual([
      'Edgemont Commerce Center',
      'Convenience Store, Fueling Station & Car Wash',
      'Brodiaea Residential Development',
    ]);
    expect(b.projects.map((p) => p.title)).toEqual([EDGEMONT.title, CACTUS.title, BRODIAEA.title]);
  });

  it('shortProjectName: the part before " — "; a title without one is kept whole', () => {
    expect(shortProjectName(AQUABELLA.title)).toBe('Aquabella Specific Plan');
    // Edgemont's real title with the one changed field: no " — " part.
    expect(shortProjectName('Edgemont Commerce Center')).toBe('Edgemont Commerce Center');
  });

  it('the meeting page renders label as link text and the full title as the title attribute', () => {
    const page = readFileSync(new URL('../pages/s/[slug].astro', import.meta.url), 'utf8');
    expect(page).toContain('title={p.label !== p.title ? p.title : undefined}>{p.label}</a>');
  });

  it('at most three: the latest-linked project is left out', () => {
    expect(MAX_THREAD_PROJECTS).toBe(3);
    expect(threadBanner([AQUABELLA, EDGEMONT, CACTUS, BRODIAEA])!.projects.map((p) => p.slug))
      .toEqual([AQUABELLA.slug, EDGEMONT.slug, CACTUS.slug]);
  });
});

describe('lib/db.ts getProjectsForMeetingId', () => {
  it('reads every project of a meeting, each once, ordered by its first project_updates row', () => {
    const src = readFileSync(new URL('./db.ts', import.meta.url), 'utf8');
    const loader = src.slice(src.indexOf('const projectsByMeeting = perBuild(')).split('\n});\n')[0];
    expect(loader).toContain('MIN(u.id) AS first_link');
    expect(loader).toContain('GROUP BY u.meeting_id, p.id, p.slug, p.title');
    expect(loader).toContain('ORDER BY u.meeting_id, first_link');
    expect(src).not.toContain('getProjectForMeetingId(');
  });
});
