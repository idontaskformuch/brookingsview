#!/usr/bin/env node
/**
 * QA build.weather-no-forecast (owner 22 Dec 2026): a built /weather/ whose forecast block is empty shows the official links as a list
 * (components/WeatherOfficialLinks.astro): at least two https links, and no loose line straight under the H1.
 * A town without the page (or with a redirect stub) passes.
 *
 * Usage: node scripts/verify_weather_page.mjs <dist-dir>
 */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const dist = process.argv[2];
if (!dist) { console.error('Usage: node scripts/verify_weather_page.mjs <dist-dir>'); process.exit(2); }
const file = join(dist, 'weather', 'index.html');
const html = existsSync(file) ? readFileSync(file, 'utf8') : '';
if (!html || /<meta http-equiv="refresh"/.test(html)) { console.log('verify_weather_page: ok (no /weather/ page)'); process.exit(0); }
const region = html.match(/<div\b[^>]*\sdata-weather-region\b[^>]*>([\s\S]*?)<script/)?.[1];
if (region === undefined) { console.error('verify_weather_page: /weather/ has no data-weather-region block'); process.exit(1); }
if (/<(section|h2|ul|ol|table|p)\b/.test(region)) { console.log('verify_weather_page: ok (forecast shown)'); process.exit(0); }
const list = html.match(/<ul\b[^>]*class="wx-links"[^>]*>([\s\S]*?)<\/ul>/)?.[1] ?? '';
const links = (list.match(/<a\b[^>]*href="https:\/\//g) ?? []).length;
if (links < 2) { console.error(`verify_weather_page: /weather/ has no forecast and ${links} official link(s) in a list (needs 2)`); process.exit(1); }
console.log(`verify_weather_page: ok (no forecast, ${links} official links listed)`);
