/** Links from OpenStreetMap (owner 26 Dec 2026). Rows: as stored for Chicago that day. QA data.osm-links. */
import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import links from '../config/osm-links.json';
import { osmLink } from './osm-links';

const dugans = { type: 'node', id: 6239083276, tags: { name: "Dugan's", amenity: 'bar', website: 'http://www.dugansonhalsted.com/' } };
const dublins = { type: 'way', id: 210679228, tags: { name: "Dublin's Bar and Grill", amenity: 'restaurant', website: 'https://dublinschicago.com' } };
const theLounge = { type: 'node', id: 12093744774, tags: { name: 'The Lounge', amenity: 'bar', website: 'https://www.nisosprime.com/thelounge' } };
const greenMill = { type: 'node', id: 1370035488, tags: { name: 'Green Mill Cocktail Lounge', amenity: 'bar', website: 'https://www.greenmilljazz.com/' } };

describe('osmLink', () => {
  it("the owner's removals and replacement hold whatever the weekly read says", () => {
    for (const mark of [{}, { link_checked: '2027-01-04' }]) {
      expect(osmLink({ ...dugans, ...mark })).toBeUndefined();
      expect(osmLink({ ...theLounge, ...mark })).toBeUndefined();
      expect(osmLink({ ...dublins, ...mark })).toBe('https://dublinsbarchicago.com/');
    }
  });
  it('a link that passed on 26 Dec is shown; the same place with another address is not until the weekly read has checked it', () => {
    expect(osmLink(greenMill)).toBe('https://www.greenmilljazz.com/');
    const moved = { ...greenMill, tags: { ...greenMill.tags, website: 'https://greenmill.example/' } }; // EDGE: only the address changed
    expect(osmLink(moved)).toBeUndefined();
    expect(osmLink({ ...moved, link_checked: '2027-01-04' })).toBe('https://greenmill.example/');
  });
  it('the gambling pages of 26 Dec are not among the passed', () => {
    const all = Object.values(links.passed).join(' ');
    for (const d of ['dugansonhalsted.com', 'lodosbarandgrill.com', 'thecrabhouse88.com', 'zoes-coffee.net', 'twentybrewbar.com', 'iyanzeonline.com', 'sidekicks-chicago.com', 'state-chicago.com']) expect(all, d).not.toContain(d);
  });
  it('no other code reads a website out of a snapshot', () => {
    const dir = new URL('.', import.meta.url);
    const own = readdirSync(dir).filter((f) => f.endsWith('.ts') && !f.endsWith('.test.ts') && /contact:website|tags\??\.website/.test(readFileSync(new URL(f, dir), 'utf8')));
    expect(own).toEqual(['osm-links.ts']);
  });
});
