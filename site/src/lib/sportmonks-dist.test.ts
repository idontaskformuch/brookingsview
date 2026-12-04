// Owner 2026-12-04 (S6 del A p4): Sportmonks data only in Glasgow's dist. Markers are real: the footer credit text
// (lib/footer-credits.ts) and the source_uid of live sport_events row 255 (Rangers v Dundee United, 2 Dec 2026).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { sportmonksLeaks, sportmonksTowns } from './sportmonks-dist.mjs';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sm-dist-'));
fs.mkdirSync(path.join(root, 'sports'), { recursive: true });
fs.writeFileSync(path.join(root, 'index.html'), '<footer><p>Data provided by Sportmonks</p></footer>');
fs.writeFileSync(path.join(root, 'sports', 'data.json'), '{"uid":"sportmonks:19722729"}');
fs.writeFileSync(path.join(root, 'about.html'), '<p>No match data here.</p>');
fs.writeFileSync(path.join(root, 'logo.png'), 'sportmonks'); // binary types are not read
afterAll(() => fs.rmSync(root, { recursive: true, force: true }));

describe('Sportmonks data only in the build of a town with a sportmonks source', () => {
  it('Glasgow is the only owner today (read from configs/*.json)', () => {
    expect(sportmonksTowns()).toEqual(['glasgow']);
  });
  it('fails for every other town: the credit line and a fixture id are found', () => {
    for (const town of ['brookings_sd', 'moreno_valley_ca', 'broomfield_co']) {
      expect(sportmonksLeaks(root, town).map((l) => l.file).sort()).toEqual(['index.html', 'sports/data.json']);
    }
  });
  it('passes for Glasgow, and for another town with a clean dist', () => {
    expect(sportmonksLeaks(root, 'glasgow')).toEqual([]);
    const clean = fs.mkdtempSync(path.join(os.tmpdir(), 'sm-clean-'));
    fs.writeFileSync(path.join(clean, 'index.html'), '<p>Celtic v Rangers</p>');
    expect(sportmonksLeaks(clean, 'brookings_sd')).toEqual([]);
    fs.rmSync(clean, { recursive: true, force: true });
  });
});
