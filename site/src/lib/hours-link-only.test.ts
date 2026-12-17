import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { applyHoursLinkOnly, hoursLinkOnlySlugs } from './hours-link-only';

// Owner order 2026-11-25 punkt 3. The rows are brookings_sd places 107 and 238 as they stood in the live DB that day.
const mccrory = {
  slug: 'mccrory-gardens',
  hours_text: 'Summer: Sun–Sat 10am–7pm (last admission 6:30pm); Fall/Winter: Mon–Fri 10am–5pm (last admission 4:30pm). Extended hours for special events and holiday shopping.',
  hours_structured: null,
  source_url: 'https://www.sdstate.edu/mccrory-gardens/plan-your-visit-mccrory',
  website: 'https://www.sdstate.edu/mccrory-gardens',
};
const museum = {
  slug: 'childrens-museum-of-south-dakota',
  hours_text: "Open 10 a.m.-5 p.m.; see the museum's Hours + Admission page for which days.",
  hours_structured: null,
  source_url: 'https://prairieplay.org/hours-admission/',
  website: 'https://prairieplay.org/',
};

// Owner order 2026-12-01 (issue #21): brookings_sd places 219 and 220 as they stand in the live DB that day (hours_structured
// set; shortened here to a marker, the field the test changes is only whether it is null).
const artMuseum = {
  slug: 'south-dakota-art-museum',
  hours_text: 'Mon-Fri 10 a.m.-5 p.m.; Sat 10 a.m.-4 p.m.; Sun noon-4 p.m. Closed Sundays January-March and on all state holidays.',
  hours_structured: { present: true },
  source_url: 'https://www.sdstate.edu/south-dakota-art-museum/visit-sdam',
  website: 'https://www.sdstate.edu/south-dakota-art-museum',
};
const agMuseum = {
  slug: 'south-dakota-agricultural-heritage-museum',
  hours_text: 'Mon-Sat 10 a.m.-5 p.m.; Sun 1-5 p.m. Closed Sundays January-March.',
  hours_structured: { present: true },
  source_url: 'https://sdstate.edu/south-dakota-agricultural-heritage-museum/visit-ag-museum',
  website: 'https://www.sdstate.edu/south-dakota-agricultural-heritage-museum',
};

// broomfield_co place 163 as it stands in the live DB 2026-12-17 (hours_structured shortened to a marker).
const usps = {
  slug: 'usps-broomfield',
  hours_text: 'Mon-Fri 8am-6pm, Sat 9am-1pm',
  hours_structured: { present: true },
  source_url: 'https://tools.usps.com/locations/details/1356062',
  website: 'https://www.usps.com',
};

describe('applyHoursLinkOnly', () => {
  it('drops our own hours (text and structure, so no open/closed pill) for both SDSU museums and links to their visit pages', () => {
    const art = applyHoursLinkOnly('brookings_sd', artMuseum);
    expect([art.hours_text, art.hours_structured]).toEqual([null, null]);
    expect(art.hours_link).toEqual({ label: "Hours on the South Dakota Art Museum's website", url: artMuseum.source_url });
    const ag = applyHoursLinkOnly('brookings_sd', agMuseum);
    expect([ag.hours_text, ag.hours_structured]).toEqual([null, null]);
    expect(ag.hours_link).toEqual({ label: "Hours on the Agricultural Heritage Museum's website", url: agMuseum.source_url });
    expect(hoursLinkOnlySlugs('brookings_sd')).toEqual(expect.arrayContaining([artMuseum.slug, agMuseum.slug]));
  });

  it('drops our own wording for McCrory Gardens and links to its plan-your-visit page', () => {
    const f = applyHoursLinkOnly('brookings_sd', mccrory);
    expect(f.hours_text).toBeNull();
    expect(f.hours_structured).toBeNull();
    expect(f.hours_link).toEqual({ label: "Hours on McCrory Gardens' website", url: mccrory.source_url });
  });

  it("drops our own wording for the Children's Museum and links to its Hours + Admission page", () => {
    const f = applyHoursLinkOnly('brookings_sd', museum);
    expect(f.hours_text).toBeNull();
    expect(f.hours_link).toEqual({ label: "Hours on the Children's Museum's website", url: museum.source_url });
  });

  it('falls back to the website when the row has no source_url (row 107 with source_url the only changed field)', () => {
    expect(applyHoursLinkOnly('brookings_sd', { ...mccrory, source_url: null }).hours_link?.url).toBe(mccrory.website);
  });

  it('leaves every other row, and the same slug in another town, unchanged', () => {
    const other = { ...mccrory, slug: 'rotary-park', hours_text: 'Sunrise to 11:00 p.m.' }; // rotary-park's catalog text, 2026-11-25
    expect(applyHoursLinkOnly('brookings_sd', other)).toEqual({ ...other, hours_link: null });
    expect(applyHoursLinkOnly('broomfield_co', mccrory)).toEqual({ ...mccrory, hours_link: null });
    expect(applyHoursLinkOnly('glasgow', usps)).toEqual({ ...usps, hours_link: null });
  });

  it('USPS Broomfield (owner 2026-12-17): no hours of our own, the link goes to its USPS location page, not usps.com', () => {
    const f = applyHoursLinkOnly('broomfield_co', usps);
    expect([f.hours_text, f.hours_structured]).toEqual([null, null]);
    expect(f.hours_link).toEqual({ label: 'Hours on the USPS location page', url: 'https://tools.usps.com/locations/details/1356062' });
    expect(hoursLinkOnlySlugs('broomfield_co')).toEqual(['usps-broomfield', 'usps-broomfield-eagle-view']);
  });

  it('is applied by both facility loaders and both place_hours readers in lib/db.ts', () => {
    const src = readFileSync(fileURLToPath(new URL('./db.ts', import.meta.url)), 'utf-8');
    const body = (fn: string) => src.slice(src.indexOf(`export async function ${fn}(`)).split('\n}\n')[0];
    for (const fn of ['getFacilities', 'getFacilityBySlug']) expect(body(fn), fn).toContain('applyHoursLinkOnly(TOWN_ID');
    // getPlaceHours reads its per-build loader hoursByPlace (A6 1b): the filter must be in that query.
    const loader = (name: string) => src.slice(src.indexOf(`const ${name} = perBuild(`)).split('\n});\n')[0];
    expect(body('getPlaceHours'), 'getPlaceHours').toContain('hoursByPlace()');
    for (const [fn, sqlText] of [['getAllPlaceHoursForTown', body('getAllPlaceHoursForTown')], ['hoursByPlace', loader('hoursByPlace')]]) {
      expect(sqlText, fn).toContain('hoursLinkOnlySlugs(TOWN_ID)');
    }
  });
});
