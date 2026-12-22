import { describe, expect, it } from 'vitest';
import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { findIntroText } from '../../../scripts/content_first.mjs';
import { ALL_CONFIGS } from '../lib/site-config';
import { isSectionBuilt } from '../lib/sections';
import { countryProfile } from '../lib/country-profile';
import { viewFor, weatherRegionHtml } from '../lib/weather-html';
import WeatherOfficialLinks from './WeatherOfficialLinks.astro';

/** QA build.weather-no-forecast (owner 22 Dec 2026), every town that has /weather/. */
const TOWNS = ALL_CONFIGS.filter((c) => isSectionBuilt('weather', c));
async function render(c: (typeof TOWNS)[number], hasForecast: boolean, hasAlerts = false) {
  const { authority, officialLink } = countryProfile(c.country).weather;
  const container = await AstroContainer.create();
  const html = await container.renderToString(WeatherOfficialLinks, { props: { hasForecast, hasAlerts, authority, official: officialLink } });
  return { html, authority, officialLink };
}
const page = (region: string, links: string) => `<main><header class="wx-head"><h1>Weather</h1><p class="wx-meta">National Weather Service</p></header><div data-weather-region>${region}</div>${links}</main>`;

describe('/weather/ official links', () => {
  it('covers the four towns with the page', () => {
    expect(TOWNS.map((c) => c.townId).sort()).toEqual(['brookings_sd', 'broomfield_co', 'glasgow', 'moreno_valley_ca']);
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
});
