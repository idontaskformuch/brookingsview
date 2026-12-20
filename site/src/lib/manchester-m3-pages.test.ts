// Manchester M3 page fixes (owner 20 Dec 2026, found in the M2 skeleton build d037f480):
//   QA build.holiday-pages-need-data: /new-year/ ('31 Dec - 2 Jan' and nothing) and /holidays/ (no table) were built for a town with
//     no holiday data, because both were static pages (a static page ignores getStaticPaths).
//   QA build.manchester-titles: /city-hall/ said "Manchester Council Meetings, Summarized" (no summaries, and the City of Manchester is
//     one of ten councils) and /area/ "Councils in Manchester".
// Real configs only.
import { existsSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { ALL_CONFIGS } from './site-config';
import { TOWN_REGISTRY } from './town-registry.mjs';
import { townHasHolidayData } from '../config/holiday-pages/registry';
import { resolvePageMeta } from './page-meta';
import { areaIndexH1 } from './areas';

const cfg = (id: string) => ALL_CONFIGS.find((c) => c.townId === id)!;
const page = (rel: string) => new URL(`../pages/${rel}`, import.meta.url);

describe('holiday pages only for a town with holiday data (QA build.holiday-pages-need-data)', () => {
  it('greater_manchester has none (England has no public-holiday profile, no GM holiday page)', () => {
    expect(townHasHolidayData('greater_manchester')).toBe(false);
  });

  it('every other town keeps its pages', () => {
    for (const id of Object.keys(TOWN_REGISTRY).filter((t) => t !== 'greater_manchester')) {
      expect(townHasHolidayData(id), id).toBe(true);
    }
  });

  it('/holidays/ and /new-year/ are dynamic routes guarded by townHasHolidayData, not static pages', () => {
    expect(existsSync(page('holidays.astro'))).toBe(false);
    expect(existsSync(page('new-year.astro'))).toBe(false);
    for (const f of ['[holidays].astro', '[newyear].astro']) {
      expect(existsSync(page(f)), f).toBe(true);
    }
  });
});

describe('Manchester titles (QA build.manchester-titles)', () => {
  const gm = cfg('greater_manchester');

  it('/city-hall/ is "Greater Manchester council meetings", nothing summarised', () => {
    const m = resolvePageMeta('city-hall', gm);
    expect(m.title).toBe('Greater Manchester council meetings | Manchester View');
    expect(m.h1).toBe('Greater Manchester council meetings');
    expect(`${m.title} ${m.h1}`).not.toMatch(/Summar|Plain Language|City Hall/);
  });

  it('/area/ is "Councils in Greater Manchester"', () => {
    expect(areaIndexH1(gm.areas!, gm.cityName)).toBe('Councils in Greater Manchester');
  });

  it('Glasgow and Chicago are unchanged', () => {
    expect(resolvePageMeta('city-hall', cfg('glasgow')).title).toBe('Glasgow Council Meetings, Summarised | Glasgow Loop');
    const chi = cfg('chicago_il');
    expect(areaIndexH1(chi.areas!, chi.cityName)).toBe('Neighborhoods in Chicago');
    const gl = cfg('glasgow');
    expect(areaIndexH1(gl.areas!, gl.cityName)).toBe('Your council in Glasgow');
  });
});
