// QA build.gb-christmas-per-town (20 Dec 2026): the UK Christmas page was picked by country, so Manchester's M2 skeleton built
// Glasgow's /christmas/ and /new-year/ (Glasgow City Council closures, bins, ScotRail). Real configs, no hand-written rows.
import { describe, expect, it } from 'vitest';
import { buildChristmasPage } from '../config/holiday-pages/christmas';
import { holidayPageFor } from '../config/holiday-pages/registry';
import { TOWN_REGISTRY } from './town-registry.mjs';

describe('Christmas page per town, never another town\'s (QA build.gb-christmas-per-town)', () => {
  it('greater_manchester (gb, no Christmas data) has no Christmas page, so no Glasgow rows', () => {
    expect(TOWN_REGISTRY.greater_manchester.country).toBe('gb');
    expect(buildChristmasPage('greater_manchester')).toBeNull();
    expect(holidayPageFor('christmas', 'greater_manchester')).toBeNull();
  });

  it('Glasgow keeps its own page', () => {
    const gl = buildChristmasPage('glasgow');
    expect(gl).not.toBeNull();
    expect(JSON.stringify(gl)).toContain('glasgow.gov.uk');
  });

  it('no town other than Glasgow carries a glasgow.gov.uk or glasgowlife.org.uk link on its Christmas page', () => {
    for (const id of Object.keys(TOWN_REGISTRY).filter((t) => t !== 'glasgow')) {
      const page = buildChristmasPage(id);
      expect(JSON.stringify(page ?? {}), id).not.toMatch(/glasgow\.gov\.uk|glasgowlife\.org\.uk/);
    }
  });
});
