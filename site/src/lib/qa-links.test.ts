import { describe, it, expect } from 'vitest';
import { linksToday, linkPart, inPart } from '../../../qa/web/links.mjs';
import parks from './fixtures/park-sports-2026-12-27.json';

// 4-6 Jan 2027 = Monday to Wednesday
const DAYS = ['2027-01-04', '2027-01-05', '2027-01-06'].map((d) => new Date(`${d}T06:00:00Z`));
const register: string[] = [...new Set(JSON.stringify(parks).match(/http:\/\/apm\.activecommunities\.com\/[^"]+/g))];
// other addresses: the same rows' numbers on a host the exception does not name (only the host changed)
const others = register.map((u) => u.replace('apm.activecommunities.com', 'www.ticketmaster.com'));

describe('links outside the sitemap (owner 30 Dec 2026)', () => {
  it('Monday to Wednesday read every link once, also when the list is in another order the next day', () => {
    expect(DAYS.map(linkPart)).toEqual([0, 1, 2]);
    const read = DAYS.flatMap((d, i) => linksToday(i % 2 ? [...others].reverse() : others, d).read);
    expect([...read].sort()).toEqual([...others].sort());
    for (const u of others) expect([0, 1, 2].filter((p) => inPart(u, p))).toHaveLength(1);
  });
  it('the registration site is never read here: chicago_park_status.py looks its activities up (owner 31 Dec 2026)', () => {
    expect(register.length).toBeGreaterThan(20);
    for (const d of DAYS.map((x) => linksToday([...register, ...others], x))) {
      expect(d.read.filter((u: string) => u.includes('activecommunities'))).toEqual([]);
      expect(d.registerTotal).toBe(register.length);
    }
  });
  it('the county page the owner reads by hand (place 76, 1 Jan 2027) is never read by the sweep', () => {
    const dpss = 'https://rivcodpss.org/office-locations/more-locations';
    for (const d of DAYS) expect(linksToday([dpss, dpss.replace('//', '//www.'), ...others], d).read.filter((u: string) => u.includes('rivcodpss'))).toEqual([]);
  });
});
