import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { HOURS_NOTICES, hoursNotice } from './hours-notices';

// Owner 2026-12-17 (specs/broomfield-manual-hours-2026-12-16.md points 2 and 3); slugs are broomfield_co places 177, 173, 155,
// 174, 146, 165 (city offices) and 172 (Depot Museum).
describe('hoursNotice', () => {
  it('the six city offices link to the city notice through 2 Jan 2027, then not', () => {
    for (const slug of ['broomfield-court-services', 'broomfield-health-human-services', 'broomfield-police-department',
      'broomfield-workforce-center', 'library', 'broomfield-recycling-center']) {
      expect(hoursNotice('broomfield_co', slug, '2026-12-17')?.link?.url, slug).toBe('https://www.broomfield.org/CivicAlerts.aspx?AID=3155');
      expect(hoursNotice('broomfield_co', slug, '2027-01-02'), slug).not.toBeNull();
      expect(hoursNotice('broomfield_co', slug, '2027-01-03'), slug).toBeNull();
    }
  });
  it('the Depot Museum note has no dates and no end', () => {
    expect(hoursNotice('broomfield_co', 'broomfield-depot-museum', '2027-06-01')).toEqual({ text: 'Closed on holidays.' });
  });
  it('no line for other places or other towns', () => {
    expect(hoursNotice('broomfield_co', 'flatiron-crossing', '2026-12-17')).toBeNull();
    expect(hoursNotice('brookings_sd', 'library', '2026-12-17')).toBeNull();
    expect(Object.keys(HOURS_NOTICES)).toEqual(['broomfield_co']);
  });
  it('the facility page renders it', () => {
    const page = readFileSync(fileURLToPath(new URL('../pages/facilities/[slug].astro', import.meta.url)), 'utf-8');
    expect(page).toContain('hoursNotice(siteConfig.townId, facility.slug');
    expect(page).toContain('data-hours-notice');
  });
});
