import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ALL_CONFIGS } from '../site-config';

/** standards.md: "Städer får inte ha kodvägar i layouten". Layout code (the ui library, the standard-layout components and
 *  their pure rules) may not branch on which town or country it is; differences live in site.config / country profiles. */
const SRC = join(__dirname, '..', '..');
const LAYOUT_DIRS = ['components/ui', 'components/tonight', 'components/meetings', 'components/evening', 'components/events', 'components/rail', 'components/help'];
const LAYOUT_FILES = ['components/SectionNav.astro', 'components/HolidayPage.astro', 'components/HolidayRows.astro', 'components/HolidayRow.astro', 'lib/holiday-view.ts', 'lib/tonight-cards.ts', 'lib/tonight-cards-client.ts', 'lib/ui/ui-helpers.ts', 'lib/ui/ui-html.ts', 'lib/ui/icons.ts', 'lib/event-day-view.ts', 'lib/event-row-facts.ts', 'lib/weather-model.ts', 'lib/weather-html.ts', 'lib/sun-times.ts', 'lib/traffic-hero.ts', 'lib/help-view.ts', 'lib/help-geo.ts', 'lib/help-visibility.ts', 'lib/client/help-page.ts',
  // Fas 1a (2026-11-18): the front page and the town's photo.
  'pages/index.astro', 'components/FrontPageLead.astro', 'components/CityPhoto.astro', 'lib/city-face.ts',
  // Designsystem Fas 1 (2026-11-20): the one event row / card / day group.
  'lib/event-row.ts',
  // Fas 2 (2026-11-19): the rail.
  'components/RailLayout.astro', 'lib/rail.ts', 'config/home-rail.ts',
  // Fas 2 hub (2026-11-19).
  'lib/home-blocks.ts', 'config/home-sections.ts', 'lib/front-page.ts',
  // Designsystem Fas 4 (2026-11-25): the facilities hub.
  'pages/facilities/index.astro', 'lib/facilities-hub.ts', 'config/park-amenities.ts',
  // Designrunda c (2026-12-02): the week matrix.
  'components/facilities/WeekMatrix.astro', 'lib/facilities-week.ts', 'lib/client/facilities-week.ts',
  // Designrunda d (2026-12-03): meeting weeks, rows and the archive.
  'components/meetings/MeetingRow.astro', 'components/meetings/MeetingsUpcoming.astro', 'lib/meeting-rows.ts',
  // Sports hub (S6, 2026-12-04): /sports/ and /sports/<team>/ for every hub town, config-driven.
  'lib/sports-hub.ts', 'lib/sports-hub-html.ts', 'lib/sports-hub-page.ts', 'pages/sports/[team].astro',
  // Area hubs (A7a, 2026-12-13).
  'lib/areas.ts', 'lib/areas-data.ts', 'pages/area/[slug].astro', 'pages/[area].astro',
  // Council lookup (A7b, 2026-12-13).
  'components/areas/CouncilLookup.astro', 'lib/client/council-lookup.ts'];

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    return statSync(p).isDirectory() ? walk(p) : /\.(astro|ts)$/.test(f) && !/\.test\.ts$/.test(f) ? [p] : [];
  });
}
const files = [...LAYOUT_DIRS.flatMap((d) => walk(join(SRC, d))), ...LAYOUT_FILES.map((f) => join(SRC, f))];
/** Strip comments so prose may mention a town. */
const code = (p: string) => readFileSync(p, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/<!--[\s\S]*?-->/g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');

const BRANCH = /\b(townId|country|siteConfig\.id)\s*(===|!==|==|!=)|\bcase\s+['"](us|gb|[a-z]+_[a-z]{2})['"]\s*:/;
const TOWN_NAMES = new RegExp(`\b(${['Brookings', 'Moreno Valley', 'Broomfield', 'Glasgow'].join('|')})\b`, 'i');

describe('standard layouts have no town/country code paths', () => {
  it('scans a meaningful set of files', () => {
    expect(files.length).toBeGreaterThan(25);
  });
  it('no file branches on townId / country', () => {
    const hits = files.filter((p) => BRANCH.test(code(p))).map((p) => relative(SRC, p));
    expect(hits).toEqual([]);
  });
  it('no layout file names a town in code', () => {
    const hits = files.filter((p) => TOWN_NAMES.test(code(p))).map((p) => relative(SRC, p));
    expect(hits).toEqual([]);
  });
  it('every town config provides what the layouts read (timezone, country, name)', () => {
    for (const c of ALL_CONFIGS) {
      expect(c.timezone, c.townId).toBeTruthy();
      expect(c.country, c.townId).toBeTruthy();
    }
  });
});
