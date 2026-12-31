/** Between midnight and the morning's build (owner 31 Dec 2026): at 4:20 AM in Chicago on Dec 31 the header of /today/, /tonight/ and /new-year/ said
 *  "Wednesday, December 30". QA build.town-date. */
import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { applyTownDates, forecastData, townDateLabel } from './client/town-date';
import { forecastLine } from './weather-format';

const TZ = 'America/Chicago';
const BUILD = new Date('2026-12-31T04:58:00Z'); // 10:58 PM on Dec 30, the build that was live
const NIGHT = new Date('2026-12-31T10:20:00Z'); // 4:20 AM on Dec 31
// The form of the stored forecast (National Weather Service); temperatures and words made for the test, only the days matter.
const p = (start: string, is_daytime: boolean, temp: number, short: string) => ({ start, is_daytime, temp, unit: 'F', short, wind: null });
const periods = [
  p('2026-12-30T18:00:00-06:00', false, 21, 'Cloudy'), p('2026-12-31T06:00:00-06:00', true, 30, 'Sunny'),
  p('2026-12-31T18:00:00-06:00', false, 18, 'Clear'), p('2027-01-01T06:00:00-06:00', true, 28, 'Snow'),
];

class El {
  hidden = false;
  constructor(public dataset: Record<string, string>, public textContent: string, private attrs: Record<string, string> = {}) {}
  hasAttribute(k: string) { return k in this.attrs; }
  setAttribute(k: string, v: string) { this.attrs[k] = v; }
  getAttribute(k: string) { return this.attrs[k]; }
}
const page = (dates: El[], lines: El[]) => ({ querySelectorAll: (s: string) => (s === '[data-town-date]' ? dates : lines) }) as unknown as Document;

describe('the header date after midnight', () => {
  it('a page built the evening before says the town\'s present day', () => {
    const head = new El({ townDate: '' }, townDateLabel(BUILD, TZ, 'en-US'));
    expect(head.textContent).toBe('Wednesday, December 30, 2026');
    applyTownDates(page([head], []), BUILD, TZ, 'en-US');
    expect(head.textContent).toBe('Wednesday, December 30, 2026');
    applyTownDates(page([head], []), new Date('2026-12-31T06:00:00Z'), TZ, 'en-US'); // midnight
    expect(head.textContent).toBe('Thursday, December 31, 2026');
    applyTownDates(page([head], []), NIGHT, TZ, 'en-US');
    expect(head.textContent).toBe('Thursday, December 31, 2026');
  });
  it('by the town\'s zone, in every town\'s words', () => {
    const said = (tz: string, locale: string) => { const e = new El({ townDate: '' }, ''); applyTownDates(page([e], []), new Date('2027-01-01T06:30:00Z'), tz, locale); return e.textContent; };
    expect(said('America/Los_Angeles', 'en-US')).toBe('Thursday, December 31, 2026');
    expect(said('America/Denver', 'en-US')).toBe('Thursday, December 31, 2026');
    expect(said('America/Chicago', 'en-US')).toBe('Friday, January 1, 2027');
    expect(said('Europe/London', 'en-GB')).toMatch(/^Friday,? 1 January 2027$/);
  });
  it('/today/\'s own date has no year, and its datetime follows', () => {
    const e = new El({ townDate: 'day' }, 'Wednesday, December 30', { datetime: '2026-12-30' });
    applyTownDates(page([e], []), NIGHT, TZ, 'en-US');
    expect([e.textContent, e.getAttribute('datetime')]).toEqual(['Thursday, December 31', '2026-12-31']);
  });
});

describe('the forecast line after midnight', () => {
  it('names weekdays, and drops the evening that has passed', () => {
    const built = forecastLine(periods, TZ, BUILD);
    expect(built).toBe('Wednesday night: 21°F cloudy. Thursday: 30°F sunny.');
    const line = new El({ forecast: forecastData(periods) }, built);
    applyTownDates(page([], [line]), NIGHT, TZ, 'en-US');
    expect(line.textContent).toBe('Thursday: 30°F sunny. Thursday night: 18°F clear.');
    expect(line.hidden).toBe(false);
  });
  it('the source\'s "Overnight" is the early hours of its day, gone at 6 AM; the day is gone at 6 PM', () => {
    const late = [p('2026-12-31T04:00:00-06:00', false, 28, 'Patchy Fog'), ...periods.slice(1)];
    const at = (iso: string) => forecastLine(late, TZ, new Date(iso));
    expect(at('2026-12-31T10:20:00Z')).toBe('Early Thursday: 28°F patchy fog. Thursday: 30°F sunny.');
    expect(at('2026-12-31T12:00:00Z')).toBe('Thursday: 30°F sunny. Thursday night: 18°F clear.');
    expect(at('2027-01-01T00:00:00Z')).toBe('Thursday night: 18°F clear. Friday: 28°F snow.');
  });
  it('is hidden when every day it has is over, and unread data changes nothing', () => {
    const line = new El({ forecast: forecastData(periods.slice(0, 1)) }, 'Wednesday night: 21°F cloudy.');
    applyTownDates(page([], [line]), NIGHT, TZ, 'en-US');
    expect(line.hidden).toBe(true);
    const broken = new El({ forecast: '{' }, 'x');
    applyTownDates(page([], [broken]), NIGHT, TZ, 'en-US');
    expect(broken.textContent).toBe('x');
  });
});

describe('the pages carry the marks', () => {
  const src = (f: string) => readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');
  it('header, /tonight/ in a town and a city, /today/', () => {
    expect(src('layouts/BaseLayout.astro')).toContain('<div class="dateline"><span data-town-date>');
    expect(src('layouts/BaseLayout.astro')).toContain('applyTownDates(document, new Date(), townTz');
    for (const f of ['components/evening/CityTonight.astro', 'components/town-evening/TownTonight.astro']) {
      expect(src(f)).toContain('<ForecastLine ');
      expect(src(f)).not.toContain('{forecast}');
    }
    expect(src('components/TodayBlock.astro')).toContain('data-forecast={forecastPeriods}');
    expect(src('pages/today.astro').match(/class="today-day"[^>]*data-ends=\{dayEnds\}/g)).toHaveLength(3); // weather, meetings, hours: the build's day only
  });
  it('"Updated ..." is the build\'s date and never follows the day (owner 31 Dec 2026): only the header and /today/\'s date line do', () => {
    const files = (readdirSync(new URL('../', import.meta.url), { recursive: true }) as string[]).map((f) => f.replaceAll('\\', '/')).filter((f) => f.endsWith('.astro'));
    const marked = files.flatMap((f) => src(f).split('\n').filter((l) => /<[^>]*data-town-date/.test(l)).map((l) => [f, l] as const));
    expect(marked.map(([f]) => f).sort()).toEqual(['components/TodayBlock.astro', 'layouts/BaseLayout.astro']);
    for (const [, l] of marked) expect(l).not.toMatch(/updated/i);
  });
});
