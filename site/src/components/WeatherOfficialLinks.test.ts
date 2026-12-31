import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { findIntroText } from '../../../scripts/content_first.mjs';
import { ALL_CONFIGS } from '../lib/site-config';
import { isSectionBuilt } from '../lib/sections';
import { countryProfile, weatherOfficialLink } from '../lib/country-profile';
import { viewFor, weatherRegionHtml } from '../lib/weather-html';
import WeatherOfficialLinks from './WeatherOfficialLinks.astro';

/** QA build.weather-no-forecast (owner 22 Dec 2026), every town that has /weather/. */
const TOWNS = ALL_CONFIGS.filter((c) => isSectionBuilt('weather', c));
async function render(c: (typeof TOWNS)[number], hasForecast: boolean, hasAlerts = false) {
  const { authority } = countryProfile(c.country).weather;
  const officialLink = weatherOfficialLink(c.country, c.nation);
  const container = await AstroContainer.create();
  const html = await container.renderToString(WeatherOfficialLinks, { props: { hasForecast, hasAlerts, authority, official: officialLink } });
  return { html, authority, officialLink };
}
const page = (region: string, links: string) => `<main><header class="wx-head"><h1>Weather</h1><p class="wx-meta">National Weather Service</p></header><div data-weather-region>${region}</div>${links}</main>`;

describe('/weather/ official links', () => {
  it('covers the towns with the page', () => {
    expect(TOWNS.map((c) => c.townId).sort()).toEqual(['brookings_sd', 'broomfield_co', 'chicago_il', 'glasgow', 'greater_manchester', 'moreno_valley_ca']);
  });

  it.each(TOWNS.map((c) => [c.townId, c] as const))('%s: an empty forecast gives no weather block, and the links are a list, also with an alert in force', async (_id, c) => {
    const p = countryProfile(c.country);
    const now = new Date('2026-12-31T12:00:00Z');
    const region = weatherRegionHtml(viewFor({ periods: [], hourly: [], fetchedAt: null }, {
      unit: p.temperatureUnit, lat: c.townCenter.lat, lon: c.townCenter.lon, tz: c.timezone, country: c.country, yesterday: null }, now, true));
    expect(region).toBeFalsy();
    for (const alerts of [false, true]) {
      const { html, authority, officialLink } = await render(c, false, alerts);
      expect(html).toMatch(/<ul class="wx-links"/);
      expect(html).toContain(`href="${authority.url}"`);
      expect(html).toContain(`href="${officialLink.url}"`);
      expect(html).not.toContain('<p');
      expect(findIntroText(page('', html), '/weather/')).toEqual([]);
    }
  });

  it.each(TOWNS.map((c) => [c.townId, c] as const))('%s: with a forecast the line under it is as before, and gone while an alert is in force', async (_id, c) => {
    const { html, officialLink } = await render(c, true);
    expect(html).toContain('class="wx-note"');
    expect(html).toContain(`href="${officialLink.url}"`);
    expect(html).not.toContain('wx-links');
    expect((await render(c, true, true)).html).not.toContain('<a');
  });

  // The real NWS answer for Chicago, 23 Dec 2026 11:10Z, read through PoliteFetcher (scrapers/parsers/noaa.py). With it the page shows the
  // forecast; the same town without it is the case above.
  it('chicago_il with its first forecast: hero, hours and days in Fahrenheit, no list of links', async () => {
    const c = TOWNS.find((t) => t.townId === 'chicago_il')!;
    const snap = JSON.parse(readFileSync(new URL('../../../tests/fixtures/weather_chicago_2026-12-23.json', import.meta.url), 'utf8'));
    const region = weatherRegionHtml(viewFor({ periods: snap.periods, hourly: snap.hourly, fetchedAt: snap.fetched_at }, {
      unit: 'F', lat: c.townCenter.lat, lon: c.townCenter.lon, tz: c.timezone, country: c.country, yesterday: null }, new Date('2026-12-23T18:00:00Z'), true));
    expect(region).toContain('58');
    expect(region).toMatch(/Rain Showers/i);
    expect(region).toMatch(/<(section|h2|ul|ol)\b/);
    expect((await render(c, true)).html).not.toContain('wx-links');
  });
});
